/**
 * Terminals: whose console window is this?
 *
 * Two lists, because the question has two halves. The first is every process
 * agentq recorded for work it is running — a queue ticket it holds, a release
 * run, a background job — with the program name read from the live process
 * table by pid. The second is the console programs the table shows that
 * agentq recorded no work for, which is where a window that appeared on its
 * own turns up: a scheduled task, a stray script, a terminal opened by hand.
 *
 * # What a row does and does not claim
 *
 * A row is a claim about the process agentq recorded, not about a window. The
 * frame carries no window information — not its class, not whether it is
 * visible — so nothing here says a terminal is on screen, and a program name
 * the live table no longer lists renders as a dash rather than being filled in
 * from the work's label. A row that is absent means the table does not list
 * that program, which is a different fact from "agentq is not running".
 */

import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import { Terminal } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { AgentqWorkUsage, AgentUsageSnapshot, Process } from '@vitals/protocol';
import { InfoPopover, cn, formatBytes, formatPercent } from '@vitals/ui';

import {
  formatDuration,
  processForPid,
  repoName,
  since,
  strayTerminals,
  usageWork,
  workDetail,
} from './model';
import { workKindTone } from './ResourcesPanel';
import { AGENTS_NS } from './strings';

export function TerminalsPanel({
  usage,
  now,
  processes,
}: {
  readonly usage: AgentUsageSnapshot | null;
  readonly now: number;
  readonly processes: ReadonlyMap<string, Process>;
}) {
  const { t } = useTranslation(AGENTS_NS);
  const work = usageWork(usage);
  const strays = strayTerminals(usage, processes.values());

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="agentq-terminals-heading" className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <h3 id="agentq-terminals-heading" className="text-sm font-semibold">
            {t('terminals.mine.title')}
          </h3>
          {work.length > 0 && (
            <span className="text-2xs text-[var(--color-fg-muted)]">
              {t('terminals.mine.count', { count: work.length })}
            </span>
          )}
          {/* The (i) sits beside the heading, not inside it: the heading names
              the section through `aria-labelledby`, so a button nested in it
              would rename the section after the button's label. */}
          <InfoPopover label={t('terminals.mine.footnoteLabel')} align="start">
            {t('terminals.mine.footnote')}
          </InfoPopover>
        </div>
        {work.length === 0 ? (
          <p className="text-2xs text-[var(--color-fg-muted)]">{t('terminals.mine.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            <AnimatePresence initial={false}>
              {work.map((item) => (
                <OwnedRow
                  key={item.pid}
                  work={item}
                  now={now}
                  process={processForPid(processes, item.pid)}
                />
              ))}
            </AnimatePresence>
          </ul>
        )}
      </section>

      <section aria-labelledby="other-terminals-heading" className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <h3 id="other-terminals-heading" className="text-sm font-semibold">
            {t('terminals.others.title')}
          </h3>
          {strays.length > 0 && (
            <span className="text-2xs text-[var(--color-fg-muted)]">
              {t('terminals.others.count', { count: strays.length })}
            </span>
          )}
        </div>
        {strays.length === 0 ? (
          <p className="text-2xs text-[var(--color-fg-muted)]">{t('terminals.others.empty')}</p>
        ) : (
          <>
            <p className="text-2xs text-[var(--color-fg-muted)]">{t('terminals.others.hint')}</p>
            <ul className="flex flex-col gap-1.5">
              <AnimatePresence initial={false}>
                {strays.map((process) => (
                  <StrayRow key={process.key.pid} process={process} />
                ))}
              </AnimatePresence>
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

/**
 * One piece of work agentq recorded, and the program the live table has for it.
 *
 * The row is keyed by the pid, not the label: two slots can hold the same
 * resource name, and a repeated label is exactly what React needs told apart
 * from its sibling.
 */
function OwnedRow({
  work,
  now,
  process,
}: {
  readonly work: AgentqWorkUsage;
  readonly now: number;
  readonly process: Process | null;
}) {
  const { t } = useTranslation(AGENTS_NS);
  const u = work.usage;
  const detail = workDetail(work);
  const repo = repoName(work.repo);
  return (
    <m.li
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.2 }}
      className="rounded-lg border border-[var(--color-border-subtle)] bg-[var(--surface-card)] px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={cn('size-1.5 shrink-0 rounded-full', workKindTone(work.kind))}
        />
        <span className="truncate text-xs font-medium">
          {process === null ? (
            <span className="text-[var(--color-fg-subtle)]">{t('terminals.mine.exeUnknown')}</span>
          ) : (
            process.name
          )}
        </span>
        <span className="shrink-0 text-2xs text-[var(--color-fg-muted)] tabular-nums">
          {t('terminals.pid', { pid: work.pid })}
        </span>
        <span className="ml-auto shrink-0 rounded-full bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-2xs font-medium text-[var(--color-fg-muted)]">
          {t(`usage.workKind.${work.kind}`)}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-[var(--color-fg-muted)]">
        <span className="truncate">{work.resource}</span>
        {work.startedMs !== null && (
          <span>{t('usage.work.running', { ago: since(work.startedMs, now) })}</span>
        )}
        <span className="tabular-nums">{formatPercent(u.cpu)}</span>
        <span className="tabular-nums">{formatBytes(u.memoryWorkingSet)}</span>
        {repo !== null && <span className="truncate">{repo}</span>}
      </div>
      {detail !== null && (
        <p className="truncate text-2xs text-[var(--color-fg-subtle)]">{detail}</p>
      )}
    </m.li>
  );
}

/** A console program the live table shows that agentq recorded no work for. */
function StrayRow({ process }: { readonly process: Process }) {
  const { t } = useTranslation(AGENTS_NS);
  return (
    <m.li
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.2 }}
      className="rounded-lg border border-[var(--color-border-subtle)] bg-[var(--surface-card)] px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <Terminal aria-hidden className="size-3.5 shrink-0 text-[var(--color-fg-subtle)]" />
        <span className="truncate text-xs font-medium">{process.name}</span>
        <span className="shrink-0 text-2xs text-[var(--color-fg-muted)] tabular-nums">
          {t('terminals.pid', { pid: process.key.pid })}
        </span>
        {process.parent !== null && (
          <span className="shrink-0 text-2xs text-[var(--color-fg-subtle)] tabular-nums">
            {t('terminals.parent', { pid: process.parent })}
          </span>
        )}
        <span className="ml-auto shrink-0 text-2xs text-[var(--color-fg-muted)] tabular-nums">
          {formatPercent(process.cpu)}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-[var(--color-fg-muted)]">
        <span className="tabular-nums">{formatBytes(process.memoryWorkingSet)}</span>
        <span>{t('terminals.uptime', { ago: formatDuration(process.uptimeSecs * 1_000) })}</span>
      </div>
    </m.li>
  );
}
