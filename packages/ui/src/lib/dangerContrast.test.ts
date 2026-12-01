/*
 * The danger surface and the label that sits on it, pinned to the ratio the
 * a11y gate measured.
 *
 * On 2026-12-01 the a11y job was red on 58 nodes: white on the danger surface
 * measured 4.04:1 where an 11 px label needs 4.5:1 (WCAG 2.2 AA). The two
 * candidate label colours pull in opposite directions, which is why no single
 * red fixes both — at the old oklch(0.62 0.22 25) white failed (4.06) while
 * the dark theme's on-accent near-black passed (4.85); at the new
 * oklch(0.58 0.22 25) white passes (4.79) while that near-black fails (4.11).
 * So the surface was darkened AND the label given its own white token,
 * --color-fg-on-danger, and the pair shipped together (commit 1400e934).
 *
 * The two tokens are read out of the real stylesheet, never hand-copied, and
 * the pair brand/contrast-pairs.json declares is asserted against them, so the
 * brand list and the tokens cannot drift apart. The contrast arithmetic is the
 * same OKLCH -> sRGB -> WCAG formula brand/scripts/kit/colour.mjs uses; it is
 * copied rather than imported so this gate stays a single self-contained file
 * that type-checks without reaching outside the package.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface ContrastPair {
  name: string;
  fg: string;
  bg: string;
  use: string;
}

// Vitest's working directory is the package that owns its config (packages/ui),
// so both paths resolve from there.
const theme = readFileSync(resolve('src/styles/theme.css'), 'utf8');
const pairs = (
  JSON.parse(readFileSync(resolve('../../brand/contrast-pairs.json'), 'utf8')) as {
    pairs: ContrastPair[];
  }
).pairs;

/** The declared value of a custom property, as `--name: <value>;`. */
function tokenValue(name: string): string {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(theme);
  expect(match, `--${name} is not declared in theme.css`).not.toBeNull();
  return (match?.[1] ?? '').trim();
}

const toLinear = (channel: number): number =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

/** Linear-light sRGB for an `oklch(L C h)` or `#rrggbb` colour. */
function linearRgb(css: string): [number, number, number] {
  const value = css.trim();
  if (value.startsWith('#')) {
    const n = Number.parseInt(value.slice(1), 16);
    return [
      toLinear(((n >> 16) & 255) / 255),
      toLinear(((n >> 8) & 255) / 255),
      toLinear((n & 255) / 255),
    ];
  }
  const match = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)/.exec(value);
  if (match === null) throw new Error(`unsupported colour ${css}`);
  const l0 = Number(match[1]);
  const c = Number(match[2]);
  const hue = (Number(match[3]) * Math.PI) / 180;
  const a = c * Math.cos(hue);
  const b = c * Math.sin(hue);
  const l = (l0 + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (l0 - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (l0 - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number): number => Math.max(0, Math.min(1, x));
  return [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** WCAG 2.2 relative-luminance contrast ratio between two colours. */
function contrast(fg: string, bg: string): number {
  const luminance = (css: string): number => {
    const [r, g, b] = linearRgb(css);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// The AA threshold brand/contrast-pairs.json gives this pair by declaring its
// use `body`: an 11 px label is body text, not the 3:1 UI/large-text allowance.
const AA_BODY = 4.5;

describe('the danger surface and its label', () => {
  const fg = tokenValue('color-fg-on-danger');
  const bg = tokenValue('color-status-danger');

  it('clears WCAG 2.2 AA 4.5:1, the number the a11y gate measured on 58 nodes', () => {
    const ratio = contrast(fg, bg);
    expect(
      ratio,
      `the label ${fg} on the danger surface ${bg} measured ${ratio.toFixed(2)}:1, below the 4.5:1 an 11px label needs (WCAG 2.2 AA)`,
    ).toBeGreaterThanOrEqual(AA_BODY);
  });

  it('agrees with the pair brand/contrast-pairs.json declares, so the list and the tokens cannot drift apart', () => {
    const declared = pairs.filter((p) => p.name.includes('on-danger on status-danger'));
    expect(declared, 'brand/contrast-pairs.json declares no danger-button-label pair').toHaveLength(
      1,
    );

    const pair = declared[0];
    expect(pair?.fg, 'the brand list pins a label colour the token no longer declares').toBe(fg);
    expect(pair?.bg, 'the brand list pins a surface colour the token no longer declares').toBe(bg);
    expect(
      contrast(pair?.fg ?? '', pair?.bg ?? ''),
      'the pair the brand list declares does not clear AA on its own values',
    ).toBeGreaterThanOrEqual(AA_BODY);
  });
});
