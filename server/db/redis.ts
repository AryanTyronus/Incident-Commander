import { Redis } from 'ioredis';
import type { IncidentEventRecord } from '../types.ts';

type EventCallback = (event: IncidentEventRecord) => void;

export interface WsTicketPayload {
  uid: string;
  email: string;
  orgId: string;
  incidentId: string;
  expiresAt: string;
}

const RATE_LIMIT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
if current > tonumber(ARGV[2]) then
  return 0
end
return 1
`;

const RELEASE_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

const RENEW_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`;

const GETDEL_TICKET_LUA = `
local val = redis.call("GET", KEYS[1])
if val then
  redis.call("DEL", KEYS[1])
end
return val
`;

export interface RedisCoordinator {
  readonly enabled: boolean;
  ping(): Promise<{ ok: boolean; latencyMs?: number; error?: string }>;
  checkRateLimit(key: string, maxRequests: number, windowMs: number): Promise<boolean>;
  claimWebhookReplay(replayKey: string, ttlMs: number): Promise<boolean>;
  claimApprovalReplay(jti: string, ttlMs: number): Promise<boolean>;
  acquireJobLock(jobKey: string, ownerId: string, ttlMs: number): Promise<boolean>;
  renewJobLock(jobKey: string, ownerId: string, ttlMs: number): Promise<boolean>;
  releaseJobLock(jobKey: string, ownerId: string): Promise<boolean>;
  storeWsTicket(ticketHash: string, payload: WsTicketPayload, ttlMs: number): Promise<void>;
  consumeWsTicket(ticketHash: string): Promise<WsTicketPayload | null>;
  publishIncidentEvent(event: IncidentEventRecord): Promise<void>;
  subscribeIncidentEvents(incidentId: string, cb: EventCallback): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

class RealRedisCoordinator implements RedisCoordinator {
  readonly enabled = true;
  private readonly cmd: Redis;
  private readonly sub: Redis;
  private readonly listeners = new Map<string, Set<EventCallback>>();

  constructor(url: string) {
    const commonOpts = {
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      enableOfflineQueue: false,
      lazyConnect: true,
      connectTimeout: 5_000,
      retryStrategy: (times: number) => Math.min(times * 250, 3_000),
      reconnectOnError: (err: Error) => {
        const msg = err.message || '';
        return msg.includes('READONLY') || msg.includes('ECONNRESET');
      },
    };
    this.cmd = new Redis(url, commonOpts);
    this.sub = new Redis(url, commonOpts);

    this.cmd.on('error', (err) => {
      console.error('[redis:cmd] error:', err.message);
    });
    this.sub.on('error', (err) => {
      console.error('[redis:sub] error:', err.message);
    });

    this.sub.on('ready', () => {
      // Re-subscribe active channels automatically after reconnect.
      for (const channel of this.listeners.keys()) {
        void this.sub.subscribe(channel).catch((err) => {
          console.error('[redis:sub] resubscribe error:', err instanceof Error ? err.message : String(err));
        });
      }
    });

    this.sub.on('message', (channel: string, message: string) => {
      const cbs = this.listeners.get(channel);
      if (!cbs) return;
      try {
        const parsed = JSON.parse(message) as IncidentEventRecord;
        for (const cb of cbs) {
          try {
            cb(parsed);
          } catch {
            // Isolate subscriber failures
          }
        }
      } catch {
        // Ignore malformed pubsub payload
      }
    });
  }

  private async ensureConnected(): Promise<void> {
    if (this.cmd.status === 'wait') await this.cmd.connect();
    if (this.sub.status === 'wait') await this.sub.connect();
    if (this.cmd.status !== 'ready') {
      throw new Error(`Redis command client unavailable (status: ${this.cmd.status})`);
    }
  }

  async ping(): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
    try {
      await this.ensureConnected();
      const start = Date.now();
      const res = await this.cmd.ping();
      return { ok: res === 'PONG', latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Redis ping failed' };
    }
  }

  async checkRateLimit(key: string, maxRequests: number, windowMs: number): Promise<boolean> {
    await this.ensureConnected();
    const res = await this.cmd.eval(RATE_LIMIT_LUA, 1, `ic:rl:${key}`, String(windowMs), String(maxRequests));
    return Number(res) === 1;
  }

