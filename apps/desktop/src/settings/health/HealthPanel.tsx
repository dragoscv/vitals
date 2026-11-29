import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Input, Skeleton } from '@vitals/ui';

import { since } from '../../features/agents/model';
import type { HealthApi, RevokeOutcome } from '../../features/health/api';
import { HEALTH_NS, registerHealthStrings } from '../../features/health/strings';
import { SettingsSection } from '../SettingsRow';
import { type CodeOutcome, useHealthConnection } from './useHealthConnection';

export interface HealthPanelProps {
  /** Injectable so the panel is testable without a Tauri host. */
  readonly api?: HealthApi;
  /** How often to ask Vatra whether the code was approved. Tests shorten it. */
  readonly pollMs?: number;
}

const FAILURES = new Set(['invalidUrl', 'insecureUrl', 'unreachable', 'slowDown']);

const OUTCOME_KEY: Record<CodeOutcome, string> = {
  pending: 'settings.codeWaiting',
  rejected: 'settings.codeRejected',
  expired: 'settings.codeExpired',
};

type T = (key: string, options?: Record<string, unknown>) => string;

/** Within a day an age is useful; beyond it a date is. */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When this connection last served a read.
 *
 * Relative within the last day, rendered by the same duration formatter the AI
 * page uses (`since`), so "1h 04m" reads the same everywhere in the app. Beyond
 * that it becomes an absolute date, because a large relative age is a
 * subtraction the reader should not have to do.
 */
function lastUsedLine(t: T, at: number, now: number, locale: string): string {
  if (now - at < DAY_MS) return t('settings.lastUsedAgo', { ago: since(at, now) });
  return t('settings.lastUsedOn', {
    date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(at),
    ),
  });
}

/** The one line a finished disconnect shows; nothing for a state that cannot arise here. */
function revokeLine(t: T, outcome: RevokeOutcome): string | null {
  switch (outcome) {
    case 'revoked':
      return t('settings.revoked');
    case 'notOffered':
      return t('settings.revokeNotOffered');
    case 'failed':
      return t('settings.revokeFailed');
    case 'notConfigured':
      return null;
  }
}

/** How often the last-used line re-reads the clock. A minute is plenty. */
const AGE_TICK_MS = 60_000;

/**
 * The last-used line, with its own clock.
 *
 * Its own component so a tick redraws one line instead of the whole panel, and
 * the clock is read in an initialiser and an effect, never during the panel's
 * render: `Date.now()` on a render path is impure (`react-hooks/purity`) and
 * React is free to draw two different ages for the same read. Same shape as the
 * shell's `StaleBanner` and the tracking page's `ScanAge`.
 */
function LastUsedLine({ at }: { readonly at: number | null }) {
  const { t: raw, i18n } = useTranslation(HEALTH_NS);
  const t = raw as unknown as T;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, AGE_TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);

  return (
    <p className="py-1 text-2xs text-[var(--color-fg-muted)]">
      {at === null ? t('settings.lastUsedNever') : lastUsedLine(t, at, now, i18n.language)}
    </p>
  );
}

function defaultDeviceName(): string {
  return 'Vitals';
}

/**
 * Opens an address in the user's default browser, which is where an account is
 * approved. Nothing is ever typed into this window: the account's own page
 * decides who gets what, and this only takes the user there.
 *
 * The failure is reported rather than swallowed — a silently dead button is
 * indistinguishable from a button nobody pressed.
 */
async function openInBrowser(url: string, onFailed: (failed: boolean) => void): Promise<void> {
  onFailed(false);
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } catch {
    onFailed(true);
  }
}

/**
 * "Show my health from Vatra on this computer."
 *
 * One way in: a four-digit code the owner approves in Vatra. The key that
 * comes back lands in the OS secure store and only its first eight characters
 * are ever shown.
 *
 * There used to be a second way — the account's email and password, typed
 * here. It is gone on purpose, and so is everything behind it: the API member,
 * the hook member and the `health_sign_in` command itself. An account secret
 * must never be entered into this window — it makes Vitals a password field,
 * it puts a credential in the webview's memory, and it teaches the user to
 * type it somewhere the account never agreed to. The pairing code is approved
 * inside Vatra, where the account and its permissions already live.
 */
