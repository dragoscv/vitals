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
 *
 * Two behaviours sit on top of that single-install primitive. "Install
 * everything missing" runs the installs one at a time, in catalogue order,
 * because two `winget` processes at once fight over the same lock and one of
 * them fails. "Start" launches an installed program through Rust and then dials
 * its declared ports for a bounded window, because a launch proves only that a
 * process began, not that the program came up.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { InstalledApp } from '../../features/apps/model';
import { hasTauriHost } from '../../shell/host';
import {
  canInstall,
  catalogue,
  findInstalled,
  stateOf,
  type PrereqState,
  type Prerequisite,
} from './catalogue';
import { applyManifest, manifestUrl, parseManifest } from './manifest';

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

/** Where a "start this program" action has got to. */
export type StartPhase = 'starting' | 'failed';

/** State of an "install everything missing" run, or `null` when none runs. */
export interface BatchInstall {
  /** How many programs this run will install, fixed when it starts. */
  readonly total: number;
  /** How many have finished. */
  readonly completed: number;
  /** The one being installed right now, or `null` between items. */
  readonly current: Prerequisite | null;
  /** True once the user asked to stop; the item in flight still finishes. */
  readonly stopping: boolean;
}

/** The seam the panel depends on, swappable in tests. */
export interface PrereqHost {
  installed(): Promise<readonly InstalledApp[]>;
  paths(paths: readonly string[]): Promise<readonly { path: string; exists: boolean }[]>;
  ports(ports: readonly number[]): Promise<readonly { port: number; reachable: boolean }[]>;
  install(appId: string, packageId: string): Promise<void>;
  /** Launches one program, given the executable the catalogue named for it. */
  launch(appId: string, executable: string): Promise<void>;
  /**
   * The address of the connected Vatra, or null when there is none.
   *
   * Optional, and its absence means "this host cannot describe anything": the
   * browser build and every existing test keep working unchanged, and a host
   * that cannot answer simply gets the built-in catalogue.
   */
  base?(): Promise<string | null>;
  /** Reads a program's self-description as text; the parser lives in `manifest.ts`. */
  manifest?(url: string): Promise<string>;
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
  /**
   * The connected account's address, from the same command the Accounts tab
   * reads. A manifest lives under it at a well-known path, which is what makes
   * this wiring free: there is no second address for the user to type.
   */
  async base() {
    const { invoke } = await import('@tauri-apps/api/core');
    const status = await invoke<{ base: string | null }>('health_status');
    return status.base;
  },
  async manifest(url) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('fetch_manifest', { url });
  },
  async install(appId, packageId) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('install_prerequisite', { appId, packageId });
  },
  async launch(appId, executable) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('launch_prerequisite', { appId, executable });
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
  launch: () => Promise.resolve(),
  onProgress: () => Promise.resolve(() => undefined),
};

export function defaultPrereqHost(): PrereqHost {
  return hasTauriHost() ? tauriPrereqHost : noHostPrereqHost;
}

/**
 * The catalogue, with any connected program's own description merged in.
 *
 * Best-effort by design. A program that cannot describe itself, a document
 * this build cannot read, an endpoint that answers with something else — each
 * of them leaves the list exactly as it was. A panel that failed to render
 * because a stranger's endpoint answered badly would be worse than one that
 * shows the answers built in.
 */
async function mergeManifest(
  host: PrereqHost,
  entries: readonly Prerequisite[],
): Promise<readonly Prerequisite[]> {
  if (host.base === undefined || host.manifest === undefined) return entries;
  try {
    const base = await host.base();
    const url = base === null ? null : manifestUrl(base);
    if (url === null) return entries;
    const parsed = parseManifest(JSON.parse(await host.manifest(url)) as unknown);
    return parsed.ok ? applyManifest(entries, parsed.manifest) : entries;
  } catch {
    return entries;
  }
}

const STARTING: StartPhase = 'starting';
const FAILED: StartPhase = 'failed';

/**
 * How often, and how many times, to dial a started program's ports before
 * giving up.
 *
 * A bounded window, never an open poll: a program that came up answers within
 * a second or two, so twenty tries a second apart is generous, and a panel
 * that never gave up would sit on "starting" for ever for a program that
 * simply did not start.
 */
export const START_POLL_INTERVAL_MS = 1000;
export const START_POLL_ATTEMPTS = 20;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Whether any of these ports answers within the bounded window. */
async function waitForPort(
  src: PrereqHost,
  ports: readonly number[],
  stillAlive: () => boolean,
): Promise<boolean> {
  if (ports.length === 0) return false;
  for (let attempt = 0; attempt < START_POLL_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await delay(START_POLL_INTERVAL_MS);
    if (!stillAlive()) return false;
    const answers = await src.ports(ports).catch(() => []);
    if (answers.some((answer) => answer.reachable)) return true;
  }
  return false;
}

