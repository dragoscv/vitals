/**
 * The stop-the-fleet control for the AI page header.
 *
 * The primary button stops everything; the chevron beside it opens the wider
 * cases (cloud jobs, and a picker over environments and repositories). While
 * a stop is draining it reports progress in a toast that counts how many
 * agents have stopped and how many build lanes that freed.
 *
 * The armed latch is a separate state: once the fleet is told to stop, new
 * chats are held until someone clears it, so an armed latch shows here with
 * its own Clear action rather than hiding behind a menu.
 */

import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  ChevronDown,
  Cloud,
  Laptop,
  Power,
  RotateCcw,
  Settings,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  Badge,
  Button,
  Checkbox,
  DialogContent,
  DialogRoot,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  formatBytes,
} from '@vitals/ui';

import { useNavVisibility } from '../../shell/navigation';
import {
  drainEtaSeconds,
  formatCostUsd,
  groupByEnvironment,
  groupByRepo,
  planStop,
  stoppedCount,
  type FleetChat,
  type FleetStopKind,
  type FleetStopState,
  type MachineOutcome,
  type StopTarget,
} from './fleetModel';
import { formatDuration } from './model';
import { AGENTS_NS } from './strings';
import { NO_HOST, useFleet, type FleetSource } from './useFleet';

const TOAST_ID = 'fleet-stop';

/** Which label names a recorded scope. The keys are static so they are translatable. */
const SCOPE_LABEL_KEY: Readonly<Record<string, string>> = {
  all: 'fleet.history.scopeAll',
  repo: 'fleet.history.scopeRepo',
  chat: 'fleet.history.scopeChat',
};

/**
 * Which label a recorded row carries. The scope names what was asked for -
 * except while the broadcast is still out, or when it never went at all: those
 * two say what is true of the row itself, and no reach is claimed for either
 * because there is none to claim.
 */
function historyBadgeKey(
  kind: FleetStopKind,
  scope: string,
  state: FleetStopState | undefined,
): string {
  if (kind === 'resume') return 'fleet.history.resume';
  if (state === 'sending') return 'fleet.history.sending';
  if (state === 'failed') return 'fleet.history.failed';
  return SCOPE_LABEL_KEY[scope] ?? 'fleet.history.scopeChat';
}

/** A failed delivery is a warning; everything else is a plain record. */
function historyTone(
  kind: FleetStopKind,
  state: FleetStopState | undefined,
): 'ok' | 'danger' | 'neutral' {
  if (kind === 'resume') return 'ok';
  return state === 'failed' ? 'danger' : 'neutral';
}

/** How long ago a recorded stop happened, in milliseconds, for the shared duration formatter. */
function stoppedAgo(at: string, now: number): number {
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? Math.max(0, now - ms) : 0;
}
const DRAIN_TIMEOUT_MS = 180_000;

/** What a stop captured at press time, so progress is measured against it. */
interface PendingStop {
  readonly ids: readonly string[];
  /** Null when this machine could not say how many were working. */
  readonly total: number | null;
  readonly lanesBefore: number;
  readonly startedAt: number;
}

export interface FleetStopButtonProps {
  readonly source?: FleetSource;
}

