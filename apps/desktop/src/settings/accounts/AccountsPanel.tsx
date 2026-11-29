/**
 * The Accounts tab: every account and service Vitals can be connected to, in
 * one list.
 *
 * Replaces the old Health tab, which described one integration (the Vatra
 * health service, then branded Vatra) as if it were the only one. What the tab
 * now answers is the question a person actually has — "what is this app
 * connected to, and what is it allowed to do" — for every connection Vitals
 * has, and it is the place the next integration is added.
 *
 * # Nothing is typed here
 *
 * No account and no password is ever entered in this window. Both connections
 * authenticate by opening the browser, where the account's own page decides
 * who gets what: Codwen's device flow shows its consent screen, and Vatra's
 * pairing is approved in Vatra. The credentials never pass through Vitals,
 * which is why there is no password field left anywhere in this file.
 *
 * # The two connections are the existing, tested pieces
 *
 * `CloudAccount` and `HealthPanel` already implement their own protocols and
 * own their state. This panel arranges them and explains the relationship
 * rather than reimplementing either — a second implementation of the device
 * flow is how two of them drift.
 */

import { useTranslation } from 'react-i18next';

import { SHELL_NS } from '../../shell/strings';
import { CloudAccount } from '../../features/agents/CloudAccount';
import type { HealthApi } from '../../features/health/api';
import { HealthPanel } from '../health/HealthPanel';
import { SettingsSection } from '../SettingsRow';

export interface AccountsPanelProps {
  /** Where "remote access" lives, for the pointer at the bottom. */
  readonly onOpenRemote?: () => void;
  /**
   * Injectable so the tab renders without a Tauri host. Passed straight to the
   * Vatra panel, which owns the state the Accounts tab shows for that
   * connection.
   */
  readonly healthApi?: HealthApi;
}

export function AccountsPanel({ onOpenRemote, healthApi }: AccountsPanelProps = {}) {
  const { t } = useTranslation(SHELL_NS);

  return (
    <div>
      <SettingsSection title={t('settings.accounts.title')}>
        <p className="py-2 text-2xs text-[var(--color-fg-muted)]">{t('settings.accounts.intro')}</p>
      </SettingsSection>

      <SettingsSection title={t('settings.accounts.codwen')}>
        <p className="py-2 text-2xs text-[var(--color-fg-muted)]">
          {t('settings.accounts.codwenBlurb')}
        </p>
        <CloudAccount />
      </SettingsSection>

      <SettingsSection title={t('settings.accounts.vatra')}>
        <p className="py-2 text-2xs text-[var(--color-fg-muted)]">
          {t('settings.accounts.vatraBlurb')}
        </p>
        {/* Renders its own sections; kept whole so its pairing state, polling
            and error taxonomy stay in the one place that already tests them. */}
        <HealthPanel {...(healthApi !== undefined && { api: healthApi })} />
      </SettingsSection>

      <SettingsSection title={t('settings.accounts.remote')}>
        <p className="py-2 text-2xs text-[var(--color-fg-muted)]">
          {t('settings.accounts.remoteBody')}
        </p>
        {onOpenRemote !== undefined && (
          <button
            type="button"
            onClick={onOpenRemote}
            className="py-1 text-2xs text-[var(--color-accent-text)] underline underline-offset-2"
          >
            {t('settings.accounts.remoteOpen')}
          </button>
        )}
      </SettingsSection>
    </div>
  );
}
