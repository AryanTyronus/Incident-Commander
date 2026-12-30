import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockApiPost = vi.fn<(path: string) => Promise<{ ticket: string; expires_at: string }>>();
const mockGetActiveOrgId = vi.fn<() => string | null>();

vi.mock('../api/client', () => ({
  api: {
    post: (path: string) => mockApiPost(path),
  },
  getActiveOrgId: () => mockGetActiveOrgId(),
}));

import { useIncidentStream } from '../hooks/useIncidentStream';

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  onopen: (() => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  url: string;
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useIncidentStream', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    mockApiPost.mockResolvedValue({ ticket: 'wst_test_ticket', expires_at: '2099-01-01T00:00:00.000Z' });
    mockGetActiveOrgId.mockReturnValue('org-1');
    (globalThis as Record<string, unknown>).WebSocket = MockWebSocket;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('establishes ticket-authenticated connection on mount without exposing bearer token', async () => {
    renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    expect(mockApiPost).toHaveBeenCalledWith('/api/incidents/inc-1/ws-ticket');
    expect(MockWebSocket.instances.length).toBe(1);
    expect(MockWebSocket.instances[0].url).toContain('inc-1');
    expect(MockWebSocket.instances[0].url).toContain('ticket=wst_test_ticket');
    expect(MockWebSocket.instances[0].url).not.toContain('token=');
    expect(MockWebSocket.instances[0].url).toContain('org_id=org-1');
  });

  it('connects to the backend stream path served under /api', async () => {
    renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    const { pathname } = new URL(MockWebSocket.instances[0].url);
    expect(pathname).toBe('/api/incidents/inc-1/stream');
  });

  it('does not open socket when ticket is empty', async () => {
    mockApiPost.mockResolvedValue({ ticket: '', expires_at: '2099-01-01T00:00:00.000Z' });
    renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    expect(MockWebSocket.instances.length).toBe(0);
  });

  it('sets error when ticket retrieval rejects', async () => {
    mockApiPost.mockRejectedValue(new Error('auth failed'));
    const { result } = renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    expect(MockWebSocket.instances.length).toBe(0);
    expect(result.current.error).toMatch(/ticket/i);
  });

  it('sets connected to true on open and clears prior errors', async () => {
    const { result } = renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    expect(result.current.connected).toBe(false);
    act(() => {
      MockWebSocket.instances[0].onerror?.();
    });
    expect(result.current.error).toBeTruthy();
    act(() => {
      MockWebSocket.instances[0].onopen?.();
    });
    expect(result.current.connected).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('processes valid events in sequence and ignores duplicates or out-of-order', async () => {
    const { result } = renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    act(() => {
      MockWebSocket.instances[0].onopen?.();
    });
    act(() => {
      MockWebSocket.instances[0].onmessage?.({
        data: JSON.stringify({ id: 'e1', sequence: 1, event_type: 'A', incident_id: 'inc-1', timestamp: '', agent_name: null, payload: {} }),
      });
      MockWebSocket.instances[0].onmessage?.({
        data: JSON.stringify({ id: 'e1-dup', sequence: 1, event_type: 'A-dup', incident_id: 'inc-1', timestamp: '', agent_name: null, payload: {} }),
      });
      MockWebSocket.instances[0].onmessage?.({
        data: JSON.stringify({ id: 'e2', sequence: 3, event_type: 'C', incident_id: 'inc-1', timestamp: '', agent_name: null, payload: {} }),
      });
      MockWebSocket.instances[0].onmessage?.({
        data: JSON.stringify({ id: 'e-old', sequence: 2, event_type: 'B', incident_id: 'inc-1', timestamp: '', agent_name: null, payload: {} }),
      });
    });
    expect(result.current.events.map((e) => e.sequence)).toEqual([1, 3]);
  });

  it('handles malformed payloads gracefully', async () => {
    const { result } = renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    act(() => {
      MockWebSocket.instances[0].onopen?.();
      MockWebSocket.instances[0].onmessage?.({ data: 'not json' });
    });
    expect(result.current.events.length).toBe(0);
  });

  it('reconnects with exponential backoff on transient close', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    act(() => {
      MockWebSocket.instances[0].onopen?.();
      MockWebSocket.instances[0].onclose?.({ code: 1006 });
    });
    expect(result.current.connected).toBe(false);
    expect(result.current.retries).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(999);
    });
    expect(MockWebSocket.instances.length).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await flushMicrotasks();
    expect(MockWebSocket.instances.length).toBe(2);

    // Second close waits 2000ms
    act(() => {
      MockWebSocket.instances[1].onclose?.({ code: 1006 });
    });
    expect(result.current.retries).toBe(2);
    await act(async () => {
      vi.advanceTimersByTime(1999);
    });
    expect(MockWebSocket.instances.length).toBe(2);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await flushMicrotasks();
    expect(MockWebSocket.instances.length).toBe(3);
  });

  it('stops reconnecting on fatal authorization close codes (4401, 4403, 1008)', async () => {
    vi.useFakeTimers();
    for (const code of [1008, 4401, 4403]) {
      MockWebSocket.instances = [];
      const { result, unmount } = renderHook(() => useIncidentStream('inc-1'));
      await flushMicrotasks();
      act(() => {
        MockWebSocket.instances[0].onclose?.({ code });
      });
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await flushMicrotasks();
      expect(MockWebSocket.instances.length).toBe(1);
      expect(result.current.error).toMatch(/authorization failure/i);
      unmount();
    }
  });

  it('cleans up socket on unmount', async () => {
    const { unmount } = renderHook(() => useIncidentStream('inc-1'));
    await flushMicrotasks();
    unmount();
    expect(MockWebSocket.instances[0].closed).toBe(true);
  });
});
