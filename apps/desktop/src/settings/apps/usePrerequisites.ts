/**
 * State for the Prerequisites tab.
 *
 * Three questions, asked once when the tab opens rather than on a timer:
 * what the registry lists (the existing `get_installed_apps` reader), which
 * of the catalogue's paths exist, and which of its ports answer. Installed
 * programs change when someone installs one — which is exactly what this tab
 * is for, so the answer is re-read after every install rather than polled.
 *
 * The install itself is Rust's (`install_prerequisite`) and reports back on
 * `vitals://prereq`; this hook owns that subscription so the panel stays a
 * rendering of state.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { InstalledApp } from '../../features/apps/model';
import { hasTauriHost } from '../../shell/host';
import {
  canInstall,
  catalogue,
  cataloguePaths,
  cataloguePorts,
  findInstalled,
  stateOf,
  type PrereqState,
  type Prerequisite,
} from './catalogue';

/** How one entry looks after the probes have answered. */
export interface PrereqReading {
  readonly entry: Prerequisite;
  readonly state: PrereqState;
  /** As the registry reports it, which may be decorated ("Git version 2.56"). */
  readonly foundName: string | null;
  readonly version: string | null;
}

/** Progress of a running install, as Rust reports it. */
export interface InstallProgress {
  readonly line: string | null;
  /** Only when the installer printed one; otherwise the bar is indeterminate. */
  readonly percent: number | null;
  readonly done: boolean;
  readonly ok: boolean | null;
  readonly error: string | null;
}

/** The seam the panel depends on, swappable in tests. */
export interface PrereqHost {
  installed(): Promise<readonly InstalledApp[]>;
  paths(paths: readonly string[]): Promise<readonly { path: string; exists: boolean }[]>;
  ports(ports: readonly number[]): Promise<readonly { port: number; reachable: boolean }[]>;
  install(appId: string, packageId: string): Promise<void>;
  /** Subscribes to progress; returns the unsubscribe. */
  onProgress(handler: (progress: InstallProgress & { appId: string }) => void): Promise<() => void>;
}

export const tauriPrereqHost: PrereqHost = {
  async installed() {
    const { readApps } = await import('../../features/apps/useApps');
    const snapshot = await readApps();
    return snapshot.apps;
  },
  // Each command name is spelled out at its call site rather than passed to a
  // helper: `scripts/check-drift.ps1` compares the names the webview invokes
  // against `generate_handler!` by reading the source, and a name behind a
  // variable is a name it cannot check — which is how a typo becomes a runtime
  // failure in the webview and nothing else.
  async paths(paths) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('probe_paths', { paths });
  },
  async ports(ports) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('probe_endpoints', { ports });
  },
  async install(appId, packageId) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('install_prerequisite', { appId, packageId });
  },
  async onProgress(handler) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<InstallProgress & { appId: string }>('vitals://prereq', (event) => {
      handler(event.payload);
    });
  },
};

/** A host that measures nothing, for the browser build and the site. */
export const noHostPrereqHost: PrereqHost = {
  installed: () => Promise.resolve([]),
  paths: (paths) => Promise.resolve(paths.map((path) => ({ path, exists: false }))),
  ports: (ports) => Promise.resolve(ports.map((port) => ({ port, reachable: false }))),
  install: () => Promise.resolve(),
  onProgress: () => Promise.resolve(() => undefined),
};

export function defaultPrereqHost(): PrereqHost {
  return hasTauriHost() ? tauriPrereqHost : noHostPrereqHost;
}

export interface PrerequisitesHook {
  readonly readings: readonly PrereqReading[];
  /** True until the first answer, so the panel can avoid claiming "missing". */
  readonly loading: boolean;
  readonly progress: Readonly<Record<string, InstallProgress>>;
  install(entry: Prerequisite): Promise<void>;
  refresh(): void;
}

export function usePrerequisites(host?: PrereqHost): PrerequisitesHook {
  // An injected host *is* a host, even where `hasTauriHost()` is false: without
  // this the hook would declare every entry unmeasured and never subscribe to
  // progress, which is a test seeing a panel that cannot work.
  const hasHost = host !== undefined || hasTauriHost();
  const resolved = useRef<PrereqHost>(host ?? defaultPrereqHost());
  const [readings, setReadings] = useState<readonly PrereqReading[]>([]);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<Record<string, InstallProgress>>({});
  const alive = useRef(true);

  const measure = useCallback(async () => {
    const src = resolved.current;
    const [apps, paths, ports] = await Promise.all([
      src.installed().catch(() => [] as readonly InstalledApp[]),
      src.paths(cataloguePaths()).catch(() => []),
      src.ports(cataloguePorts()).catch(() => []),
    ]);
    if (!alive.current) return;
    const pathHit = new Set(paths.filter((p) => p.exists).map((p) => p.path));
    const portHit = new Set(ports.filter((p) => p.reachable).map((p) => p.port));

    setReadings(
      catalogue.map((entry) => {
        const declared = entry.detection.paths ?? [];
        const asked = entry.detection.ports ?? [];
        // A file the catalogue can name is evidence on its own; a declared
        // path that is absent is not evidence of absence, because the program
        // may have registered itself instead. So a path only ever adds.
        const pathFound = declared.some((p) => pathHit.has(p));
        const registryFound = findInstalled(entry, apps);
        const found =
          pathFound && !registryFound.installed
            ? { installed: true, name: null, version: null }
            : registryFound;
        const reachable = asked.length === 0 ? null : asked.some((port) => portHit.has(port));
        return {
          entry,
          state: stateOf(found, reachable, hasHost),
          foundName: found.name,
          version: found.version,
        };
      }),
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    void measure();
    return () => {
      alive.current = false;
    };
  }, [measure]);

  useEffect(() => {
    if (!hasHost) return undefined;
    let stop: (() => void) | null = null;
    void resolved.current
      .onProgress((payload) => {
        if (!alive.current) return;
        const { appId, ...rest } = payload;
        setProgress((prev) => ({ ...prev, [appId]: rest }));
        // An install that finished is the one moment this list is certainly
        // stale: the program it was looking for has just appeared.
        if (rest.done && rest.ok === true) void measure();
      })
      .then((unsubscribe) => {
        stop = unsubscribe;
      });
    return () => {
      stop?.();
    };
  }, [measure, hasHost]);

  const install = useCallback(async (entry: Prerequisite) => {
    if (!canInstall(entry) || entry.install.kind !== 'winget') return;
    const src = resolved.current;
    setProgress((prev) => ({
      ...prev,
      [entry.id]: { line: null, percent: null, done: false, ok: null, error: null },
    }));
    try {
      await src.install(entry.id, entry.install.packageId);
    } catch (cause) {
      setProgress((prev) => ({
        ...prev,
        [entry.id]: {
          line: null,
          percent: null,
          done: true,
          ok: false,
          error: cause instanceof Error ? cause.message : String(cause),
        },
      }));
    }
  }, []);

  return { readings, loading, progress, install, refresh: () => void measure() };
}
