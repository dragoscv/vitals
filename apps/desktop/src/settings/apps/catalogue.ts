/**
 * The prerequisites catalogue: what Vitals recommends installing alongside it,
 * described as data.
 *
 * # Adding an application is one object
 *
 * Nothing outside this file needs to change to add an entry — not the panel,
 * not the hook, not Rust. An entry declares three things: how to recognise the
 * program on this machine ([`Detection`]), how to install it ([`Installer`]),
 * and optionally that it can also be connected as an account. The panel walks
 * the list; the wording comes from `settings.prereq.item.<id>.*` in the shell
 * namespace.
 *
 * # The install vectors are real, and the ones that are not say so
 *
 * A `winget` id here was checked against the live catalogue with
 * `winget search --exact --id <id>` before being written down — an id that does
 * not resolve turns the Install button into a failure message, which is worse
 * than not offering the button. The three applications Vitals itself works
 * alongside publish no package id yet, and the brief in the Vatra repository
 * (2026-11-29) records that as a gap rather than a decision: those entries say
 * `notPublished` and the panel tells the truth about it.
 *
 * # Detection asks three different questions
 *
 * A program that registered itself is in the registry; a program that serves a
 * local API is answering on a port; a tool unpacked into the user's profile is
 * only a file. An entry may use any combination, and the state it produces
 * distinguishes "installed and running" from "installed" from "absent" —
 * because "Vatra is installed" is not the same fact as "Vatra can be linked to
 * right now".
 */

import type { InstalledApp } from '../../features/apps/model';

/** Which part of the panel an entry belongs to. Order here is display order. */
export const prereqGroups = ['account', 'tooling'] as const;
export type PrereqGroup = (typeof prereqGroups)[number];

export interface Detection {
  /** Case-insensitive substrings matched against the registry display name. */
  readonly names?: readonly string[];
  /** …and against the registry publisher. */
  readonly publishers?: readonly string[];
  /** A file that exists when the program is installed. Absolute, or `~/…`. */
  readonly paths?: readonly string[];
  /** Loopback ports that answer only while the program is running. */
  readonly ports?: readonly number[];
}

export type Installer =
  | { readonly kind: 'winget'; readonly packageId: string }
  /** No package id exists yet, so there is nothing honest to offer. */
  | { readonly kind: 'notPublished' };

/** How an application can also be connected, when it can be. */
export type PrereqLink = 'codwenDeviceFlow' | 'vatraPair';

export interface Prerequisite {
  /** Stable, and the stem of its translation keys. */
  readonly id: string;
  readonly group: PrereqGroup;
  readonly detection: Detection;
  readonly install: Installer;
  readonly link?: PrereqLink;
  /**
   * Absolute path to the program's own executable, when it has one that can be
   * started. Absent means the panel offers no Start action — which is the
   * honest answer for a program that ships no installer this can point at, and
   * the reason the field is optional rather than empty-string defaulted.
   */
  readonly executable?: string;
}

export const catalogue: readonly Prerequisite[] = [
  {
    id: 'agentq',
    group: 'tooling',
    // Unpacked into the profile rather than installed, so the registry has
    // nothing to match. This is the entry that exists because a path is the
    // only evidence there is.
    detection: { paths: ['~/.copilot/bin/agentq.ps1'] },
    install: { kind: 'notPublished' },
  },
  {
    id: 'codwen',
    group: 'account',
    detection: { names: ['Codwen'], publishers: ['Dezux'] },
    install: { kind: 'notPublished' },
    link: 'codwenDeviceFlow',
  },
  {
    id: 'vatra',
    group: 'account',
    // The product is branded Vatra; the executable still carries the older
    // name in places, so both are matched rather than assuming a rename
    // reached the installer.
    detection: { names: ['Vatra', 'vmui'] },
    install: { kind: 'notPublished' },
    link: 'vatraPair',
  },
  {
    id: 'git',
    group: 'tooling',
    detection: { names: ['Git'] },
    install: { kind: 'winget', packageId: 'Git.Git' },
  },
  {
    id: 'node',
    group: 'tooling',
    detection: { names: ['Node.js'] },
    install: { kind: 'winget', packageId: 'OpenJS.NodeJS.LTS' },
  },
  {
    id: 'powershell',
    group: 'tooling',
    detection: { names: ['PowerShell'] },
    install: { kind: 'winget', packageId: 'Microsoft.PowerShell' },
  },
  {
    id: 'uv',
    group: 'tooling',
    detection: { names: ['uv'] },
    install: { kind: 'winget', packageId: 'astral-sh.uv' },
  },
  {
    id: 'sevenzip',
    group: 'tooling',
    detection: { names: ['7-Zip'] },
    install: { kind: 'winget', packageId: '7zip.7zip' },
  },
];

