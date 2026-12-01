/**
 * The live registry of external readings, and the scenarios that watch it.
 *
 * # Why the readings live in module state
 *
 * A transport — an MQTT subscription, a LAN Vitals, Vatra — pushes a reading
 * whenever it hears one, and it hears them outside React. The page then reads
 * the current set with `useSyncExternalStore`, the same shape the frame history
 * and the fan counters use, so there is one place a reading can enter the app
 * and one place it can be read from.
 *
 * # What is stored, and what is not
 *
 * Only the names survive a restart. The values are re-read from their sources
 * within seconds of launch, and a file of last-run numbers is a file that could
 * be shown as current; a name a person typed cannot be re-derived, and losing
 * one is the failure worth preventing. The storage rule itself lives in
 * `externalSensors.registryForStorage`, so the page and the file cannot disagree
 * about it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { reportToLog } from '@/lib/logToFile';
import { createKeyedBackend, type KeyedBackend } from '@/settings/persistence';

import {
  EMPTY_REGISTRY,
  parseRegistry,
  registryForStorage,
  upsertReading,
  type ExternalReading,
  type ExternalRegistry,
} from './externalSensors';
import { parseScenarios, type Scenario } from './scenario';

/** One key of the shared settings file, alongside `widgets` and `fan-labels`. */
export const EXTERNAL_SENSORS_KEY = 'external-sensors';
export const SCENARIOS_KEY = 'fan-scenarios';

const WRITE_DEBOUNCE_MS = 250;

/**
 * The readings in hand, readable from anywhere and subscribable.
 *
 * A transport calls `publish`; the page subscribes. Deliberately not a hook:
 * the writer is a socket callback, not a component.
 */
class ExternalRegistryStore {
  private registry: ExternalRegistry = EMPTY_REGISTRY;
  private readonly listeners = new Set<() => void>();

  publish(reading: ExternalReading): void {
    const next = upsertReading(this.registry, reading);
    if (next === this.registry) return;
    this.registry = next;
    for (const listener of this.listeners) listener();
  }

  /** Replaces the names with what was stored, once, at startup. */
  hydrateNames(stored: unknown): void {
    const parsed = parseRegistry(stored);
    if (Object.keys(parsed.readings).length === 0) return;

    // The stored file contributes NAMES, and the live registry contributes
    // VALUES: a name a person typed is applied to whatever the source is
    // currently reporting, and never overwrites a reading it has not seen.
    const merged: Record<string, ExternalReading> = { ...this.registry.readings };
    for (const [id, named] of Object.entries(parsed.readings)) {
      const live = merged[id];
      merged[id] = live === undefined ? named : { ...live, name: named.name };
    }

    this.registry = { readings: merged };
    for (const listener of this.listeners) listener();
  }

  current(): ExternalRegistry {
    return this.registry;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const externalRegistry = new ExternalRegistryStore();

export const subscribeExternalRegistry = (listener: () => void): (() => void) =>
  externalRegistry.subscribe(listener);

export const getExternalRegistry = (): ExternalRegistry => externalRegistry.current();

export interface ExternalSensorOptions {
  readonly sensorsBackend?: KeyedBackend;
  readonly scenariosBackend?: KeyedBackend;
}

export interface ExternalSensorController {
  readonly scenarios: readonly Scenario[];
  readonly hydrated: boolean;
  readonly saveScenario: (scenario: Scenario) => void;
  readonly removeScenario: (id: string) => void;
}

/**
 * Loads the stored names and scenarios, and keeps both written back.
 *
 * Same shape as the fan labels: load once, hydrate, write on a debounce, report
 * a failed write to the log rather than raise it — a name or a scenario that did
 * not save is worth a line, not a broken page.
 */
export function useExternalSensors(options: ExternalSensorOptions = {}): ExternalSensorController {
  const sensorsBackend = options.sensorsBackend ?? createKeyedBackend(EXTERNAL_SENSORS_KEY);
  const scenariosBackend = options.scenariosBackend ?? createKeyedBackend(SCENARIOS_KEY);

  const [scenarios, setScenarios] = useState<readonly Scenario[]>([]);
  const [hydrated, setHydrated] = useState(false);

  // A caller may pass a fresh object every render, so the backends cannot be
  // dependencies; the ref is stable and the effects read it when they need it.
  const backends = useRef({ sensorsBackend, scenariosBackend });
  useEffect(() => {
    backends.current = { sensorsBackend, scenariosBackend };
  });

  useEffect(() => {
    let cancelled = false;
    const current = backends.current;

    void current.sensorsBackend
      .load()
      .then((stored) => {
        if (!cancelled) externalRegistry.hydrateNames(stored);
      })
      .catch((error: unknown) => {
        reportToLog('warn', error, 'automation');
      });

    void current.scenariosBackend
      .load()
      .then((stored) => {
        if (!cancelled) setScenarios(parseScenarios(stored));
      })
      .catch((error: unknown) => {
        reportToLog('warn', error, 'automation');
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Before the first read lands this state is empty, and saving it would erase
  // the file it is about to be filled from.
  useEffect(() => {
    if (!hydrated) return;
    const current = backends.current;
    const timer = setTimeout(() => {
      void current.sensorsBackend
        .save(registryForStorage(externalRegistry.current()))
        .catch((error: unknown) => reportToLog('warn', error, 'automation'));
    }, WRITE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const current = backends.current;
    const timer = setTimeout(() => {
      void current.scenariosBackend
        .save(scenarios)
        .catch((error: unknown) => reportToLog('warn', error, 'automation'));
    }, WRITE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [scenarios, hydrated]);

  const saveScenario = useCallback((scenario: Scenario) => {
    setScenarios((current) => {
      const index = current.findIndex((candidate) => candidate.id === scenario.id);
      if (index === -1) return [...current, scenario];
      const next = [...current];
      next[index] = scenario;
      return next;
    });
  }, []);

  const removeScenario = useCallback((id: string) => {
    setScenarios((current) => current.filter((candidate) => candidate.id !== id));
  }, []);

  return { scenarios, hydrated, saveScenario, removeScenario };
}
