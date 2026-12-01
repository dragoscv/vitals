/**
 * The fleet-stop state, polled where the page already ticks.
 *
 * `useAgents` pushes a snapshot every ~2 s and this hook reads the same two
 * commands on its own interval, so the button tracks a fleet that is draining
 * without a manual refresh. The poll follows window visibility exactly as
 * `useAgents` does: an autostart launch can mount the AI page in a window
 * parked in the tray, and the reader must not run for a page nobody can see.
 *
 * A failed `invoke` never throws out of the hook. The commands are new and a
 * build can lack them; the failure becomes an `error` string and the last good
 * state stays on screen, so the rest of the page is still usable.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { errorMessage } from '../../lib/commandError';
import { hasTauriHost } from '../../shell/host';
import type {
  FleetChat,
  FleetStopRecord,
  FleetStopRequest,
  FleetStopResult,
  FleetStopStatus,
} from './fleetModel';

export const FLEET_POLL_MS = 2000;

/** Reported when the webview runs without a Tauri host (a browser, a test). */
export const NO_HOST = 'no-host';

/** The seam the button depends on, swappable in tests like `AgentsSource`. */
export interface FleetSource {
  activeChats(): Promise<readonly FleetChat[]>;
  status(): Promise<FleetStopStatus>;
  stop(request: FleetStopRequest): Promise<FleetStopResult>;
  clear(reason: string): Promise<boolean>;
  /** The recorded stops, newest first. */
  history(limit: number): Promise<readonly FleetStopRecord[]>;
}

/** The Tauri implementation. Dynamic imports keep the IPC module out of a browser. */
export const tauriFleetSource: FleetSource = {
  async activeChats() {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<FleetChat[]>('fleet_active_chats');
  },
  async status() {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<FleetStopStatus>('fleet_stop_status');
  },
  async stop(request) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<FleetStopResult>('fleet_stop', {
      scope: request.scope,
      target: request.target ?? null,
      reason: request.reason ?? '',
      includeCloud: request.includeCloud === true,
      includeRemote: request.includeRemote === true,
    });
  },
  async clear(reason) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('fleet_stop_clear', { reason });
  },
  async history(limit) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<FleetStopRecord[]>('fleet_history', { limit });
  },
};

export interface FleetState {
  readonly chats: readonly FleetChat[];
  readonly status: FleetStopStatus | null;
  /** The recorded stops, newest first. */
  readonly history: readonly FleetStopRecord[];
  /** True while a stop or clear is in flight. */
  readonly busy: boolean;
  readonly error: string | null;
  /** Arm or widen the fleet stop. Resolves to `null` when the command failed. */
  stop: (request: FleetStopRequest) => Promise<FleetStopResult | null>;
  /** Clear the armed latch so the fleet may start work again. */
  clear: (reason: string) => Promise<boolean>;
  /** Read again now, e.g. right after a command. */
  refresh: () => void;
}

export function useFleet(
  source?: FleetSource,
  intervalMs: number = FLEET_POLL_MS,
  doc: Document = document,
): FleetState {
  const injected = source !== undefined;
  const src = source ?? tauriFleetSource;
  const [chats, setChats] = useState<readonly FleetChat[]>([]);
  const [status, setStatus] = useState<FleetStopStatus | null>(null);
  const [history, setHistory] = useState<readonly FleetStopRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const srcRef = useRef(src);
  srcRef.current = src;

  const load = useCallback(async (): Promise<void> => {
    const s = srcRef.current;
    try {
      const [nextChats, nextStatus, nextHistory] = await Promise.all([
        s.activeChats(),
        s.status(),
        s.history(10),
      ]);
      setChats(nextChats);
      setStatus(nextStatus);
      setHistory(nextHistory);
      setError(null);
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    if (!injected && !hasTauriHost()) {
      setError(NO_HOST);
      return undefined;
    }
    let timer: number | null = null;
    const start = (): void => {
      if (timer !== null) return;
      void load();
      timer = window.setInterval(() => void load(), intervalMs);
    };
    const stopPolling = (): void => {
      if (timer === null) return;
      window.clearInterval(timer);
      timer = null;
    };
    const onVisible = (): void => {
      if (doc.visibilityState === 'visible') start();
      else stopPolling();
    };
    onVisible();
    doc.addEventListener('visibilitychange', onVisible);
    return () => {
      doc.removeEventListener('visibilitychange', onVisible);
      stopPolling();
    };
  }, [injected, intervalMs, doc, load]);

  const stop = useCallback(
    async (request: FleetStopRequest): Promise<FleetStopResult | null> => {
      setBusy(true);
      try {
        const result = await srcRef.current.stop(request);
        await load();
        return result;
      } catch (cause: unknown) {
        setError(errorMessage(cause));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  const clear = useCallback(
    async (reason: string): Promise<boolean> => {
      setBusy(true);
      try {
        const ok = await srcRef.current.clear(reason);
        await load();
        return ok;
      } catch (cause: unknown) {
        setError(errorMessage(cause));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  return { chats, status, history, busy, error, stop, clear, refresh: () => void load() };
}
