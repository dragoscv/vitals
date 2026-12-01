/**
 * The fleet-stop contract, typed here rather than imported.
 *
 * The Rust side owns these shapes and regenerates `@vitals/protocol`; this
 * module mirrors the frozen wire contract so the webview compiles without
 * depending on generated files that may not exist yet. Keep the two in step by
 * hand until the bindings carry these structs.
 *
 * The pure helpers below are separated from the hook and the button so the
 * counting, grouping and stop-planning are unit-tested without rendering.
 */

export type FleetScope = 'all' | 'repo' | 'chat';

/** One chat another agent is running. `working` is the live/idle distinction. */
export interface FleetChat {
  readonly id: string;
  readonly client: string;
  readonly repo: string | null;
  readonly working: boolean;
  readonly idleSeconds: number;
  readonly grewBytes: number;
}

/** What a suspended cloud workspace was costing per hour, at list prices. */
export interface CloudCost {
  readonly minUsdPerHour: number;
  readonly maxUsdPerHour: number;
}

/** What happened on one other machine a stop was sent to. */
export interface MachineOutcome {
  readonly label: string;
  readonly host: string;
  readonly ok: boolean;
  /** Why it failed, in ssh's own words, when it did. */
  readonly why: string | null;
}

/** The answer to `fleet_stop`: whether the fleet latch is now armed. */
export interface FleetStopResult {
  readonly armed: boolean;
  readonly messageId: string | null;
  readonly reached: number;
  readonly scope: string;
  /** Cloud build workspaces suspended because they were still billing. Zero when not asked for. */
  readonly cloudStopped: number;
  /** What those suspended workspaces were costing, or null when none was suspended. */
  readonly cloudCost: CloudCost | null;
  /** One entry per other machine, empty when the caller did not ask for them. */
  readonly machines: readonly MachineOutcome[];
}

/** The answer to `fleet_stop_status`: the armed latch and what it is holding. */
export interface FleetStopStatus {
  readonly armed: boolean;
  readonly armedAt: string | null;
  readonly reason: string | null;
  readonly lanesHeld: number;
  /** Null until the growth window can tell: unknown, never a confident zero. */
  readonly activeChats: number | null;
}

/** One recorded press of the stop, newest first from `fleet_history`. */
/** Which half of a pause a row is: the stop that armed the latch, or the resume that cleared it. */
export type FleetStopKind = 'stop' | 'resume';

/**
 * How far a stop got. The row is written when the press happens and completed
 * when agentq answers, so a row read during the broadcast says `sending`
 * instead of leaving the press invisible for the seconds the fleet took.
 */
export type FleetStopState = 'sending' | 'sent' | 'failed';

export interface FleetStopRecord {
  readonly at: string;
  readonly kind: FleetStopKind;
  readonly scope: string;
  readonly target: string | null;
  readonly reason: string;
  /** Null while the state is `sending`: the reach does not exist yet, which is not a zero. */
  readonly reached: number | null;
  /** Null when the window could not tell at that moment. */
  readonly activeBefore: number | null;
  /** Absent in a row an older build wrote, which was written after its broadcast and is finished. */
  readonly state?: FleetStopState;
  /**
   * What the cloud workspaces this stop suspended were costing per hour, or
   * absent when it suspended none. A range while the machine type is unknown,
   * which is why the row says "at list prices".
   */
  readonly cloudCost?: CloudCost | null;
}

/**
 * A cost the app bounds rather than measures, as a string a message can carry.
 *
 * One number when the two ends agree (every suspended workspace's machine type
 * was known) and a range otherwise, because `agentq cloud -Status -Json` does
 * not report the type: the app says what it can support, it does not average a
 * guess. Empty for null, so a caller can test the result rather than the input.
 */
export function formatCostUsd(cost: CloudCost | null): string {
  if (cost === null) return '';
  const min = cost.minUsdPerHour.toFixed(2);
  const max = cost.maxUsdPerHour.toFixed(2);
  return min === max ? `$${min}` : `$${min}–$${max}`;
}

/** What the webview asks `fleet_stop` to do. `target` is the repo or chat id. */
export interface FleetStopRequest {
  readonly scope: FleetScope;
  readonly target?: string | null;
  readonly reason?: string;
  /** Also suspend the cloud build workspaces that are still billing (default false). */
  readonly includeCloud?: boolean;
  /** Also send the stop to the other machines the owner has configured (default false). */
  readonly includeRemote?: boolean;
}

