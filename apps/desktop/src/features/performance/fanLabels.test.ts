import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { KeyedBackend } from '@/settings/persistence';

import {
  fanLabelFor,
  fanSensorFor,
  isFanRenamed,
  parseFanLabels,
  renameFan,
  setFanSensor,
} from './fanLabels';
import { useFanLabels } from './useFanLabels';

/** A backend that answers with `stored` and records every write. */
function memoryBackend(stored: unknown) {
  const saved: unknown[] = [];
  const backend: KeyedBackend = {
    load: () => Promise.resolve(stored),
    save: (value) => {
      saved.push(value);
      return Promise.resolve();
    },
  };
  return { backend, saved };
}

describe('parseFanLabels', () => {
  it('keeps a name, trims it, and keeps the sensor it was paired with', () => {
    const labels = parseFanLabels({
      'System 4 Pump': { name: '  CPU pump  ', sensor: 'cpu' },
    });

    expect(labels['System 4 Pump']).toEqual({ name: 'CPU pump', sensor: 'cpu' });
  });

  it('survives anything that is not a record of headers', () => {
    // Every one of these is a file a previous version, a hand edit or a
    // half-written save can leave behind, and a cosmetic name must not be able
    // to stop the Thermals page from opening.
    for (const value of [null, undefined, 42, 'Fan 1', ['Fan 1'], true]) {
      expect(parseFanLabels(value)).toEqual({});
    }

    expect(parseFanLabels({ 'Fan 1': null, 'Fan 2': 'CPU', 'Fan 3': [] })).toEqual({});
  });

  it('drops an entry that says nothing rather than keeping an empty record', () => {
    expect(parseFanLabels({ 'Fan 1': { name: '   ', sensor: '' } })).toEqual({});
  });

  it('caps a name at a length the control can show', () => {
    const labels = parseFanLabels({ 'Fan 1': { name: 'x'.repeat(80), sensor: null } });

    expect(labels['Fan 1']?.name).toHaveLength(40);
  });

  it('keeps a chosen sensor even before the fan has been named', () => {
    expect(parseFanLabels({ 'Fan 1': { sensor: 'gpu' } })).toEqual({
      'Fan 1': { name: '', sensor: 'gpu' },
    });
  });
});

describe('renameFan', () => {
  it('names a header and leaves the sensor chosen for it alone', () => {
    const before = { 'Fan 1': { name: '', sensor: 'cpu' } };
    const after = renameFan(before, 'Fan 1', 'Top radiator');

    expect(after['Fan 1']).toEqual({ name: 'Top radiator', sensor: 'cpu' });
    expect(before['Fan 1']?.name).toBe('');
  });

  it('removes the entry when the name is cleared and no sensor was chosen', () => {
    const after = renameFan({ 'Fan 1': { name: 'Top radiator', sensor: null } }, 'Fan 1', '   ');

    expect('Fan 1' in after).toBe(false);
  });

  it('keeps a sensor when the name is cleared out from under it', () => {
    const after = renameFan({ 'Fan 1': { name: 'Top radiator', sensor: 'cpu' } }, 'Fan 1', '');

    expect(after['Fan 1']).toEqual({ name: '', sensor: 'cpu' });
  });
});

describe('setFanSensor', () => {
  it('records a sensor and keeps the name', () => {
    const after = setFanSensor({ 'Fan 1': { name: 'Top radiator', sensor: null } }, 'Fan 1', 'cpu');

    expect(after['Fan 1']).toEqual({ name: 'Top radiator', sensor: 'cpu' });
  });

  it('removes the entry when the last thing it held is cleared', () => {
    const after = setFanSensor({ 'Fan 1': { name: '', sensor: 'cpu' } }, 'Fan 1', null);

    expect('Fan 1' in after).toBe(false);
  });
});

describe('what the page shows', () => {
  it('falls back to the header the board reported', () => {
    expect(fanLabelFor({}, 'CPU OPT')).toBe('CPU OPT');
    // A blank name only ever reaches the page through the parser, which is
    // what turns a hand-edited `"   "` into the empty string this falls back
    // on; a map built by hand with spaces in it is a state this module does
    // not produce and does not promise to read.
    const blanked = parseFanLabels({ 'CPU OPT': { name: '   ', sensor: null } });
    expect(fanLabelFor(blanked, 'CPU OPT')).toBe('CPU OPT');
  });

  it('uses the name the person typed once there is one', () => {
    expect(fanLabelFor({ 'CPU OPT': { name: 'Rear exhaust', sensor: null } }, 'CPU OPT')).toBe(
      'Rear exhaust',
    );
    expect(isFanRenamed({ 'CPU OPT': { name: 'Rear exhaust', sensor: null } }, 'CPU OPT')).toBe(
      true,
    );
    expect(isFanRenamed({}, 'CPU OPT')).toBe(false);
  });

  it('reports no sensor until one is chosen', () => {
    expect(fanSensorFor({}, 'Fan 1')).toBeNull();
    expect(fanSensorFor({ 'Fan 1': { name: '', sensor: 'cpu' } }, 'Fan 1')).toBe('cpu');
  });
});

describe('useFanLabels', () => {
  it('shows the stored names, and keeps the other fan when one is renamed', async () => {
    const { backend, saved } = memoryBackend({
      'Fan 1': { name: 'Top radiator', sensor: null },
    });
    const { result } = renderHook(() => useFanLabels({ backend }));

    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });
    expect(fanLabelFor(result.current.labels, 'Fan 1')).toBe('Top radiator');

    act(() => {
      result.current.rename('System 4 Pump', 'CPU pump');
    });

    await waitFor(() => {
      expect(saved.at(-1)).toEqual({
        'Fan 1': { name: 'Top radiator', sensor: null },
        'System 4 Pump': { name: 'CPU pump', sensor: null },
      });
    });
  });

  it('saves nothing until the stored names have been read', async () => {
    // The erase-the-file bug: the state is `{}` until the read lands, so a
    // save that runs on mount writes an empty record over the names someone
    // typed last week.
    let release: (value: unknown) => void = () => {};
    const gate = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    const saved: unknown[] = [];
    const backend: KeyedBackend = {
      load: () => gate,
      save: (value) => {
        saved.push(value);
        return Promise.resolve();
      },
    };

    const { result } = renderHook(() => useFanLabels({ backend }));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(saved).toEqual([]);

    await act(async () => {
      release({ 'Fan 1': { name: 'Top radiator', sensor: null } });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });
    expect(fanLabelFor(result.current.labels, 'Fan 1')).toBe('Top radiator');
  });

  it('puts the board name back when the header is reset', async () => {
    const { backend } = memoryBackend({ 'Fan 1': { name: 'Top radiator', sensor: 'cpu' } });
    const { result } = renderHook(() => useFanLabels({ backend }));

    await waitFor(() => {
      expect(result.current.hydrated).toBe(true);
    });

    act(() => {
      result.current.reset('Fan 1');
    });

    expect(fanLabelFor(result.current.labels, 'Fan 1')).toBe('Fan 1');
    // The sensor is a separate decision and outlives the name.
    expect(fanSensorFor(result.current.labels, 'Fan 1')).toBe('cpu');
  });
});
