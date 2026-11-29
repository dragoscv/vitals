import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { initI18n } from '@vitals/i18n';

import type { HealthStatus, RevokeOutcome } from '../../features/health/api';
import { fakeHealthApi } from '../../features/health/fixtures.test-utils';
import { useNavVisibility } from '../../shell/navigation';
import { registerShellStrings } from '../../shell/strings';
import { AccountsPanel } from '../accounts/AccountsPanel';
import { HealthPanel } from './HealthPanel';

/**
 * The browser hand-off goes through Tauri's opener plugin, whose scope refuses
 * an address it does not allow. Mocked so both answers can be exercised —
 * including the refusal, which is the one that used to be invisible.
 */
const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn() }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

/**
 * A liveness bound for the waits that depend on the pairing poll, not a speed
 * assertion.
 *
 * The panel learns whether the owner approved or declined by asking the server
 * on an interval, so an assertion about the outcome cannot become true until a
 * tick lands. On a loaded runner the default 1 s wait can expire first. If the
 * poll never answers the test still fails, loud, just later.
 */
const LIVENESS_TIMEOUT_MS = 10_000;

const OFF: HealthStatus = { configured: false, base: null, tokenPrefix: null, lastUsedAt: null };
const ON: HealthStatus = {
  configured: true,
  base: 'https://Vatra.example.com',
  tokenPrefix: 'vmd_abcd',
  lastUsedAt: null,
};