/** A scope and target once chosen, before it becomes a request. */
export interface StopTarget {
  readonly scope: FleetScope;
  readonly target: string | null;
}

/** Chats sharing one repository, the repository-less ones collected under null. */
export interface RepoGroup {
  readonly repo: string | null;
  readonly chats: readonly FleetChat[];
}

/** Chats sharing one client, which is the "environment" the UI groups by. */
export interface EnvironmentGroup {
  readonly environment: string;
  readonly chats: readonly FleetChat[];
}

const UNKNOWN_REPO = '\u0000unknown';

/** How many chats are working right now. */
export function countWorking(chats: readonly FleetChat[]): number {
  return chats.filter((c) => c.working).length;
}

function workingCount(chats: readonly FleetChat[]): number {
  return chats.filter((c) => c.working).length;
}

/** Busiest group first, then the larger one, so the list rarely reorders. */
function compareGroups(a: readonly FleetChat[], b: readonly FleetChat[]): number {
  return workingCount(b) - workingCount(a) || b.length - a.length;
}

/** Chats grouped by repository, busiest first, the repository-less ones last. */
export function groupByRepo(chats: readonly FleetChat[]): readonly RepoGroup[] {
  const buckets = new Map<string, FleetChat[]>();
  for (const chat of chats) {
    const key = chat.repo ?? UNKNOWN_REPO;
    const list = buckets.get(key);
    if (list === undefined) buckets.set(key, [chat]);
    else list.push(chat);
  }
  return [...buckets.entries()]
    .map(([key, list]) => ({ repo: key === UNKNOWN_REPO ? null : key, chats: list }))
    .sort((a, b) => {
      const unknown = (a.repo === null ? 1 : 0) - (b.repo === null ? 1 : 0);
      if (unknown !== 0) return unknown;
      return compareGroups(a.chats, b.chats) || (a.repo ?? '').localeCompare(b.repo ?? '');
    });
}

/** Chats grouped by environment, which is the client value, busiest first. */
export function groupByEnvironment(chats: readonly FleetChat[]): readonly EnvironmentGroup[] {
  const buckets = new Map<string, FleetChat[]>();
  for (const chat of chats) {
    const list = buckets.get(chat.client);
    if (list === undefined) buckets.set(chat.client, [chat]);
    else list.push(chat);
  }
  return [...buckets.entries()]
    .map(([environment, list]) => ({ environment, chats: list }))
    .sort((a, b) => compareGroups(a.chats, b.chats) || a.environment.localeCompare(b.environment));
}

/**
 * How many of the chats that were working when the stop was pressed have
 * stopped since. A chat that has vanished from the list counts as stopped:
 * it is no longer working here, which is the fact being reported.
 */
export function stoppedCount(pressed: readonly string[], chats: readonly FleetChat[]): number {
  const stillWorking = new Set(chats.filter((c) => c.working).map((c) => c.id));
  return pressed.filter((id) => !stillWorking.has(id)).length;
}

/** A rough drain rate: lanes free a few seconds to minutes after the stop. */
export const SECONDS_PER_CHAT_DRAIN = 20;

/** Seconds to wait for the still-working chats to drain, floored at zero. */
export function drainEtaSeconds(remaining: number): number {
  return Math.max(0, remaining) * SECONDS_PER_CHAT_DRAIN;
}

/**
 * The stops a selection turns into.
 *
 * Everything selected collapses to one `all` stop; otherwise each distinct
 * repository becomes one `repo` stop and each chat without a repository is
 * stopped on its own. A chat's id is unique per record, so the per-chat stops
 * cannot collide with each other.
 */
export function planStop(
  chats: readonly FleetChat[],
  selected: ReadonlySet<string>,
): readonly StopTarget[] {
  const chosen = chats.filter((c) => selected.has(c.id));
  if (chosen.length === 0) return [];
  if (chosen.length === chats.length) return [{ scope: 'all', target: null }];
  const plan: StopTarget[] = [];
  const repos = new Set<string>();
  for (const chat of chosen) {
    if (chat.repo === null) plan.push({ scope: 'chat', target: chat.id });
    else if (!repos.has(chat.repo)) {
      repos.add(chat.repo);
      plan.push({ scope: 'repo', target: chat.repo });
    }
  }
  return plan;
}
