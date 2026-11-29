import {
  Activity,
  Bell,
  Info,
  PackageCheck,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Timer,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  DialogContent,
  DialogRoot,
  ScrollArea,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
} from '@vitals/ui';

import { OPEN_SETTINGS_EVENT, takeSettingsTab } from '../shell/navigation';
import { SHELL_NS } from '../shell/strings';
import { AccountsPanel } from './accounts/AccountsPanel';
import { PrerequisitesPanel } from './apps/PrerequisitesPanel';
import {
  AboutPanel,
  AppearancePanel,
  GeneralPanel,
  NotificationsPanel,
  PrivacyPanel,
  SamplingPanel,
} from './panels';
import { RemoteAccessPanel } from './lan/RemoteAccessPanel';
import { MqttPanel } from './mqtt/MqttPanel';
import { WatchdogPanel } from './WatchdogPanel';
import { SETTINGS_TABS, type SettingsTabId } from './search';
import { SettingsSearch } from './SettingsSearch';

// The tab list lives with the search index, so the strip and the search can
// never disagree about which tabs exist or what order they are in.
const tabIds = SETTINGS_TABS;

type TabId = SettingsTabId;

const tabIcons: Readonly<Record<TabId, LucideIcon>> = {
  general: SlidersHorizontal,
  appearance: Palette,
  sampling: Timer,
  notifications: Bell,
  watchdog: Activity,
  remote: Smartphone,
  accounts: UserRound,
  prerequisites: PackageCheck,
  privacy: ShieldCheck,
  about: Info,
};

export interface SettingsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly version: string;
}

export function SettingsDialog({ open, onOpenChange, version }: SettingsDialogProps) {
  const { t } = useTranslation();
  const { t: ts } = useTranslation(SHELL_NS);
  // Kept across open/close on purpose. Someone who closes the dialog to try a
  // theme change and reopens it wants the tab they were on, not General.
  const [tab, setTab] = useState<TabId>(() => requestedTab() ?? 'general');
  // The search query lives here, not in the field, so the dialog's Escape
  // handler below can see it — Radix decides whether Escape closes before the
  // field's own keydown handler runs.
  const [searchQuery, setSearchQuery] = useState('');

  // Opened again while already mounted ("Pair again" with the dialog open):
  // honour a tab request that arrives with the event.
  useEffect(() => {
    const onOpen = (): void => {
      const requested = requestedTab();
      if (requested !== null) setTab(requested);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpen);
    return () => {
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpen);
    };
  }, []);

  const labels: Readonly<Record<TabId, string>> = {
    general: ts('settings.general.title'),
    appearance: t('settings.appearance.title'),
    sampling: t('settings.sampling.title'),
    notifications: ts('settings.notifications.title'),
    watchdog: ts('settings.watchdog.title'),
    remote: ts('settings.remote.title'),
    accounts: ts('settings.accounts.title'),
    prerequisites: ts('settings.prereq.title'),
    privacy: t('settings.privacy.title'),
    about: t('settings.about.title'),
  };

  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="2xl"
        title={t('settings.title')}
        closeLabel={t('common.close')}
        // Escape clears the search before it is allowed to close the dialog.
        // Radix checks `defaultPrevented` here, so with a query present the
        // close is vetoed and the field is emptied; a second Escape, on an
        // empty field, falls through and closes the dialog as it always did.
        onEscapeKeyDown={(event) => {
          if (searchQuery !== '') {
            event.preventDefault();
            setSearchQuery('');
          }
        }}
        // The width comes from `size="2xl"` (48rem) rather than a `max-w-*`
        // utility here: `max-w-3xl` is not 48rem in this app — the ultrawide
        // container scale in styles.css redefines it to 120rem, which is what
        // stretched this dialog across a fullscreen window.
        //
        // Capped in `vh` as well as `rem`: settings must remain closeable on a
        // 720p laptop, and a dialog taller than the viewport puts its close
        // button off-screen with no way back other than Escape.
        className="h-[min(34rem,calc(100vh-4rem))]"
      >
        <div className="flex h-full min-h-0 flex-col gap-3">
          {/* Full width, above the tab list: a search is for the whole of
              settings, not for one column of it. */}
          <SettingsSearch
            labels={labels}
            query={searchQuery}
            onQueryChange={setSearchQuery}
            onSelect={(next) => {
              setTab(next);
            }}
          />
          <Tabs
            value={tab}
            onValueChange={(value) => setTab(value as TabId)}
            // Vertical: seven horizontal tabs would wrap in Romanian at the
            // narrowest supported width, and a wrapped tab strip reflows the
            // panel every time the active tab changes row.
            orientation="vertical"
            activationMode="manual"
            className="flex min-h-0 flex-1 gap-4"
          >
            <TabsList className="flex w-44 shrink-0 flex-col items-stretch gap-0.5 border-r border-b-0 border-[var(--color-border-subtle)] pr-2">
              {tabIds.map((id) => {
                const Icon = tabIcons[id];
                return (
                  <TabsTrigger
                    key={id}
                    value={id}
                    className={cn(
                      'h-8 justify-start rounded-[var(--radius-control)] border-b-0 px-2.5',
                      'data-[state=active]:bg-[var(--color-accent-subtle)] data-[state=active]:text-[var(--color-accent-text)]',
                    )}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    <span className="truncate">{labels[id]}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>

            <ScrollArea className="min-h-0 flex-1" ariaLabel={t('settings.title')}>
              <div className="pr-3">
                <TabsContent value="general">
                  <GeneralPanel />
                </TabsContent>
                <TabsContent value="appearance">
                  <AppearancePanel />
                </TabsContent>
                <TabsContent value="sampling">
                  <SamplingPanel />
                </TabsContent>
                <TabsContent value="notifications">
                  <NotificationsPanel />
                </TabsContent>
                <TabsContent value="watchdog">
                  <WatchdogPanel />
                </TabsContent>
                <TabsContent value="remote">
                  <RemoteAccessPanel />
                  {/* A second half of Remote access: the LAN server is for a
                      phone on this network, MQTT for a broker that may be
                      anywhere. Same tab, because both answer "let another
                      program see this computer". */}
                  <MqttPanel />
                </TabsContent>
                <TabsContent value="accounts">
                  {/* Where the accounts live, and where the tab that used to be
                      here went: what is connected, and what it may read. */}
                  <AccountsPanel
                    onOpenRemote={() => {
                      setTab('remote');
                    }}
                  />
                </TabsContent>
                <TabsContent value="prerequisites">
                  <PrerequisitesPanel
                    onOpenAccounts={() => {
                      setTab('accounts');
                    }}
                  />
                </TabsContent>
                <TabsContent value="privacy">
                  <PrivacyPanel />
                </TabsContent>
                <TabsContent value="about">
                  <AboutPanel version={version} />
                </TabsContent>
              </div>
            </ScrollArea>
          </Tabs>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

function requestedTab(): TabId | null {
  const tab = takeSettingsTab();
  return tab !== null && (tabIds as readonly string[]).includes(tab) ? (tab as TabId) : null;
}