  async claimWebhookReplay(replayKey: string, ttlMs: number): Promise<boolean> {
    await this.ensureConnected();
    const res = await this.cmd.set(`ic:wh:${replayKey}`, '1', 'PX', ttlMs, 'NX');
    return res === 'OK';
  }

  async claimApprovalReplay(jti: string, ttlMs: number): Promise<boolean> {
    await this.ensureConnected();
    const safeTtl = Math.max(1000, Math.round(ttlMs));
    const res = await this.cmd.set(`ic:approval:${jti}`, '1', 'PX', safeTtl, 'NX');
    return res === 'OK';
  }

  async acquireJobLock(jobKey: string, ownerId: string, ttlMs: number): Promise<boolean> {
    await this.ensureConnected();
    const safeTtl = Math.max(1000, Math.round(ttlMs));
    const res = await this.cmd.set(`ic:lock:${jobKey}`, ownerId, 'PX', safeTtl, 'NX');
    return res === 'OK';
  }

  async renewJobLock(jobKey: string, ownerId: string, ttlMs: number): Promise<boolean> {
    await this.ensureConnected();
    const safeTtl = Math.max(1000, Math.round(ttlMs));
    const res = await this.cmd.eval(RENEW_LOCK_LUA, 1, `ic:lock:${jobKey}`, ownerId, String(safeTtl));
    return Number(res) === 1;
  }

