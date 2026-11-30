/**
 * The fan names, read once and written back when they change.
 *
 * Same shape as the machine list in the widgets area, deliberately: one key of
 * the shared settings file, a debounce so a name typed character by character
 * is one write, and a failed write reported to the log rather than raised — a
 * name that did not save is worth a line, not a broken page.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { reportToLog } from '@/lib/logToFile';
import { createKeyedBackend, type KeyedBackend } from '@/settings/persistence';

import {
  parseFanLabels,
  renameFan,
  setFanKind,
  setFanSensor,
  type FanLabelMap,
  type HeaderKind,
} from './fanLabels';
import { setActiveFanLabels } from './fanLabels';

/** One key of the shared settings file, alongside `widgets` and `app`. */
const FAN_LABELS_KEY = 'fan-labels';
/** The same interval the widget registry uses for its own durable write. */
const WRITE_DEBOUNCE_MS = 250;

export interface FanLabelController {
  readonly labels: FanLabelMap;
  /** False until the stored names have been read. */
  readonly hydrated: boolean;
  readonly rename: (header: string, name: string) => void;
  readonly setSensor: (header: string, sensor: string | null) => void;
  /** Marks a header as a pump, or back to an ordinary fan. */
  readonly setKind: (header: string, kind: HeaderKind) => void;
  /** Puts the header's own name back. */
  readonly reset: (header: string) => void;
}

export interface FanLabelOptions {
  readonly backend?: KeyedBackend;
}

export function useFanLabels(options: FanLabelOptions = {}): FanLabelController {
  const { backend = createKeyedBackend(FAN_LABELS_KEY) } = options;

  const [labels, setLabels] = useState<FanLabelMap>({});
  const [hydrated, setHydrated] = useState(false);

  // A caller may pass a fresh object literal, so the backend cannot be a
  // dependency. The ref is stable and each effect reads it when it needs it.
  const backendRef = useRef(backend);
  useEffect(() => {
    backendRef.current = backend;
  });

  useEffect(() => {
    let cancelled = false;

    void backendRef.current
      .load()
      .then((raw) => {
        if (!cancelled) setLabels(parseFanLabels(raw));
      })
      .catch((error: unknown) => {
        reportToLog('warn', error, 'performance');
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [backendRef]);

  useEffect(() => {
    // Before the first read lands, this state is `{}` — saving it would erase
    // the file it is about to be filled from.
    if (!hydrated) return;

    // Published as well as saved: the recorder runs outside React and needs the
    // sensor choice to pair a frame with the temperature its owner picked.
    setActiveFanLabels(labels);

    const timer = setTimeout(() => {
      void backendRef.current.save(labels).catch((error: unknown) => {
        reportToLog('warn', error, 'performance');
      });
    }, WRITE_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [labels, hydrated, backendRef]);

  const rename = useCallback((header: string, name: string) => {
    setLabels((current) => renameFan(current, header, name));
  }, []);

  const setSensor = useCallback((header: string, sensor: string | null) => {
    setLabels((current) => setFanSensor(current, header, sensor));
  }, []);

  const setKind = useCallback((header: string, kind: HeaderKind) => {
    setLabels((current) => setFanKind(current, header, kind));
  }, []);

  const reset = useCallback((header: string) => {
    setLabels((current) => renameFan(current, header, ''));
  }, []);

  return { labels, hydrated, rename, setSensor, setKind, reset };
}