export function HealthPanel({ api, pollMs }: HealthPanelProps = {}) {
  // Registered here as well as by the page: the settings chunk can open
  // before the Health page has ever loaded.
  useState(() => {
    registerHealthStrings();
    return null;
  });
  const { t: raw } = useTranslation(HEALTH_NS);
  const t = raw as unknown as T;
  const conn = useHealthConnection(api, pollMs);
  const [base, setBase] = useState<string | null>(null);
  const [name, setName] = useState(defaultDeviceName);
  const [confirming, setConfirming] = useState(false);
  // The opener plugin refuses an address outside its scope, and that refusal
  // is a runtime error with no visible effect — the user presses the button and
  // nothing happens. So it is caught and shown, with the address that could not
  // be opened, rather than swallowed.
  const [openFailed, setOpenFailed] = useState(false);

  const address = base ?? conn.status?.base ?? '';
  const failure =
    conn.error === null
      ? null
      : FAILURES.has(conn.error)
        ? t(`settings.failure.${conn.error}`)
        : t('settings.failure.generic', { message: conn.error });

  if (conn.status === null) {
    return <Skeleton className="h-40" />;
  }

  const connected = conn.status.configured;
  const revoke = conn.revoked === null ? null : revokeLine(t, conn.revoked);

  return (
    <div>
      <SettingsSection title={t('settings.title')}>
        <p className="py-2 text-2xs text-[var(--color-fg-muted)]">{t('settings.intro')}</p>

        <p role="status" className="py-1 text-sm">
          {connected && conn.status.base !== null
            ? t('settings.connected', { base: conn.status.base })
            : t('settings.notConnected')}
          {connected && conn.status.tokenPrefix !== null && (
            <span className="ml-2 font-mono text-2xs text-[var(--color-fg-muted)]">
              {t('settings.keyPrefix', { prefix: conn.status.tokenPrefix })}
            </span>
          )}
        </p>

        {connected && <LastUsedLine at={conn.status.lastUsedAt} />}

        {revoke !== null && (
          <p role="status" className="py-1 text-2xs text-[var(--color-fg-muted)]">
            {revoke}
          </p>
        )}

        {failure !== null && (
          <p role="alert" className="py-1 text-2xs text-[var(--color-danger-text)]">
            {failure}
          </p>
        )}

        {connected && (
          <div className="flex flex-wrap items-center gap-2 py-2">
            {confirming ? (
              <>
                <span className="text-2xs">{t('settings.disconnectConfirm')}</span>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={conn.busy}
                  onClick={() => {
                    setConfirming(false);
                    void conn.disconnect();
                  }}
                >
                  {t('settings.disconnectYes')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                  {t('settings.cancel')}
                </Button>
              </>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
                {t('settings.disconnect')}
              </Button>
            )}
          </div>
        )}
      </SettingsSection>

      {!connected && (
        <SettingsSection title={t('settings.pair')}>
          <div className="space-y-3 py-2">
            <Input
              label={t('settings.address')}
              hint={t('settings.addressHint')}
              type="url"
              inputMode="url"
              autoComplete="url"
              value={address}
              onChange={(e) => setBase(e.target.value)}
            />

            {conn.code === null ? (
              <>
                <Input
                  label={t('settings.deviceName')}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={conn.busy || address.trim() === ''}
                    onClick={() => {
                      void conn.pair(address, name);
                    }}
                  >
                    {t('settings.pair')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={address.trim() === ''}
                    onClick={() => {
                      void openInBrowser(address, setOpenFailed);
                    }}
                  >
                    {t('settings.openInBrowser')}
                  </Button>
                  <span className="text-2xs text-[var(--color-fg-muted)]">
                    {t('settings.pairHint')}
                  </span>
                </div>
                {openFailed && (
                  <p role="alert" className="text-2xs text-[var(--color-danger-text)]">
                    {t('settings.openFailed', { base: address })}
                  </p>
                )}
              </>
            ) : (
              <div className="space-y-2 rounded-[var(--radius-control)] border border-[var(--color-border-subtle)] p-3">
                <p className="text-sm font-medium">{t('settings.codeTitle')}</p>
                <p className="text-2xs text-[var(--color-fg-muted)]">{t('settings.codeBody')}</p>
                <p
                  className="tnum font-mono text-3xl tracking-[0.3em]"
                  aria-label={conn.code.split('').join(' ')}
                >
                  {conn.code}
                </p>
                {conn.codeOutcome !== null && (
                  <p role="status" className="text-2xs">
                    {t(OUTCOME_KEY[conn.codeOutcome])}
                  </p>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    conn.cancelPair();
                  }}
                >
                  {t('settings.cancel')}
                </Button>
              </div>
            )}
          </div>
        </SettingsSection>
      )}
    </div>
  );
}
