import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { i18n, initI18n, locales } from '@vitals/i18n';

import { AGENTS_NS, bundles, registerAgentsStrings } from './strings';

function keyPaths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    keyPaths(child, prefix === '' ? key : `${prefix}.${key}`),
  );
}

describe('agents translations', () => {
  it('defines the same keys in English and Romanian', () => {
    const strip = (paths: readonly string[]) =>
      [...new Set(paths.map((p) => p.replace(/_(one|few|many|other)$/, '')))].sort();
    expect(strip(keyPaths(bundles.ro))).toEqual(strip(keyPaths(bundles.en)));
  });

  it('names every client, session state and liveness the backend can emit', () => {
    const paths = new Set(keyPaths(bundles.en));
    for (const c of ['vscodeCopilot', 'copilotCli', 'codwen', 'codex', 'claudeCode', 'other']) {
      expect(paths).toContain(`client.${c}`);
    }
    for (const s of ['working', 'waiting', 'idle', 'ended']) expect(paths).toContain(`state.${s}`);
    for (const l of ['alive', 'stale', 'dead', 'unknown']) expect(paths).toContain(`liveness.${l}`);
  });

  it('names every resource row the backend can emit', () => {
    const paths = new Set(keyPaths(bundles.en));
    // One label per `AgentUsageKind` variant, in the order the Rust enum
    // declares them: an unlabelled kind renders its own key to the user.
    for (const k of [
      'agentq',
      'claude',
      'copilotCli',
      'vscodeCopilot',
      'codex',
      'hermes',
      'openClaw',
      'codwen',
      'cli',
    ]) {
      expect(paths).toContain(`usage.kind.${k}`);
    }
  });
});

// ---------------------------------------------------------------------------
// Every key the AI-agents screens name must exist in the bundle its own file
// renders from.
//
// The parity test above compares the two locales with each other, so it is
// blind to a key that BOTH locales are missing at once. That is exactly how
// `fleet.moreOptions` shipped: `FleetStopButton.tsx` called
// `t('fleet.moreOptions')` while neither tree defined it, the menu rendered the
// raw key, and parity stayed green because the two trees were equally
// incomplete.
//
// This scan reads the sibling sources and collects every key they name:
//   a) a call argument — `t('fleet.stop')`, `t("fleet.stop")`;
//   b) a bare key literal kept for a later call — the `SCOPE_LABEL_KEY` map in
//      `FleetStopButton.tsx` holds `'fleet.history.scopeAll'` as a value and
//      passes it to `t(...)` at render time.
//
// The folder renders from two namespaces: most files take `AGENTS_NS`, while
// `ProjectsPanel.tsx` and `DevcloudPanel.tsx` call `useTranslation()` and read
// the shared `translation` bundle. A file's namespace is inferred from its own
// `useTranslation` call, so each key is checked against the bundle its file
// actually reads.
//
// What it does NOT pin: a key assembled at runtime from data
// (`t(`usage.kind.${row.key}`)`, `t(`suggest.${id}`)`). Those depend on values
// the backend emits; the enum-driven tests above cover the closed sets.
// ---------------------------------------------------------------------------

/** A dotted literal that reads as a translation key, not a path or a class. */
const KEY_PATTERN = /^[a-z][A-Za-z0-9]*\.[A-Za-z0-9_.]+$/;

/** CLDR plural suffixes a key may exist under instead of its bare form. */
const PLURAL_SUFFIXES = ['_zero', '_one', '_two', '_few', '_many', '_other'] as const;

const DEFAULT_NS = 'translation';