/** The entry with this id, or `undefined` for an id the catalogue does not know. */
export function prerequisite(id: string): Prerequisite | undefined {
  return catalogue.find((entry) => entry.id === id);
}

/** Every path that must be probed, deduplicated, in catalogue order. */
export function cataloguePaths(): readonly string[] {
  const seen = new Set<string>();
  for (const entry of catalogue) {
    for (const path of entry.detection.paths ?? []) seen.add(path);
  }
  return [...seen];
}

/** Every loopback port that must be dialled, deduplicated. */
export function cataloguePorts(): readonly number[] {
  const seen = new Set<number>();
  for (const entry of catalogue) {
    for (const port of entry.detection.ports ?? []) seen.add(port);
  }
  return [...seen];
}

/** What the registry said about one entry. */
export interface Found {
  readonly installed: boolean;
  /** The name as the installer registered it, for showing which entry matched. */
  readonly name: string | null;
  readonly version: string | null;
}

function includes(haystack: string | null, needles: readonly string[]): boolean {
  if (haystack === null) return false;
  const lower = haystack.toLowerCase();
  return needles.some((needle) => lower.includes(needle.toLowerCase()));
}

/**
 * Whether the registry lists this program.
 *
 * A substring match rather than an equality: installers decorate their display
 * names freely ("Git version 2.56.1", "Node.js (LTS)"), and an exact match
 * against the catalogue's own wording would miss the program it is looking for.
 * The cost is a false positive on a name that contains another's — which for a
 * list whose job is to avoid a pointless install is the cheaper mistake.
 *
 * `paths` and `ports` are handled by their own probes and are deliberately not
 * consulted here, so this stays a single, testable question about the registry.
 */
export function findInstalled(entry: Prerequisite, apps: readonly InstalledApp[]): Found {
  const { names = [], publishers = [] } = entry.detection;
  if (names.length === 0 && publishers.length === 0) {
    return { installed: false, name: null, version: null };
  }
  // The name decides, and the publisher is only a second chance for an entry
  // that declares no name at all. Falling back to the publisher while a name
  // is declared would call every product from that vendor installed the moment
  // one of them is — which for this list means telling someone to install what
  // they already have.
  const match =
    names.length > 0
      ? apps.find((app) => includes(app.name, names))
      : apps.find((app) => includes(app.publisher, publishers));
  return match === undefined
    ? { installed: false, name: null, version: null }
    : { installed: true, name: match.name, version: match.version };
}

/** What the panel shows for one entry. */
export const prereqStates = ['running', 'installed', 'missing', 'unknown'] as const;
export type PrereqState = (typeof prereqStates)[number];

/**
 * The one fact the panel renders.
 *
 * `unknown` is a state and not an error: with no Tauri host — the browser
 * build, the site — nothing can be measured, and claiming `missing` would tell
 * the user to install something they may already have.
 *
 * `reachable` is tri-state for the same reason. `null` means the entry asks no
 * port question, so an installed program is simply installed; `false` means it
 * was asked and nothing answered, which is `installed`, not `missing`.
 */
export function stateOf(found: Found, reachable: boolean | null, host: boolean): PrereqState {
  if (!host) return 'unknown';
  if (!found.installed) return 'missing';
  return reachable === true ? 'running' : 'installed';
}

/** Whether the Install button can do anything at all. */
export function canInstall(entry: Prerequisite): boolean {
  return entry.install.kind === 'winget';
}
