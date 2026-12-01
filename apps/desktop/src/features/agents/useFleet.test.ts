/**
 * The Tauri bridge itself: the hook's injected source is what the screens are tested through, so the
 * mapping from a request to the command's arguments had no test at all - and a flag that never reaches
 * the command is invisible in the UI, which is exactly how the cloud item came to only change the
 * wording of the reason.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn(() =>
  Promise.resolve({ armed: true, messageId: 'm', reached: 0, scope: 'all', cloudStopped: 0 }),
);
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const { tauriFleetSource } = await import('./useFleet');

beforeEach(() => {
  invoke.mockClear();
});

describe('the fleet-stop Tauri bridge', () => {
  it('carries the cloud flag into the command, and defaults it to false', async () => {
    await tauriFleetSource.stop({ scope: 'all', includeCloud: true, includeRemote: true });
    expect(invoke).toHaveBeenCalledWith('fleet_stop', {
      scope: 'all',
      target: null,
      reason: '',
      includeCloud: true,
      includeRemote: true,
    });

    invoke.mockClear();
    await tauriFleetSource.stop({ scope: 'repo', target: 'vitals', reason: 'why' });
    expect(invoke).toHaveBeenCalledWith('fleet_stop', {
      scope: 'repo',
      target: 'vitals',
      reason: 'why',
      includeCloud: false,
      // Separate consents: the cloud and the other machines are asked for one
      // at a time, and both default to off.
      includeRemote: false,
    });
  });

  it('answers the history with the limit the caller asked for', async () => {
    await tauriFleetSource.history(10);
    expect(invoke).toHaveBeenCalledWith('fleet_history', { limit: 10 });
  });
});
