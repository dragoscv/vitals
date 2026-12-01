/**
 * Runs the MQTT reader while the settings ask for it, and feeds what arrives
 * into the same store the rest of the app reads external values from.
 *
 * The reader is a Rust task with its own connection, so this hook's job is
 * only to keep it in step with the settings and to forward what it delivers.
 * Keeping that in one effect means there is exactly one place where "on" is
 * turned into a running connection — and one place to look when a sensor does
 * not appear.
 */

import { useEffect, useState } from 'react';

import { useSettings } from '../../settings/store';
import { defaultReadsApi, toExternalReading } from '../../settings/mqtt/reads';
import { externalRegistry } from './useExternalSensors';

/** What the panel shows when the reader could not start. */
export interface MqttReadingStatus {
  /** The refusal, in the backend's words, or null. */
  readonly error: string | null;
}

export function useMqttReadings(): MqttReadingStatus {
  const hydrated = useSettings((state) => state.hydrated);
  const { url, username, reads } = useSettings((state) => state.settings.mqtt);
  const sensors = reads.sensors;
  const [error, setError] = useState<string | null>(null);

  // The event listener is installed once and removed on unmount: it does not
  // depend on the settings, and re-installing it on every change would be a
  // window in which readings are dropped.
  useEffect(() => {
    const api = defaultReadsApi();
    let unsubscribe: (() => void) | undefined;
    let abandoned = false;
    void api
      .onReading((reading) => {
        const external = toExternalReading(reading);
        // A reading whose unit the app cannot name is dropped rather than
        // stored: it could not take part in a rule, and showing it would
        // suggest otherwise.
        if (external !== null) externalRegistry.publish(external);
      })
      .then((off) => {
        if (abandoned) off();
        else unsubscribe = off;
      })
      .catch(() => {
        // No host, or a listener the host refused: nothing to forward, and
        // the start effect below reports the failure the user can act on.
      });
    return () => {
      abandoned = true;
      unsubscribe?.();
    };
  }, []);

  // The switch, the address and the list together decide whether a connection
  // is worth having. Any edit restarts the reader, because the set of topics
  // it watches is what it was started with.
  useEffect(() => {
    if (!hydrated) return;
    const api = defaultReadsApi();
    let abandoned = false;
    const wanted = reads.enabled && url.trim() !== '' && sensors.length > 0;
    const work = wanted ? api.start({ url, username, sensors }) : api.stop();
    work
      .then(() => {
        if (!abandoned) setError(null);
      })
      .catch((cause: unknown) => {
        if (abandoned) return;
        setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      abandoned = true;
    };
  }, [hydrated, url, username, reads.enabled, sensors]);

  return { error };
}