  async releaseJobLock(jobKey: string, ownerId: string): Promise<boolean> {
    try {
      await this.ensureConnected();
      const res = await this.cmd.eval(RELEASE_LOCK_LUA, 1, `ic:lock:${jobKey}`, ownerId);
      return Number(res) === 1;
    } catch (err) {
      console.error('[redis] releaseJobLock failed:', err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  async storeWsTicket(ticketHash: string, payload: WsTicketPayload, ttlMs: number): Promise<void> {
    await this.ensureConnected();
    const safeTtl = Math.max(1000, Math.round(ttlMs));
    await this.cmd.set(`ic:wst:${ticketHash}`, JSON.stringify(payload), 'PX', safeTtl);
  }

  async consumeWsTicket(ticketHash: string): Promise<WsTicketPayload | null> {
    await this.ensureConnected();
    const raw = await this.cmd.eval(GETDEL_TICKET_LUA, 1, `ic:wst:${ticketHash}`);
    if (typeof raw !== 'string' || !raw) return null;
    try {
      const parsed = JSON.parse(raw) as WsTicketPayload;
      if (!parsed.expiresAt || Date.now() > Date.parse(parsed.expiresAt)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async publishIncidentEvent(event: IncidentEventRecord): Promise<void> {
    await this.ensureConnected();
    await this.cmd.publish(`ic:events:${event.incident_id}`, JSON.stringify(event));
  }

  async subscribeIncidentEvents(incidentId: string, cb: EventCallback): Promise<() => Promise<void>> {
    await this.ensureConnected();
    if (this.sub.status !== 'ready') {
      throw new Error(`Redis subscriber client unavailable (status: ${this.sub.status})`);
    }
    const channel = `ic:events:${incidentId}`;
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
      try {
        await this.sub.subscribe(channel);
      } catch (err) {
        this.listeners.delete(channel);
        throw err;
      }
    }
    set.add(cb);
    return async () => {
      const current = this.listeners.get(channel);
      if (!current) return;
      current.delete(cb);
      if (current.size === 0) {
        this.listeners.delete(channel);
        await this.sub.unsubscribe(channel).catch(() => {});
      }
    };
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.cmd.quit(), this.sub.quit()]);
  }
}

export class LocalCoordinator implements RedisCoordinator {
  readonly enabled = false;
  private readonly rateBuckets = new Map<string, { count: number; resetAt: number }>();
  private readonly replayKeys = new Map<string, number>();
  private readonly locks = new Map<string, { owner: string; expiresAt: number }>();
  private readonly wsTickets = new Map<string, { payload: WsTicketPayload; expiresAt: number }>();
  private readonly listeners = new Map<string, Set<EventCallback>>();
  private readonly MAX_BUCKETS = 10_000;

  async ping(): Promise<{ ok: boolean; error?: string }> {
    return { ok: false, error: 'REDIS_URL not configured (running local coordinator)' };
  }

  async checkRateLimit(key: string, maxRequests: number, windowMs: number): Promise<boolean> {
    const now = Date.now();
    if (this.rateBuckets.size > this.MAX_BUCKETS) {
      for (const [k, v] of this.rateBuckets) {
        if (v.resetAt <= now) this.rateBuckets.delete(k);
      }
      if (this.rateBuckets.size > this.MAX_BUCKETS) {
        const oldestKey = this.rateBuckets.keys().next().value;
        if (oldestKey) this.rateBuckets.delete(oldestKey);
      }
    }
    const existing = this.rateBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (existing.count >= maxRequests) return false;
    existing.count += 1;
    return true;
  }

  async claimWebhookReplay(replayKey: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    for (const [k, exp] of this.replayKeys) {
      if (exp <= now) this.replayKeys.delete(k);
    }
    if (this.replayKeys.has(replayKey)) return false;
    if (this.replayKeys.size > this.MAX_BUCKETS) {
      const oldest = this.replayKeys.keys().next().value;
      if (oldest) this.replayKeys.delete(oldest);
    }
    this.replayKeys.set(replayKey, now + ttlMs);
    return true;
  }

  async claimApprovalReplay(jti: string, ttlMs: number): Promise<boolean> {
    return this.claimWebhookReplay(`approval:${jti}`, ttlMs);
  }

  async acquireJobLock(jobKey: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const cur = this.locks.get(jobKey);
    if (cur && cur.expiresAt > now) return false;
    this.locks.set(jobKey, { owner: ownerId, expiresAt: now + ttlMs });
    return true;
  }

  async renewJobLock(jobKey: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const cur = this.locks.get(jobKey);
    if (!cur || cur.expiresAt <= now || cur.owner !== ownerId) return false;
    cur.expiresAt = now + ttlMs;
    return true;
  }

  async releaseJobLock(jobKey: string, ownerId: string): Promise<boolean> {
    const cur = this.locks.get(jobKey);
    if (cur && cur.owner === ownerId) {
      this.locks.delete(jobKey);
      return true;
    }
    return false;
  }

  async storeWsTicket(ticketHash: string, payload: WsTicketPayload, ttlMs: number): Promise<void> {
    const now = Date.now();
    for (const [k, v] of this.wsTickets) {
      if (v.expiresAt <= now) this.wsTickets.delete(k);
    }
    this.wsTickets.set(ticketHash, { payload, expiresAt: now + Math.max(1000, ttlMs) });
  }

  async consumeWsTicket(ticketHash: string): Promise<WsTicketPayload | null> {
    const entry = this.wsTickets.get(ticketHash);
    if (!entry) return null;
    this.wsTickets.delete(ticketHash);
    if (Date.now() > entry.expiresAt) return null;
    if (!entry.payload.expiresAt || Date.now() > Date.parse(entry.payload.expiresAt)) return null;
    return entry.payload;
  }

  async publishIncidentEvent(event: IncidentEventRecord): Promise<void> {
    const cbs = this.listeners.get(event.incident_id);
    if (!cbs) return;
    for (const cb of cbs) {
      try {
        cb(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  async subscribeIncidentEvents(incidentId: string, cb: EventCallback): Promise<() => Promise<void>> {
    let set = this.listeners.get(incidentId);
    if (!set) {
      set = new Set();
      this.listeners.set(incidentId, set);
    }
    set.add(cb);
    return async () => {
      const cur = this.listeners.get(incidentId);
      if (!cur) return;
      cur.delete(cb);
      if (cur.size === 0) this.listeners.delete(incidentId);
    };
  }

  async close(): Promise<void> {
    this.rateBuckets.clear();
    this.replayKeys.clear();
    this.locks.clear();
    this.wsTickets.clear();
    this.listeners.clear();
  }
}

export function createRedisCoordinator(redisUrl?: string): RedisCoordinator {
  const url = (redisUrl ?? process.env.REDIS_URL ?? '').trim();
  if (url) {
    return new RealRedisCoordinator(url);
  }
  return new LocalCoordinator();
}

let activeCoordinator: RedisCoordinator = new LocalCoordinator();

export function setCoordinator(coordinator: RedisCoordinator): void {
  activeCoordinator = coordinator;
}

export function getCoordinator(): RedisCoordinator {
  return activeCoordinator;
}