export function FleetStopButton({ source }: FleetStopButtonProps): React.JSX.Element {
  const { t } = useTranslation(AGENTS_NS);
  const fleet = useFleet(source);
  const signedIn = useNavVisibility((state) => state.codwen) === true;
  // The in-flight stop lives in a ref: it drives a toast and nothing renders
  // from it, so it needs no render, and an effect must not set state directly.
  const pendingRef = useRef<PendingStop | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const armed = fleet.status?.armed === true;
  const workingIds = fleet.chats.filter((c) => c.working).map((c) => c.id);
  const allScope: readonly StopTarget[] = [{ scope: 'all', target: null }];

  useEffect(() => {
    const pending = pendingRef.current;
    if (pending === null) return;
    const { total } = pending;
    // With no measured total there is nothing to drain against: report how many
    // chats stopped and how many lanes came back, and never print a total this
    // machine could not measure.
    const done = Math.min(stoppedCount(pending.ids, fleet.chats), total ?? pending.ids.length);
    const lanesFreed = Math.max(
      0,
      pending.lanesBefore - (fleet.status?.lanesHeld ?? pending.lanesBefore),
    );
    const remaining = Math.max(0, (total ?? done) - done);
    const elapsed = now - pending.startedAt;
    if ((total !== null && done >= total) || elapsed > DRAIN_TIMEOUT_MS) {
      pendingRef.current = null;
      toast.success(
        total === null
          ? t('fleet.toast.doneUnknown', { done, lanes: lanesFreed })
          : t('fleet.toast.done', { done, total, lanes: lanesFreed }),
        { id: TOAST_ID },
      );
      return;
    }
    toast.loading(
      total === null
        ? t('fleet.toast.progressUnknown', {
            done,
            lanes: lanesFreed,
            eta: formatDuration(drainEtaSeconds(remaining) * 1000),
          })
        : t('fleet.toast.progress', {
            done,
            total,
            lanes: lanesFreed,
            eta: formatDuration(drainEtaSeconds(remaining) * 1000),
          }),
      { id: TOAST_ID },
    );
  }, [now, fleet.chats, fleet.status, t]);

  function beginStop(
    ids: readonly string[],
    total: number | null,
    targets: readonly StopTarget[],
    reason: string,
    includeCloud = false,
    includeRemote = false,
  ): void {
    setDialogOpen(false);
    pendingRef.current = {
      ids,
      total,
      lanesBefore: fleet.status?.lanesHeld ?? 0,
      startedAt: now,
    };
    toast.loading(
      total === null
        ? t('fleet.toast.progressUnknown', { done: 0, lanes: 0, eta: formatDuration(0) })
        : t('fleet.toast.progress', { done: 0, total, lanes: 0, eta: formatDuration(0) }),
      { id: TOAST_ID },
    );
    void runStops(targets, reason, includeCloud, includeRemote);
  }

  async function runStops(
    targets: readonly StopTarget[],
    reason: string,
    includeCloud: boolean,
    includeRemote: boolean,
  ): Promise<boolean> {
    let ok = true;
    const machines: MachineOutcome[] = [];
    for (const target of targets) {
      const result = await fleet.stop({
        scope: target.scope,
        target: target.target,
        reason,
        includeCloud,
        includeRemote,
      });
      if (result === null) ok = false;
      // The cloud count is a fact only the answer carries: the toast says how
      // many workspaces stopped billing, which is the part a reboot would keep.
      else if (result.cloudStopped > 0) {
        // The cost is what the reboot would have kept paying for. It is a bound
        // rather than a figure when the workspace's machine type is not reported
        // (see `formatCostUsd`), which is why the wording says "at list prices"
        // and never quotes an invoice.
        const cost = formatCostUsd(result.cloudCost);
        toast.success(
          cost === ''
            ? t('fleet.toast.cloud', { n: result.cloudStopped })
            : t('fleet.toast.cloudCost', { n: result.cloudStopped, cost }),
          { id: TOAST_ID + '-cloud' },
        );
      }
      // The other machines are separate commands with their own answers: the
      // ones that could not be reached are named, because a stop that reached
      // nothing on a second machine must not read like one that reached it.
      if (result !== null && result.machines.length > 0) {
        machines.push(...result.machines);
      }
    }
    if (machines.length > 0) {
      const reached = machines.filter((m) => m.ok).length;
      const missing = machines.filter((m) => !m.ok);
      const done =
        missing.length === 0
          ? t('fleet.toast.machines', { reached, total: machines.length })
          : t('fleet.toast.machinesFailed', {
              reached,
              total: machines.length,
              names: missing.map((m) => m.label).join(', '),
            });
      toast[missing.length === 0 ? 'success' : 'warning'](done, { id: TOAST_ID + '-machines' });
    }
    if (!ok) {
      pendingRef.current = null;
      toast.error(t('fleet.toast.failed'), { id: TOAST_ID });
    }
    return ok;
  }

  /** Clear the latch: the fleet may start work again. Recorded like a stop, so the history shows
   * both halves of the pause rather than only the half that stopped it. */
  function resume(): void {
    void fleet.clear(t('fleet.reasonResume')).then((ok) => {
      if (ok) toast.success(t('fleet.toast.resumed'), { id: TOAST_ID });
      else toast.error(t('fleet.toast.failed'), { id: TOAST_ID });
    });
  }

  function toggle(id: string, on: boolean): void {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function stopSelected(): void {
    const plan = planStop(fleet.chats, selected);
    const ids = fleet.chats.filter((c) => selected.has(c.id) && c.working).map((c) => c.id);
    setSelected(new Set());
    beginStop(ids, ids.length, plan, t('fleet.reason'));
  }

  return (
    <>
      <div className="flex items-stretch">
        {armed ? (
          <Button
            variant="ghost"
            size="sm"
            loading={fleet.busy}
            loadingLabel={t('fleet.resuming')}
            onClick={resume}
          >
            <RotateCcw aria-hidden className="size-4" />
            {t('fleet.resume')}
          </Button>
        ) : (
          <Button
            variant="danger"
            size="sm"
            loading={fleet.busy}
            loadingLabel={t('fleet.stopping')}
            onClick={() =>
              beginStop(workingIds, fleet.status?.activeChats ?? null, allScope, t('fleet.reason'))
            }
          >
            <Power aria-hidden className="size-4" />
            {t('fleet.stop')}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" aria-label={t('fleet.more')} disabled={fleet.busy}>
              <ChevronDown aria-hidden className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-60">
            <DropdownMenuLabel>{t('fleet.menuLabel')}</DropdownMenuLabel>
            <Tooltip
              content={signedIn ? t('fleet.cloudJobsHint') : t('fleet.cloudJobsNeedsAccount')}
            >
              <span>
                <DropdownMenuItem
                  disabled={!signedIn}
                  onSelect={() =>
                    beginStop(
                      workingIds,
                      fleet.status?.activeChats ?? null,
                      allScope,
                      t('fleet.reasonCloud'),
                      true,
                    )
                  }
                >
                  <Cloud aria-hidden className="size-4" />
                  <span className="flex flex-col">
                    <span>{t('fleet.cloudJobs')}</span>
                    {!signedIn && (
                      <span className="text-2xs text-[var(--color-fg-muted)]">
                        {t('fleet.cloudJobsNeedsAccount')}
                      </span>
                    )}
                  </span>
                </DropdownMenuItem>
              </span>
            </Tooltip>
            <DropdownMenuSeparator />
            <Tooltip content={t('fleet.remoteHint')}>
              <span>
                <DropdownMenuItem
                  disabled={fleet.busy}
                  onSelect={() =>
                    beginStop(
                      workingIds,
                      fleet.status?.activeChats ?? null,
                      allScope,
                      t('fleet.reasonRemote'),
                      false,
                      true,
                    )
                  }
                >
                  <Laptop aria-hidden className="size-4" />
                  {t('fleet.remoteMachines')}
                </DropdownMenuItem>
              </span>
            </Tooltip>
            <DropdownMenuItem onSelect={() => setDialogOpen(true)}>
              <Settings aria-hidden className="size-4" />
              {t('fleet.moreOptions')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {!armed && (fleet.status?.lanesHeld ?? 0) > 0 && (
        <span className="text-2xs text-[var(--color-fg-muted)]">
          {t('fleet.inFlight', { lanes: fleet.status?.lanesHeld ?? 0 })}
        </span>
      )}

      {armed && (
        <div className="flex items-center gap-2">
          <Badge tone="danger" icon={<ShieldAlert />}>
            {t('fleet.armed')}
          </Badge>
          <span
            className="text-2xs text-[var(--color-fg-muted)]"
            title={fleet.status?.reason ?? ''}
          >
            {t('fleet.armedSince', { ago: armedAgo(fleet.status?.armedAt ?? null, now) })}
          </span>
          <Button variant="ghost" size="sm" disabled={fleet.busy} onClick={resume}>
            <RotateCcw aria-hidden className="size-4" />
            {t('fleet.clear')}
          </Button>
        </div>
      )}

      {fleet.error !== null && fleet.error !== NO_HOST && (
        <span role="alert" className="text-2xs text-[var(--color-danger-text)]">
          {fleet.error}
        </span>
      )}

      <DialogRoot open={dialogOpen} onOpenChange={setDialogOpen}>
        {dialogOpen && (
          <DialogContent
            size="xl"
            title={t('fleet.dialog.title')}
            description={t('fleet.dialog.body')}
            closeLabel={t('action.cancel')}
            footer={
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs text-[var(--color-fg-muted)]">
                  {t('fleet.dialog.selected', { n: selected.size })}
                </span>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => setDialogOpen(false)}>
                    {t('action.cancel')}
                  </Button>
                  <Button
                    variant="danger"
                    disabled={selected.size === 0 || fleet.busy}
                    onClick={stopSelected}
                  >
                    <Power aria-hidden className="size-4" />
                    {t('fleet.dialog.stopSelected')}
                  </Button>
                </div>
              </div>
            }
          >
            {fleet.chats.length === 0 ? (
              <p className="text-2xs text-[var(--color-fg-muted)]">{t('fleet.dialog.empty')}</p>
            ) : (
              <div className="flex flex-col gap-4">
                <section
                  className="flex flex-col gap-2"
                  aria-label={t('fleet.dialog.environments')}
                >
                  <h4 className="text-xs font-semibold text-[var(--color-fg-muted)]">
                    {t('fleet.dialog.environments')}
                  </h4>
                  {groupByEnvironment(fleet.chats).map((group) => (
                    <div key={group.environment} className="flex flex-col gap-1">
                      <p className="text-2xs font-medium">{group.environment}</p>
                      <ul className="flex flex-col gap-1">
                        {group.chats.map((chat) => (
                          <ChatRow
                            key={chat.id}
                            chat={chat}
                            checked={selected.has(chat.id)}
                            onToggle={toggle}
                            onStop={(c) =>
                              beginStop(
                                [c.id],
                                1,
                                [{ scope: 'chat', target: c.id }],
                                t('fleet.reason'),
                              )
                            }
                          />
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
                <section className="flex flex-col gap-2" aria-label={t('fleet.dialog.repos')}>
                  <h4 className="text-xs font-semibold text-[var(--color-fg-muted)]">
                    {t('fleet.dialog.repos')}
                  </h4>
                  {groupByRepo(fleet.chats).map((group) => (
                    <div key={group.repo ?? 'unknown'} className="flex flex-col gap-1">
                      <p className="text-2xs font-medium">
                        {group.repo ?? t('fleet.dialog.unknownRepo')}
                      </p>
                      <ul className="flex flex-col gap-1">
                        {group.chats.map((chat) => (
                          <ChatRow
                            key={chat.id}
                            chat={chat}
                            checked={selected.has(chat.id)}
                            onToggle={toggle}
                            onStop={(c) =>
                              beginStop(
                                [c.id],
                                1,
                                [{ scope: 'chat', target: c.id }],
                                t('fleet.reason'),
                              )
                            }
                          />
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
              </div>
            )}
            <section className="mt-5 flex flex-col gap-2" aria-label={t('fleet.history.title')}>
              <h4 className="text-xs font-semibold text-[var(--color-fg-muted)]">
                {t('fleet.history.title')}
              </h4>
              {fleet.history.length === 0 ? (
                <p className="text-2xs text-[var(--color-fg-muted)]">{t('fleet.history.empty')}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {fleet.history.map((record, index) => (
                    <li
                      key={`${record.at}-${record.kind}-${record.scope}-${record.target ?? ''}-${String(index)}`}
                      className="flex items-center justify-between gap-2 text-2xs"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Badge tone={historyTone(record.kind, record.state)}>
                          {t(historyBadgeKey(record.kind, record.scope, record.state))}
                        </Badge>
                        <span className="truncate">
                          {record.target ?? t('fleet.dialog.unknownRepo')}
                        </span>
                      </span>
                      <span className="shrink-0 text-[var(--color-fg-muted)]">
                        {record.kind === 'stop' &&
                          record.state !== 'sending' &&
                          record.state !== 'failed' &&
                          (record.activeBefore === null || record.reached === null
                            ? t('fleet.history.countUnknown', { reached: record.reached ?? 0 })
                            : t('fleet.history.count', {
                                reached: record.reached,
                                total: record.activeBefore,
                              }))}
                        {record.kind === 'stop' &&
                          record.state !== 'sending' &&
                          record.state !== 'failed' &&
                          ' · '}
                        {t('fleet.history.ago', {
                          ago: formatDuration(stoppedAgo(record.at, now)),
                        })}
                        {record.cloudCost != null &&
                          ` · ${t('fleet.history.saved', { cost: formatCostUsd(record.cloudCost) })}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </DialogContent>
        )}
      </DialogRoot>
    </>
  );
}

function armedAgo(iso: string | null, now: number): string {
  if (iso === null) return '—';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? formatDuration(Math.max(0, now - ms)) : '—';
}

function ChatRow({
  chat,
  checked,
  onToggle,
  onStop,
}: {
  readonly chat: FleetChat;
  readonly checked: boolean;
  readonly onToggle: (id: string, on: boolean) => void;
  readonly onStop: (chat: FleetChat) => void;
}) {
  const { t } = useTranslation(AGENTS_NS);
  const label = `${chat.client} · ${chat.repo ?? t('fleet.dialog.unknownRepo')}`;
  return (
    <li className="flex items-center gap-2 rounded-lg bg-[var(--color-bg-subtle)] px-2 py-1 text-2xs">
      <Checkbox
        checked={checked}
        ariaLabel={label}
        onCheckedChange={(value) => onToggle(chat.id, value === true)}
      />
      <span className="min-w-0 flex-1 truncate" title={chat.id}>
        {label}
      </span>
      {chat.working ? (
        <Badge tone="ok">{t('fleet.dialog.working')}</Badge>
      ) : (
        <span className="shrink-0 text-[var(--color-fg-subtle)]">
          {t('fleet.dialog.idle', { ago: formatDuration(chat.idleSeconds * 1000) })}
        </span>
      )}
      <span className="shrink-0 text-[var(--color-fg-subtle)]">
        {t('fleet.dialog.grew', { bytes: formatBytes(chat.grewBytes) })}
      </span>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`${t('fleet.dialog.stopChat')}: ${label}`}
        onClick={() => onStop(chat)}
      >
        <Square aria-hidden className="size-3.5" />
      </Button>
    </li>
  );
}
