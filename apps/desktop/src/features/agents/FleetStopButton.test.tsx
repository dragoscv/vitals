/**
 * The stop-the-fleet control. Two things are pinned here that a press alone
 * cannot show: the modal states what the recorded stops did (who, when, how
 * many out of how many), and the menu that opens it is labelled.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { i18n, initI18n } from '@vitals/i18n';
import { TooltipProvider } from '@vitals/ui';

import { FleetStopButton } from './FleetStopButton';
import type {
  FleetChat,
  FleetStopRecord,
  FleetStopRequest,
  FleetStopResult,
  FleetStopStatus,
} from './fleetModel';
import { useNavVisibility } from '../../shell/navigation';
import { registerAgentsStrings } from './strings';
import type { FleetSource } from './useFleet';

vi.mock('../../shell/host', () => ({ hasTauriHost: () => true }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(() => Promise.resolve({ signedIn: false, hosts: [], error: null })),
}));

/**
 * A toast is how a stop reports the part only the answer carries (the cloud
 * workspaces and what they cost), so the message is asserted on rather than
 * scraped out of the DOM - the same way `ExportButton.test.tsx` does it.
 */
const toastSuccess = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({
  toast: { success: toastSuccess, warning: toastWarning, error: vi.fn(), loading: vi.fn() },
}));

beforeAll(async () => {
  await initI18n();
  registerAgentsStrings();
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});

const NOW = Date.now();

function chat(id: string, working: boolean, repo: string | null): FleetChat {
  return { id, client: 'vscode-copilot-insiders', repo, working, idleSeconds: 3, grewBytes: 1024 };
}

/// Two working and one idle chat, so "of Y" is not the same number as "X".
const CHATS: readonly FleetChat[] = [
  chat('c1', true, 'codai'),
  chat('c2', true, 'brivio'),
  chat('c3', false, 'codai'),
];

const HISTORY: readonly FleetStopRecord[] = [
  {
    at: new Date(NOW - 120_000).toISOString(),
    kind: 'stop',
    scope: 'repo',
    target: 'codai',
    reason: 'restart',
    reached: 3,
    activeBefore: 5,
  },
  {
    at: new Date(NOW - 3_600_000).toISOString(),
    kind: 'stop',
    scope: 'all',
    target: null,
    reason: 'restart',
    reached: 7,
    activeBefore: 7,
  },
];

function sourceOf(
  chats: readonly FleetChat[],
  history: readonly FleetStopRecord[],
  onStop: (request: FleetStopRequest) => void = () => undefined,
): FleetSource {
  const status: FleetStopStatus = {
    armed: false,
    armedAt: null,
    reason: '',
    lanesHeld: 2,
    activeChats: chats.filter((c) => c.working).length,
  };
  return {
    activeChats: () => Promise.resolve(chats),
    status: () => Promise.resolve(status),
    stop: (request): Promise<FleetStopResult> => {
      onStop(request);
      return Promise.resolve({
        armed: true,
        messageId: 'm1',
        reached: 2,
        scope: 'all',
        cloudStopped: 0,
        cloudCost: null,
        machines: [],
      });
    },
    clear: () => Promise.resolve(true),
    history: () => Promise.resolve(history),
  };
}

/**
 * Mirrors the shell: one provider near the root, because the dropdown's cloud
 * item is wrapped in a tooltip and Radix refuses one without an ancestor.
 */
function renderButton(source: FleetSource): ReturnType<typeof render> {
  return render(
    <TooltipProvider>
      <FleetStopButton source={source} />
    </TooltipProvider>,
  );
}

