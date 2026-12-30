import { useState, useEffect, useRef, useCallback } from 'react';
import { api, getActiveOrgId } from '../api/client';
import type { IncidentEvent } from '../types/events';

const MAX_RETRIES = 8;
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;
const FATAL_CLOSE_CODES = new Set([1008, 4401, 4403]);

export function useIncidentStream(incidentId: string | undefined) {
  const [events, setEvents] = useState<IncidentEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retries, setRetries] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<number>(0);
  const attemptRef = useRef(0);
  const seqRef = useRef(0);
  const unmountedRef = useRef(false);

  const connect = useCallback(async () => {
    if (!incidentId || unmountedRef.current) return;
    let ticket: string | null = null;
    try {
      const res = await api.post<{ ticket: string; expires_at: string }>(
        `/api/incidents/${encodeURIComponent(incidentId)}/ws-ticket`,
      );
      ticket = res.ticket;
    } catch {
      if (!unmountedRef.current) {
        setError('Unable to retrieve stream authorization ticket.');
      }
      return;
    }
    if (!ticket || unmountedRef.current) return;

    const orgId = getActiveOrgId();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({ ticket });
    if (orgId) params.set('org_id', orgId);
    const url = `${protocol}//${window.location.host}/api/incidents/${encodeURIComponent(incidentId)}/stream?${params.toString()}`;

    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      if (unmountedRef.current) return;
      attemptRef.current = 0;
      setRetries(0);
      setError(null);
      setConnected(true);
    };

    ws.onerror = () => {
      if (!unmountedRef.current) {
        setError('Live stream encountered a connection error.');
      }
    };

    ws.onclose = (closeEvent) => {
      if (unmountedRef.current) return;
      setConnected(false);

      if (FATAL_CLOSE_CODES.has(closeEvent.code)) {
        setError('Live stream disconnected due to authorization failure.');
        return;
      }

      if (attemptRef.current >= MAX_RETRIES) {
        setError('Live stream stopped reconnecting after maximum retries.');
        return;
      }

      const delay = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * Math.pow(2, attemptRef.current));
      attemptRef.current += 1;
      setRetries(attemptRef.current);
      reconnectRef.current = window.setTimeout(() => {
        void connect();
      }, delay);
    };

    ws.onmessage = (e) => {
      try {
        const event = JSON.parse(e.data) as IncidentEvent;
        if (typeof event.sequence === 'number' && event.sequence > seqRef.current) {
          seqRef.current = event.sequence;
          setEvents((prev) => [...prev, event]);
        }
      } catch {
        // Ignore malformed payloads
      }
    };
  }, [incidentId]);

  useEffect(() => {
    unmountedRef.current = false;
    seqRef.current = 0;
    attemptRef.current = 0;
    setEvents([]);
    setError(null);
    setRetries(0);
    void connect();
    return () => {
      unmountedRef.current = true;
      wsRef.current?.close();
      if (reconnectRef.current) window.clearTimeout(reconnectRef.current);
    };
  }, [connect]);

  return { events, connected, error, retries };
}