/** A copy of `map` without one key. */
function without<T>(map: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const next: Record<string, T> = {};
  for (const [id, value] of Object.entries(map)) {
    if (id !== key) next[id] = value;
  }
  return next;
}

/**
 * The executable a prerequisite can be started with, when the catalogue names
 * one.
 *
 * Read defensively rather than declared on `Prerequisite`: the field is not on
 * the catalogue type yet (the parent adds it), and a reader must keep working —
 * offering no Start action — until it is. A `typeof` check, not a cast that
 * assumes the field is present, is what keeps a missing field from becoming
 * `undefined`-as-a-string in a path handed to Rust.
 */
export function launchExecutable(entry: Prerequisite): string | undefined {
  const candidate: unknown = (entry as { executable?: unknown }).executable;
  return typeof candidate === 'string' && candidate.trim() !== '' ? candidate : undefined;
}

/**
 * Whether a row should offer to start the program.
 *
 * Only a program that is installed but not running, that asks a port question —
 * a program with no port cannot be confirmed started, so offering the action
 * would be offering a promise nothing can keep — and that the catalogue gave an
 * executable for. A missing executable is the common case today, and it means
 * "no Start action", never "start nothing".
 */
export function canOfferStart(entry: Prerequisite, state: PrereqState): boolean {
  return (
    state === 'installed' &&
    (entry.detection.ports?.length ?? 0) > 0 &&
    launchExecutable(entry) !== undefined
  );
}

/** Every path to probe, in order, from an injected or the real catalogue. */
function uniquePaths(entries: readonly Prerequisite[]): string[] {
  const seen = new Set<string>();
  for (const entry of entries) {
    for (const path of entry.detection.paths ?? []) seen.add(path);
  }
  return [...seen];
}

/** Every loopback port to dial, from an injected or the real catalogue. */
function uniquePorts(entries: readonly Prerequisite[]): number[] {
  const seen = new Set<number>();
  for (const entry of entries) {
    for (const port of entry.detection.ports ?? []) seen.add(port);
  }
  return [...seen];
}

export interface PrerequisitesHook {
  readonly readings: readonly PrereqReading[];
  /** True until the first answer, so the panel can avoid claiming "missing". */
  readonly loading: boolean;
  readonly progress: Readonly<Record<string, InstallProgress>>;
  /** The current "install everything missing" run, or `null`. */
  readonly batch: BatchInstall | null;
  /** Per-entry Start progress, keyed by entry id. Absent when idle. */
  readonly startPhase: Readonly<Record<string, StartPhase>>;
  // Function properties rather than method signatures: the panel destructures
  // these, and `@typescript-eslint/unbound-method` correctly refuses to let a
  // method be pulled off its object, where `this` would go with it.
  readonly install: (entry: Prerequisite) => Promise<void>;
  /** Installs every missing entry, one at a time, in catalogue order. */
  readonly installMissing: () => Promise<void>;
  /** Asks the run to stop after the item in flight has finished. */
  readonly stopInstalling: () => void;
  /** Launches an installed program and waits, briefly, for its port. */
  readonly start: (entry: Prerequisite) => Promise<void>;
  readonly refresh: () => void;
}

/**
 * `entries` defaults to the real catalogue and is injectable so the panel's
 * start and batch behaviour can be exercised against a list a test controls —
 * the real catalogue names no executable and asks no port today, so its Start
 * path would otherwise be unreachable from a test.
 */
