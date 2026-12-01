import { describe, expect, it } from 'vitest';

import {
  SECONDS_PER_CHAT_DRAIN,
  countWorking,
  drainEtaSeconds,
  formatCostUsd,
  groupByEnvironment,
  groupByRepo,
  planStop,
  stoppedCount,
  type FleetChat,
} from './fleetModel';

function chat(over: Partial<FleetChat> = {}): FleetChat {
  return {
    id: 'c1',
    client: 'vscode-copilot',
    repo: 'vitals',
    working: true,
    idleSeconds: 0,
    grewBytes: 0,
    ...over,
  };
}

describe('fleet model', () => {
  it('formatCostUsd prints a bound when the two ends differ and one figure when they agree', () => {
    // A range while the machine type is unknown, one number once it is known -
    // never an average, which would be a figure nobody measured.
    expect(formatCostUsd({ minUsdPerHour: 1.554, maxUsdPerHour: 5.2762 })).toBe('$1.55–$5.28');
    expect(formatCostUsd({ minUsdPerHour: 4.662, maxUsdPerHour: 4.662 })).toBe('$4.66');
    // Nothing suspended, or an answer that carried no cost: no string at all,
    // so the caller can fall back rather than print an empty one.
    expect(formatCostUsd(null)).toBe('');
  });

  it('countWorking counts only the chats that are working', () => {
    const chats = [
      chat({ id: 'a', working: true }),
      chat({ id: 'b', working: false }),
      chat({ id: 'c', working: true }),
    ];
    expect(countWorking(chats)).toBe(2);
    expect(countWorking([])).toBe(0);
  });

  it('groupByRepo puts the busiest repository first and the repository-less chats last', () => {
    const chats = [
      chat({ id: 'a', repo: 'alpha', working: false }),
      chat({ id: 'b', repo: 'beta', working: true }),
      chat({ id: 'c', repo: 'beta', working: true }),
      chat({ id: 'd', repo: null, working: true }),
    ];
    const groups = groupByRepo(chats);
    expect(groups.map((g) => g.repo)).toEqual(['beta', 'alpha', null]);
    expect(groups[0]!.chats.map((c) => c.id)).toEqual(['b', 'c']);
  });

  it('groupByEnvironment groups by client with the busiest environment first', () => {
    const chats = [
      chat({ id: 'a', client: 'claude', working: false }),
      chat({ id: 'b', client: 'codex', working: true }),
      chat({ id: 'c', client: 'codex', working: true }),
    ];
    const groups = groupByEnvironment(chats);
    expect(groups.map((g) => g.environment)).toEqual(['codex', 'claude']);
    expect(groups[0]!.chats).toHaveLength(2);
  });

  it('stoppedCount counts the chats that stopped working since they were pressed, including vanished ones', () => {
    const pressed = ['a', 'b', 'c'];
    const now = [chat({ id: 'a', working: false }), chat({ id: 'b', working: true })];
    // a stopped, b still working, c vanished — two of the three are done.
    expect(stoppedCount(pressed, now)).toBe(2);
    expect(stoppedCount([], now)).toBe(0);
  });

  it('planStop sends one all-scope stop when every chat is selected', () => {
    const chats = [chat({ id: 'a', repo: 'x' }), chat({ id: 'b', repo: 'y' })];
    expect(planStop(chats, new Set(['a', 'b']))).toEqual([{ scope: 'all', target: null }]);
  });

  it('planStop sends one repo-scope stop per repository and a chat-scope stop for chats with no repository', () => {
    const chats = [
      chat({ id: 'a', repo: 'x' }),
      chat({ id: 'b', repo: 'x' }),
      chat({ id: 'c', repo: 'y' }),
      chat({ id: 'd', repo: null }),
      chat({ id: 'e', repo: 'z' }),
    ];
    const plan = planStop(chats, new Set(['a', 'b', 'c', 'd']));
    expect(plan).toEqual([
      { scope: 'repo', target: 'x' },
      { scope: 'repo', target: 'y' },
      { scope: 'chat', target: 'd' },
    ]);
  });

  it('planStop is empty when nothing is selected', () => {
    expect(planStop([chat()], new Set())).toEqual([]);
  });

  it('the drain estimate grows with the chats still working and never goes negative', () => {
    expect(drainEtaSeconds(3)).toBe(3 * SECONDS_PER_CHAT_DRAIN);
    expect(drainEtaSeconds(-1)).toBe(0);
  });
});