/** A fixed clock, so a relative age is an exact string rather than a race. */
const NOW = Date.parse('2026-06-15T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT: HealthStatus = { ...ON, lastUsedAt: NOW - 90_000 };
const OLD: HealthStatus = { ...ON, lastUsedAt: NOW - 10 * DAY_MS };

/** Polls fast so a test waits milliseconds, not the real three seconds. */
const FAST_POLL = 20;

beforeEach(async () => {
  await initI18n('en');
  registerShellStrings();
  openUrl.mockReset();
  openUrl.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  act(() => {
    useNavVisibility.setState({ health: null });
  });
});

describe('HealthPanel', () => {
  it('shows the code, waits for approval, then reports the connection and reveals the page', async () => {
    let status = OFF;
    let polls = 0;
    const pairStart = vi.fn(() => Promise.resolve({ id: 'abcdef0123456789', code: '4821' }));
    const api = fakeHealthApi({
      status: () => Promise.resolve(status),
      pairStart,
      pairPoll: () => {
        polls += 1;
        if (polls < 2) return Promise.resolve('pending');
        status = ON;
        return Promise.resolve('approved');
      },
    });
    render(<HealthPanel api={api} pollMs={FAST_POLL} />);

    const address = await screen.findByLabelText('Vatra address');
    fireEvent.change(address, { target: { value: 'https://Vatra.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pair with code' }));

    expect(await screen.findByText('4821')).toBeTruthy();
    expect(screen.getByText('Waiting for approval…')).toBeTruthy();
    expect(pairStart).toHaveBeenCalledWith('https://Vatra.example.com', 'Vitals');
    expect(useNavVisibility.getState().health).toBe(false);

    expect(
      await screen.findByText('Connected to https://Vatra.example.com', undefined, {
        timeout: LIVENESS_TIMEOUT_MS,
      }),
    ).toBeTruthy();
    expect(screen.getByText('Key starting vmd_abcd…')).toBeTruthy();
    expect(screen.queryByText('4821')).toBeNull();
    expect(useNavVisibility.getState().health).toBe(true);
  });

  it('says so when the owner declines the code in Vatra', async () => {
    const api = fakeHealthApi({ pairPoll: () => Promise.resolve('rejected') });
    render(<HealthPanel api={api} pollMs={FAST_POLL} />);
    fireEvent.change(await screen.findByLabelText('Vatra address'), {
      target: { value: 'https://Vatra.example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pair with code' }));
    expect(
      await screen.findByText('The pairing was declined in Vatra.', undefined, {
        timeout: LIVENESS_TIMEOUT_MS,
      }),
    ).toBeTruthy();
  });

  it('explains an insecure address in plain words', async () => {
    const api = fakeHealthApi({ pairStart: () => Promise.reject(new Error('insecureUrl')) });
    render(<HealthPanel api={api} pollMs={FAST_POLL} />);
    fireEvent.change(await screen.findByLabelText('Vatra address'), {
      target: { value: 'http://Vatra.example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pair with code' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/must start with https/i);
  });

  it('offers nowhere to type an account or a password, because approving happens in Vatra', async () => {
    render(<HealthPanel api={fakeHealthApi()} pollMs={FAST_POLL} />);
    // Proves the panel is on screen first, so the assertions below cannot pass
    // by having rendered nothing at all.
    expect(await screen.findByLabelText('Vatra address')).toBeTruthy();

    // The sign-in form that used to live here took this account's email and
    // password in this window. It was removed on purpose: an account secret
    // typed into Vitals makes Vitals a password field and puts the secret in
    // the webview. This fails the moment a credential field comes back.
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });

  it('takes the user to their own Vatra in the browser, and asks for an address first', async () => {
    render(<HealthPanel api={fakeHealthApi()} pollMs={FAST_POLL} />);
    const address = await screen.findByLabelText('Vatra address');
    const open = screen.getByRole('button', { name: 'Open Vatra in your browser' });

    // Nothing to open yet, so the button is inert rather than opening a blank
    // page or the app's own directory.
    expect(open.hasAttribute('disabled')).toBe(true);

    fireEvent.change(address, { target: { value: 'https://vatra.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open Vatra in your browser' }));

    await waitFor(() => {
      expect(openUrl).toHaveBeenCalledWith('https://vatra.example.com');
    });
  });

  it('says so with the address when the browser refuses to open it, instead of doing nothing', async () => {
    // The opener plugin's scope can refuse an address; that arrives as a
    // rejected promise, and an unhandled one is a button that appears dead.
    openUrl.mockRejectedValueOnce(new Error('url not allowed'));
    render(<HealthPanel api={fakeHealthApi()} pollMs={FAST_POLL} />);
    fireEvent.change(await screen.findByLabelText('Vatra address'), {
      target: { value: 'https://vatra.example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open Vatra in your browser' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('https://vatra.example.com');
  });

  it('disconnects only after a confirmation and hides the page again', async () => {
    let status = ON;
    const disconnect = vi.fn((): Promise<RevokeOutcome> => {
      status = OFF;
      return Promise.resolve('revoked');
    });
    render(
      <HealthPanel
        api={fakeHealthApi({ status: () => Promise.resolve(status), disconnect })}
        pollMs={FAST_POLL}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    expect(disconnect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, disconnect' }));

    expect(await screen.findByText('Not connected')).toBeTruthy();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(useNavVisibility.getState().health).toBe(false);
  });

  it('shows a relative age for a read within the last day', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    render(<HealthPanel api={fakeHealthApi({ status: () => Promise.resolve(RECENT) })} />);
    expect(await screen.findByText('Last used 1m 30s ago')).toBeTruthy();
  });

  it('shows the date rather than an ever-growing age once a read is old', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    render(<HealthPanel api={fakeHealthApi({ status: () => Promise.resolve(OLD) })} />);
    const expected = new Intl.DateTimeFormat('en', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(OLD.lastUsedAt ?? 0));
    expect(await screen.findByText(`Last used ${expected}`)).toBeTruthy();
  });

  it('says a connection has never been used rather than showing a zero time', async () => {
    render(<HealthPanel api={fakeHealthApi({ status: () => Promise.resolve(ON) })} />);
    expect(await screen.findByText('Not used yet')).toBeTruthy();
  });

  it('removes the local key even when the revoke call fails, and says the key may be live', async () => {
    let status = ON;
    const disconnect = vi.fn((): Promise<RevokeOutcome> => {
      status = OFF;
      return Promise.resolve('failed');
    });
    render(
      <HealthPanel
        api={fakeHealthApi({ status: () => Promise.resolve(status), disconnect })}
        pollMs={FAST_POLL}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, disconnect' }));

    // Gone from this computer whatever Vatra answered, and honest that the key
    // may live on there.
    expect(await screen.findByText('Not connected')).toBeTruthy();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(useNavVisibility.getState().health).toBe(false);
    expect(await screen.findByText(/could not be reached to revoke the key/i)).toBeTruthy();
  });

  it('reports a service that does not offer revocation as "not offered", not as a failure', async () => {
    let status = ON;
    const disconnect = vi.fn((): Promise<RevokeOutcome> => {
      status = OFF;
      return Promise.resolve('notOffered');
    });
    render(
      <HealthPanel
        api={fakeHealthApi({ status: () => Promise.resolve(status), disconnect })}
        pollMs={FAST_POLL}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, disconnect' }));

    expect(await screen.findByText(/does not offer key revocation yet/i)).toBeTruthy();
    expect(screen.queryByText(/could not be reached to revoke the key/i)).toBeNull();
  });
});

/**
 * The same guarantee at the tab that contains the panel: the Accounts tab is
 * where a person looks to see when a connection was last used.
 */
describe('Accounts tab', () => {
  it('shows when the Vatra connection was last used', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    render(<AccountsPanel healthApi={fakeHealthApi({ status: () => Promise.resolve(RECENT) })} />);
    expect(await screen.findByText('Last used 1m 30s ago')).toBeTruthy();
  });
});