/**
 * Comments quote key-shaped tokens — `` `model.ts` ``,
 * `` `document.visibilityState` ``, `` `import.meta.env.DEV` `` — and a scan
 * that read them would demand a translation for a file name. Strip comments
 * first, keeping string and template contents intact so literals in code
 * survive.
 */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i] ?? '';
    const next = source[i + 1] ?? '';
    if (ch === '/' && next === '/') {
      while (i < source.length && (source[i] ?? '') !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !((source[i] ?? '') === '*' && (source[i + 1] ?? '') === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < source.length) {
        const c = source[i] ?? '';
        out += c;
        i += 1;
        if (c === '\\') {
          out += source[i] ?? '';
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Every string literal in `code` whose text reads as a translation key. */
function usedKeyLiterals(code: string): string[] {
  const literal = /'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\\n]*)`/g;
  const keys: string[] = [];
  for (const match of code.matchAll(literal)) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    // `t(`usage.kind.${row.key}`)` is built at runtime; no literal pins it.
    if (value.includes('${')) continue;
    if (KEY_PATTERN.test(value)) keys.push(value);
  }
  return keys;
}

/** The namespace a file renders from: its own `useTranslation` call decides. */
function fileNamespace(code: string): string {
  if (code.includes('AGENTS_NS')) return AGENTS_NS;
  return /useTranslation\(\s*\)/.test(code) ? DEFAULT_NS : AGENTS_NS;
}

interface UsedKey {
  readonly ns: string;
  readonly key: string;
  readonly files: Set<string>;
}

/** The sibling sources to scan, with comments already stripped. */
function siblingSources(dir: string): { readonly name: string; readonly code: string }[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => /\.tsx?$/.test(name))
    .filter((name) => name !== 'strings.ts')
    .filter((name) => !/\.(test|spec)[-.]/.test(name))
    .map((name) => ({ name, code: stripComments(readFileSync(join(dir, name), 'utf8')) }));
}

function keysUsedByAgentsSources(dir: string): UsedKey[] {
  const byNsAndKey = new Map<string, UsedKey>();
  for (const { name, code } of siblingSources(dir)) {
    const ns = fileNamespace(code);
    for (const key of usedKeyLiterals(code)) {
      const id = `${ns}\u0000${key}`;
      const entry = byNsAndKey.get(id) ?? { ns, key, files: new Set<string>() };
      entry.files.add(name);
      byNsAndKey.set(id, entry);
    }
  }
  return [...byNsAndKey.values()];
}

/**
 * Whether `key` is really in `locale`'s bundle, without the `en` fallback.
 * `getResource` reads exactly one locale's store; `i18n.exists` would report a
 * ro-missing key as present because it falls back to English.
 */
function hasResource(locale: string, ns: string, key: string): boolean {
  if (typeof i18n.getResource(locale, ns, key) === 'string') return true;
  return PLURAL_SUFFIXES.some(
    (suffix) => typeof i18n.getResource(locale, ns, `${key}${suffix}`) === 'string',
  );
}

/**
 * `i18n.exists` without a `count` looks only for the bare key, so a plural key
 * the app resolves with `t(key, { count })` would read as absent. Accept any
 * CLDR form, exactly as the runtime does when a count is passed.
 */
function existsInActiveBundle(ns: string, key: string): boolean {
  if (i18n.exists(key, { ns })) return true;
  return PLURAL_SUFFIXES.some((suffix) => i18n.exists(`${key}${suffix}`, { ns }));
}

describe('agents translations the screens use', () => {
  const HERE = import.meta.dirname;

  beforeAll(async () => {
    await initI18n('en');
    registerAgentsStrings();
  });

  it('recognises both key shapes and rejects what is not a key', () => {
    const source = [
      "t('fleet.stop');",
      't("fleet.more");',
      "const SCOPE_LABEL_KEY = { all: 'fleet.history.scopeAll' };",
      "const noise = ['text-sm', '../shell/navigation', 'path/to/file', 'aria-hidden'];",
      '// `model.ts` and `document.visibilityState` are prose, not keys.',
    ].join('\n');
    expect(usedKeyLiterals(stripComments(source)).sort()).toEqual([
      'fleet.history.scopeAll',
      'fleet.more',
      'fleet.stop',
    ]);
  });

  it('reads a file namespace from its own useTranslation call', () => {
    expect(fileNamespace('const { t } = useTranslation(AGENTS_NS);')).toBe(AGENTS_NS);
    expect(fileNamespace('const { t } = useTranslation();')).toBe(DEFAULT_NS);
    expect(fileNamespace(`const { t } = useTranslation(AGENTS_NS);\nt('x.y');`)).toBe(AGENTS_NS);
  });

  it('finds a non-trivial number of keys, so a scan that matches nothing cannot pass', () => {
    expect(keysUsedByAgentsSources(HERE).length).toBeGreaterThanOrEqual(30);
  });

  it('has every key a sibling source names, in the bundle it reads, in both locales', async () => {
    const used = keysUsedByAgentsSources(HERE);
    expect(used.length).toBeGreaterThanOrEqual(30);

    for (const locale of locales) {
      await i18n.changeLanguage(locale);
      for (const { ns, key, files } of used) {
        const where = [...files].join(', ');
        expect(
          hasResource(locale, ns, key),
          `"${key}" (ns "${ns}") is used by ${where} but is missing from the "${locale}" bundle (strings.ts)`,
        ).toBe(true);
        expect(
          existsInActiveBundle(ns, key),
          `"${key}" (ns "${ns}") is used by ${where} but does not resolve while "${locale}" is active`,
        ).toBe(true);
      }
    }
  });
});
