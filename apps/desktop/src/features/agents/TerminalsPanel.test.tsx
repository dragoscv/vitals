/**
 * The terminals panel's two lists, and the honesty rules between them: a row
 * names the program the live table has for a pid agentq recorded — never the
 * work's label standing in for it — and the "other terminals" list holds only
 * console programs agentq recorded no work for.
 */

import { render, screen } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { i18n, initI18n } from '@vitals/i18n';
import type { Process } from '@vitals/protocol';

import { NOW, makeProcess, makeUsageSnapshot, makeWork } from './fixtures.test-utils';
import { TerminalsPanel } from './TerminalsPanel';
import { registerAgentsStrings } from './strings';

beforeAll(async () => {
  await initI18n();
  registerAgentsStrings();
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});

/** The live table as the hub hands it over: keyed `pid:startTime`. */
function table(...processes: readonly Process[]): ReadonlyMap<string, Process> {
  return new Map(processes.map((p) => [`${p.key.pid}:${p.key.startTime}`, p]));
}

function renderPanel(
  usage: Parameters<typeof TerminalsPanel>[0]['usage'],
  processes: ReadonlyMap<string, Process>,
): HTMLElement {
  return render(<TerminalsPanel usage={usage} now={NOW} processes={processes} />).container;
}

describe('TerminalsPanel', () => {
  it('names the program the live table has for the pid agentq recorded', () => {
    const usage = makeUsageSnapshot({ work: [makeWork({ pid: 4242, label: 'build:vitals' })] });
    const container = renderPanel(
      usage,
      table(makeProcess({ key: { pid: 4242, startTime: NOW - 60_000 }, name: 'pwsh.exe' })),
    );
    expect(container.textContent ?? '').toContain('pwsh.exe');
    expect(screen.getByText('PID 4242')).toBeTruthy();
  });

  it('says the process is off the table rather than passing the work label off as a program', () => {
    // The recorded process exited between agentq's read and this frame. The
    // row must not quietly show `build:vitals` in the program column, which
    // would read as if an executable by that name were running.
    const usage = makeUsageSnapshot({ work: [makeWork({ pid: 9999, label: 'build:vitals' })] });
    const container = renderPanel(usage, table());
    expect(container.textContent ?? '').toContain('not in the live process table');
    // The resource column still names the work; the program column must not
    // borrow that name and present it as an executable.
    const programCells = [...container.querySelectorAll('.font-medium')].map(
      (el) => el.textContent ?? '',
    );
    expect(programCells.some((cell) => cell.includes('build:vitals'))).toBe(false);
  });

  it('lists a console program agentq recorded no work for, and nothing else', () => {
    const container = renderPanel(
      makeUsageSnapshot({ work: [] }),
      table(
        makeProcess({ key: { pid: 5001, startTime: 1 }, name: 'cmd.exe', uptimeSecs: 300 }),
        // Not a terminal: a process the table lists but the panel must not
        // report as a window anyone can see.
        makeProcess({ key: { pid: 5002, startTime: 2 }, name: 'node.exe' }),
      ),
    );
    const text = container.textContent ?? '';
    expect(text).toContain('PID 5001');
    expect(text).not.toContain('PID 5002');
  });

  it('does not count a process agentq owns as an unowned terminal too', () => {
    const usage = makeUsageSnapshot({ work: [makeWork({ pid: 4242 })] });
    const container = renderPanel(
      usage,
      table(makeProcess({ key: { pid: 4242, startTime: NOW - 60_000 }, name: 'pwsh.exe' })),
    );
    const occurrences = (container.textContent ?? '').split('PID 4242').length - 1;
    expect(occurrences).toBe(1);
  });

  it('offers an empty state for each list rather than a zero', () => {
    const container = renderPanel(makeUsageSnapshot({ work: [] }), table());
    const text = container.textContent ?? '';
    expect(text).toContain('agentq is running nothing on this machine right now.');
    expect(text).toContain('No terminal is running outside agentq’s work.');
  });
});