/** Opens the chevron menu and the modal behind it, the way a person does. */
async function openModal(): Promise<HTMLElement> {
  const trigger = screen.getByRole('button', { name: 'More stop options' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Choose agents…' }));
  return screen.findByRole('dialog');
}

describe('the fleet-stop control', () => {
  it('stops the whole fleet from the primary action', async () => {
    const requests: FleetStopRequest[] = [];
    renderButton(sourceOf(CHATS, HISTORY, (r) => requests.push(r)));

    const button = await screen.findByRole('button', { name: 'Stop the fleet' });
    fireEvent.click(button);

    await waitFor(() => {
      expect(requests.length).toBe(1);
    });
    expect(requests[0]?.scope).toBe('all');
    expect(requests[0]?.includeCloud).toBe(false);
  });

  it('asks for the cloud workspaces too, and only when that item is used', async () => {
    // The cloud item is gated on the Codwen account, so sign the picker in.
    useNavVisibility.setState({ codwen: true });
    const requests: FleetStopRequest[] = [];
    renderButton(sourceOf(CHATS, HISTORY, (r) => requests.push(r)));

    const trigger = await screen.findByRole('button', { name: 'More stop options' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: /Also stop cloud jobs/ }));

    await waitFor(() => {
      expect(requests.length).toBe(1);
    });
    // Before this test the item only changed the wording of the reason: the
    // flag is what actually suspends the workspaces that keep billing.
    expect(requests[0]?.includeCloud).toBe(true);
    useNavVisibility.setState({ codwen: false });
  });

  it('lists every recorded stop, newest first, saying who and how many', async () => {
    renderButton(sourceOf(CHATS, HISTORY));
    const dialog = await openModal();

    const section = within(dialog).getByRole('region', { name: 'Recent stops' });
    const rows = within(section).getAllByRole('listitem');
    expect(rows.length).toBe(2);

    // The source returns newest first and the UI must not re-order it.
    expect(within(rows[0]!).getByText('codai')).toBeTruthy();
    // The count and the time are one line, so assert the line's content.
    expect(rows[0]!.textContent).toContain('3 of 5 stopped');
    expect(rows[0]!.textContent).toContain('ago');
    expect(within(rows[1]!).getByText('No repository')).toBeTruthy();
    expect(rows[1]!.textContent).toContain('7 of 7 stopped');
  });

  it('shows a resume as its own row, without a stop count it never had', async () => {
    const resume: readonly FleetStopRecord[] = [
      {
        at: new Date(NOW - 30_000).toISOString(),
        kind: 'resume',
        scope: 'all',
        target: null,
        reason: 'resumed from the page',
        reached: 0,
        activeBefore: 2,
      },
    ];
    renderButton(sourceOf(CHATS, resume));
    const dialog = await openModal();

    const section = within(dialog).getByRole('region', { name: 'Recent stops' });
    const rows = within(section).getAllByRole('listitem');
    expect(rows.length).toBe(1);
    expect(within(rows[0]!).getByText('Resumed')).toBeTruthy();
    // A resume reaches nobody: a "0 of 2 stopped" line would be a number about
    // the wrong event, so there must be none.
    expect(rows[0]!.textContent).not.toContain('stopped');
  });

  it('does not invent a total for a stop that could not be measured', async () => {
    // The live press ran on a cold window and recorded "6 of 0": with no
    // measured total the row must state the count alone, because "of 0" is a
    // claim about the machine that was never made.
    const unmeasured: readonly FleetStopRecord[] = [
      {
        at: new Date(NOW - 10_000).toISOString(),
        kind: 'stop',
        scope: 'chat',
        target: 'some-chat',
        reason: 'live press on a cold window',
        reached: 6,
        activeBefore: null,
      },
    ];
    renderButton(sourceOf(CHATS, unmeasured));
    const dialog = await openModal();

    const section = within(dialog).getByRole('region', { name: 'Recent stops' });
    const row = within(section).getAllByRole('listitem')[0]!;
    expect(row.textContent).toContain('6 stopped');
    expect(row.textContent).not.toContain('of');
  });

  it('says nothing has been stopped rather than showing an empty list', async () => {
    renderButton(sourceOf(CHATS, []));
    const dialog = await openModal();

    const section = within(dialog).getByRole('region', { name: 'Recent stops' });
    expect(within(section).getByText('Nothing has been stopped yet.')).toBeTruthy();
    expect(within(section).queryAllByRole('listitem').length).toBe(0);
  });

  it('says a stop is still being delivered instead of claiming a reach', async () => {
    // `stop` writes the row before it broadcasts - that is what stops the
    // history looking empty for the seconds a fleet takes to tell. A row read
    // in that window has no reach, and printing the reach it does not have as
    // a zero would be the exact lie the rule against invented numbers forbids.
    const inFlight: readonly FleetStopRecord[] = [
      {
        at: new Date(NOW - 2_000).toISOString(),
        kind: 'stop',
        scope: 'all',
        target: null,
        reason: 'just pressed',
        reached: null,
        activeBefore: 5,
        state: 'sending',
      },
    ];
    renderButton(sourceOf(CHATS, inFlight));
    const dialog = await openModal();

    const section = within(dialog).getByRole('region', { name: 'Recent stops' });
    const row = within(section).getAllByRole('listitem')[0]!;
    expect(within(row).getByText('Sending…')).toBeTruthy();
    expect(row.textContent).not.toContain('stopped');
  });

  it('says what a stop is no longer paying, on the row itself', async () => {
    // The toast is a moment; the row is the record. What the stop saved has to
    // survive the toast, and it is a range while the workspace machine type is
    // not reported.
    const withCost: readonly FleetStopRecord[] = [
      {
        at: new Date(NOW - 8_000).toISOString(),
        kind: 'stop',
        scope: 'all',
        target: null,
        reason: 'stopped with the cloud',
        reached: 4,
        activeBefore: 6,
        state: 'sent',
        cloudCost: { minUsdPerHour: 1.554, maxUsdPerHour: 5.2762 },
      },
    ];
    renderButton(sourceOf(CHATS, withCost));
    const dialog = await openModal();

    const section = within(dialog).getByRole('region', { name: 'Recent stops' });
    const row = within(section).getAllByRole('listitem')[0]!;
    expect(row.textContent).toContain('no longer paying $1.55–$5.28 per hour');
    expect(row.textContent).toContain('4 of 6 stopped');
  });

  it('says the message never went rather than that the fleet stopped', async () => {
    // The latch is armed before the broadcast, so a stop whose message could
    // not be delivered still took effect through the hooks. The row has to say
    // what actually failed: the delivery, not the stop.
    const undelivered: readonly FleetStopRecord[] = [
      {
        at: new Date(NOW - 5_000).toISOString(),
        kind: 'stop',
        scope: 'all',
        target: null,
        reason: 'agentq could not be run',
        reached: null,
        activeBefore: 2,
        state: 'failed',
      },
    ];
    renderButton(sourceOf(CHATS, undelivered));
    const dialog = await openModal();

    const section = within(dialog).getByRole('region', { name: 'Recent stops' });
    const row = within(section).getAllByRole('listitem')[0]!;
    expect(within(row).getByText('Message not delivered')).toBeTruthy();
    expect(row.textContent).not.toContain('stopped');
  });

  it('names what the suspended cloud workspaces were costing, as a bound', async () => {
    useNavVisibility.setState({ codwen: true });
    toastSuccess.mockClear();
    const source: FleetSource = {
      ...sourceOf(CHATS, HISTORY),
      stop: () =>
        Promise.resolve({
          armed: true,
          messageId: 'm1',
          reached: 1,
          scope: 'all',
          cloudStopped: 2,
          machines: [],
          // The CLI does not report a workspace's machine type, so the app
          // bounds the saving with the cheapest and the dearest type in use
          // rather than inventing a single figure.
          cloudCost: { minUsdPerHour: 1.554, maxUsdPerHour: 5.2762 },
        }),
    };
    renderButton(source);
    const trigger = await screen.findByRole('button', { name: 'More stop options' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: /Also stop cloud jobs/ }));

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith(
        '2 cloud workspace(s) suspended — $1.55–$5.28 per hour at list prices.',
        expect.anything(),
      );
    });
    useNavVisibility.setState({ codwen: false });
  });

  it('falls back to the count when the answer carries no cost at all', async () => {
    useNavVisibility.setState({ codwen: true });
    toastSuccess.mockClear();
    const source: FleetSource = {
      ...sourceOf(CHATS, HISTORY),
      stop: () =>
        Promise.resolve({
          armed: true,
          messageId: 'm1',
          reached: 1,
          scope: 'all',
          cloudStopped: 1,
          cloudCost: null,
          machines: [],
        }),
    };
    renderButton(source);
    const trigger = await screen.findByRole('button', { name: 'More stop options' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: /Also stop cloud jobs/ }));

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith(
        '1 cloud workspace(s) suspended — they no longer bill.',
        expect.anything(),
      );
    });
    useNavVisibility.setState({ codwen: false });
  });

  it('warns that a stop lands at a checkpoint only while lanes are held', async () => {
    renderButton(sourceOf(CHATS, HISTORY));
    expect(await screen.findByText(/build lane\(s\) held/)).toBeTruthy();

    // With nothing in flight there is no checkpoint to warn about, and a
    // permanent warning is one nobody reads.
    cleanup();
    const idle: FleetSource = {
      ...sourceOf(CHATS, HISTORY),
      status: () =>
        Promise.resolve({
          armed: false,
          armedAt: null,
          reason: '',
          lanesHeld: 0,
          activeChats: 2,
        }),
    };
    renderButton(idle);
    await screen.findByRole('button', { name: 'Stop the fleet' });
    expect(screen.queryByText(/build lane\(s\) held/)).toBeNull();
  });

  it('asks for the other machines too, and only from that item', async () => {
    const requests: FleetStopRequest[] = [];
    renderButton(sourceOf(CHATS, HISTORY, (r) => requests.push(r)));

    const trigger = await screen.findByRole('button', { name: 'More stop options' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: /Also stop my other machines/ }));

    await waitFor(() => {
      expect(requests.length).toBe(1);
    });
    expect(requests[0]?.includeRemote).toBe(true);
    // The cloud and the remote machines are separate consents: asking for one
    // must not ask for the other.
    expect(requests[0]?.includeCloud).toBe(false);
  });

  it('names the machine it could not reach instead of reporting a clean stop', async () => {
    toastWarning.mockClear();
    const source: FleetSource = {
      ...sourceOf(CHATS, HISTORY),
      stop: () =>
        Promise.resolve({
          armed: true,
          messageId: 'm1',
          reached: 2,
          scope: 'all',
          cloudStopped: 0,
          cloudCost: null,
          machines: [
            { label: 'Vivobook', host: 'vivobook', ok: true, why: null },
            {
              label: 'Desk',
              host: 'desk',
              ok: false,
              why: 'Permission denied (publickey).',
            },
          ],
        }),
    };
    renderButton(source);
    const trigger = await screen.findByRole('button', { name: 'More stop options' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: /Also stop my other machines/ }));

    await waitFor(() => {
      expect(toastWarning).toHaveBeenCalledWith(
        '1 of 2 other machine(s) stopped · could not reach: Desk',
        expect.anything(),
      );
    });
  });
});