export function usePrerequisites(
  host?: PrereqHost,
  entries: readonly Prerequisite[] = catalogue,
): PrerequisitesHook {
  // An injected host *is* a host, even where `hasTauriHost()` is false: without
  // this the hook would declare every entry unmeasured and never subscribe to
  // progress, which is a test seeing a panel that cannot work.
  const hasHost = host !== undefined || hasTauriHost();
  const resolved = useRef<PrereqHost>(host ?? defaultPrereqHost());
  // The latest catalogue and readings, for the callbacks below, which are
  // created once: a callback that captured the first render's values would
  // install a list that no longer matches what the panel shows.
  const list = useRef<readonly Prerequisite[]>(entries);
  const readingsRef = useRef<readonly PrereqReading[]>([]);
  const [readings, setReadings] = useState<readonly PrereqReading[]>([]);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<Record<string, InstallProgress>>({});
  const [batch, setBatch] = useState<BatchInstall | null>(null);
  const [startPhase, setStartPhase] = useState<Record<string, StartPhase>>({});
  const alive = useRef(true);
  // Resolvers for installs waiting on a terminal progress event, keyed by id.
  const waiters = useRef(new Map<string, () => void>());
  const running = useRef(false);
  const stopping = useRef(false);

  useEffect(() => {
    list.current = entries;
    readingsRef.current = readings;
  });

  const measure = useCallback(async () => {
    const src = resolved.current;
    // Merged before the probes, not after: a manifest can introduce a path or
    // a port the built-in catalogue does not carry, and the probes are built
    // from the list they are handed.
    const catalogueNow = await mergeManifest(src, list.current);
    const [apps, paths, ports] = await Promise.all([
      src.installed().catch(() => [] as readonly InstalledApp[]),
      src.paths(uniquePaths(catalogueNow)).catch(() => []),
      src.ports(uniquePorts(catalogueNow)).catch(() => []),
    ]);
    if (!alive.current) return;
    const pathHit = new Set(paths.filter((p) => p.exists).map((p) => p.path));
    const portHit = new Set(ports.filter((p) => p.reachable).map((p) => p.port));

    setReadings(
      catalogueNow.map((entry) => {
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
  }, [hasHost]);

  useEffect(() => {
    alive.current = true;
    void measure();
    return () => {
      alive.current = false;
    };
  }, [measure]);

  /** Wakes a batch install waiting on this entry's terminal event. */
  const settle = useCallback((appId: string) => {
    const resolve = waiters.current.get(appId);
    waiters.current.delete(appId);
    resolve?.();
  }, []);

  useEffect(() => {
    if (!hasHost) return undefined;
    let stop: (() => void) | null = null;
    void resolved.current
      .onProgress((payload) => {
        if (!alive.current) return;
        const { appId, ...rest } = payload;
        setProgress((prev) => ({ ...prev, [appId]: rest }));
        // An install that finished is the one moment this list is certainly
        // stale: the program it was looking for has just appeared. Waking the
        // batch's waiter is what lets the next install start.
        if (rest.done) {
          settle(appId);
          if (rest.ok === true) void measure();
        }
      })
      .then((unsubscribe) => {
        stop = unsubscribe;
      });
    return () => {
      stop?.();
    };
  }, [measure, hasHost, settle]);

  const install = useCallback(
    async (entry: Prerequisite): Promise<void> => {
      if (!canInstall(entry) || entry.install.kind !== 'winget') return;
      const packageId = entry.install.packageId;
      const src = resolved.current;
      setProgress((prev) => ({
        ...prev,
        [entry.id]: { line: null, percent: null, done: false, ok: null, error: null },
      }));
      // Registered before the command is called: the terminal event can arrive
      // the moment the install starts, and a waiter added afterwards would
      // never be woken.
      const settled = new Promise<void>((resolve) => {
        waiters.current.set(entry.id, resolve);
      });
      try {
        await src.install(entry.id, packageId);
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
        settle(entry.id);
      }
      await settled;
    },
    [settle],
  );

  const installMissing = useCallback(async (): Promise<void> => {
    if (running.current) return;
    const targets = readingsRef.current
      .filter((reading) => reading.state === 'missing' && canInstall(reading.entry))
      .map((reading) => reading.entry);
    if (targets.length === 0) return;
    running.current = true;
    stopping.current = false;
    setBatch({ total: targets.length, completed: 0, current: null, stopping: false });
    let completed = 0;
    for (const entry of targets) {
      if (stopping.current) break;
      setBatch({ total: targets.length, completed, current: entry, stopping: false });
      // Awaited, always: two `winget` processes at once fight over the same lock
      // and one of them fails, so the next install waits for this one to reach
      // its terminal event.
      await install(entry);
      completed += 1;
    }
    running.current = false;
    stopping.current = false;
    setBatch(null);
  }, [install]);

  const stopInstalling = useCallback(() => {
    stopping.current = true;
    setBatch((prev) => (prev === null ? null : { ...prev, stopping: true }));
  }, []);

  const start = useCallback(async (entry: Prerequisite): Promise<void> => {
    const executable = launchExecutable(entry);
    if (executable === undefined) return;
    const src = resolved.current;
    setStartPhase((prev) => ({ ...prev, [entry.id]: STARTING }));
    try {
      await src.launch(entry.id, executable);
    } catch {
      if (alive.current) setStartPhase((prev) => ({ ...prev, [entry.id]: FAILED }));
      return;
    }
    // The launch only proves a process was started; the program is up when its
    // own port answers. That is what this waits for, briefly, and what the badge
    // then reflects.
    const answered = await waitForPort(src, entry.detection.ports ?? [], () => alive.current);
    if (!alive.current) return;
    if (answered) {
      setStartPhase((prev) => without(prev, entry.id));
      setReadings((prev) =>
        prev.map((reading) => {
          if (reading.entry.id !== entry.id) return reading;
          const runningReading: PrereqReading = { ...reading, state: 'running' };
          return runningReading;
        }),
      );
    } else {
      setStartPhase((prev) => ({ ...prev, [entry.id]: FAILED }));
    }
  }, []);

  return {
    readings,
    loading,
    progress,
    batch,
    startPhase,
    install,
    installMissing,
    stopInstalling,
    start,
    refresh: () => void measure(),
  };
}
