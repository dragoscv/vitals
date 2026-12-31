import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/**
 * Compiles `styles.css` the way the Vite plugin does, with the candidate
 * classes supplied directly instead of scanned from `@source`.
 *
 * Tailwind v4 only emits a breakpoint when a utility uses it, so asserting on
 * the `@theme` block alone would pass while `3xl:` silently produced nothing.
 * Compiling with real candidates is the assertion that the variant exists.
 */
async function build(candidates: readonly string[]): Promise<string> {
  const source = await readFile(resolve(here, 'styles.css'), 'utf8');
  const compiler = await compile(source, {
    base: here,
    async loadStylesheet(id, base) {
      // `@import 'tailwindcss'` and `@import '@vitals/ui/styles.css'` both
      // resolve through the package graph, as they do under Vite.
      const path = id.startsWith('.')
        ? resolve(base, id)
        : id === 'tailwindcss'
          ? require.resolve('tailwindcss/index.css', { paths: [base] })
          : require.resolve(id, { paths: [base] });
      return { path, base: dirname(path), content: await readFile(path, 'utf8') };
    },
  });
  return compiler.build([...candidates]);
}

describe('ultrawide breakpoints', () => {
  it('emit 3xl/4xl/5xl media variants at 120/160/240rem so grids can add columns past 1536px', async () => {
    const css = await build(['3xl:grid-cols-4', '4xl:grid-cols-5', '5xl:grid-cols-6']);

    // Tailwind v4 writes range syntax; accept either spelling but require the
    // exact widths — a mistyped `--breakpoint-3xl` would still compile.
    expect(css).toMatch(/@media \(\s*(?:width\s*>=\s*|min-width:\s*)120rem\s*\)/);
    expect(css).toMatch(/@media \(\s*(?:width\s*>=\s*|min-width:\s*)160rem\s*\)/);
    expect(css).toMatch(/@media \(\s*(?:width\s*>=\s*|min-width:\s*)240rem\s*\)/);
    expect(css).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');
  });

  it('emit matching @container variants so a feature can respond to the width the main region actually gets', async () => {
    const css = await build(['@container/main', '@3xl/main:grid-cols-4']);

    expect(css).toContain('container-name: main');
    expect(css).toMatch(/@container main \(\s*(?:width\s*>=\s*|min-width:\s*)120rem\s*\)/);
  });

  it('cap reading width below the grid cap, since prose and tiles have different limits', async () => {
    const source = await readFile(resolve(here, 'styles.css'), 'utf8');
    const reading = /--reading-max:\s*([\d.]+)rem/.exec(source);
    const content = /--content-max:\s*([\d.]+)rem/.exec(source);

    expect(Number(reading?.[1])).toBeLessThanOrEqual(90);
    expect(Number(content?.[1])).toBeGreaterThan(Number(reading?.[1]));
  });
});

/**
 * How far a box-shadow paints past its box on each side, in px, ignoring
 * inset layers. A CSS blur is a Gaussian with sigma = blur / 2, so beyond
 * 0.7 × blur the tail is under ~8 % of peak; at the ≤ 0.65 alpha these tokens
 * use that is under 5 % opacity — the point where a cut edge stops showing.
 */
function reach(shadow: string): { side: number; bottom: number } {
  let side = 0;
  let bottom = 0;
  for (const layer of shadow.split(/,(?![^(]*\))/)) {
    if (/inset|var\(/.test(layer)) continue;
    const lengths = layer.replace(/oklch\([^)]*\)/g, '').match(/-?[\d.]+(?:px)?/g);
    if (lengths === null || lengths.length < 2) continue;
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths.map(Number.parseFloat);
    const extent = 0.7 * blur + spread;
    side = Math.max(side, extent + Math.abs(x));
    bottom = Math.max(bottom, extent + y);
  }
  return { side, bottom };
}

/** Every value a token takes, light and dark, from the source. */
function tokenValues(css: string, name: string): string[] {
  return [...css.matchAll(new RegExp(`--${name}:([^;]+);`, 'g'))].map((m) => m[1] ?? '');
}

describe('scroll gutters', () => {
  it('are wide enough that no card shadow or hover lift is cut at a scroll region edge', async () => {
    // Found live 2026-09-28: the 8/4 px gutter sliced 21 shadows across 12
    // sections. `overflow: auto` clips at the padding box, so the gutter must
    // cover the reach of the largest shadow a scrolled item can wear.
    const app = await readFile(resolve(here, 'styles.css'), 'utf8');
    const theme = await readFile(
      resolve(here, '../../../packages/ui/src/styles/theme.css'),
      'utf8',
    );
    const rem = (name: string): number =>
      16 * Number(new RegExp(`--${name}:\\s*([\\d.]+)rem`).exec(app)?.[1] ?? Number.NaN);
    const gutterX = rem('scroll-gutter-x');
    const gutterEnd = rem('scroll-gutter-end');
    expect(gutterX).toBeGreaterThan(0);
    expect(gutterEnd).toBeGreaterThan(0);

    const shadows = [
      ...tokenValues(theme, 'shadow-card'),
      ...tokenValues(theme, 'shadow-card-hover'),
    ];
    expect(shadows.length).toBeGreaterThanOrEqual(4);
    for (const shadow of shadows) {
      const { side, bottom } = reach(shadow);
      expect(side, shadow).toBeLessThanOrEqual(gutterX);
      // The bottom of the last item sits against the scroller's padding too.
      expect(bottom, shadow).toBeLessThanOrEqual(gutterEnd);
    }
  });

  it('leave the contained accent glow inside the 8 px a nav list has', async () => {
    const theme = await readFile(
      resolve(here, '../../../packages/ui/src/styles/theme.css'),
      'utf8',
    );
    const values = tokenValues(theme, 'glow-accent-contained');
    // Light, dark, and their re-declarations in the hardware-category scopes
    // (which must repeat the formula to pick up the category's hue). Every
    // one of them has to fit the gutter.
    expect(values.length).toBeGreaterThanOrEqual(2);
    for (const value of values) expect(reach(value).side, value).toBeLessThanOrEqual(8);
  });
});

/** The class string on the first `<tag ...>` in a component's source. */
async function rootClasses(file: string, tag: string): Promise<string[]> {
  const source = await readFile(resolve(here, file), 'utf8');
  const match = new RegExp(`<${tag}\\b[^>]*?className="([^"]+)"`).exec(source);
  expect(match, `${file} <${tag} className>`).not.toBeNull();
  return (match?.[1] ?? '').split(/\s+/).filter(Boolean);
}

/** Every `selector { body }` whose body declares a background or a border. */
function paintingRules(css: string): { selector: string; body: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ selector: (m[1] ?? '').trim(), body: m[2] ?? '' }))
    .filter(({ body }) =>
      /(?:^|[;\s])(?:background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|inline|block)[\w-]*)?(?:-width|-style)?)\s*:/.test(
        body,
      ),
    );
}

describe('one window background', () => {
  // The user asked for title bar, sidebar and content to read as one surface
  // (S12-23). They used to be three: the chrome had a tinted mica/acrylic
  // fill of `--color-bg-subtle` and a hairline border on each seam.
  const regions = [
    ['shell/TitleBar.tsx', 'header'],
    ['shell/Sidebar.tsx', 'nav'],
    ['shell/Content.tsx', 'main'],
  ] as const;

  it('is painted once, on #root, with the base token', async () => {
    const css = await build([]);
    const canvases = paintingRules(css).filter(({ body }) => body.includes('--color-bg-base'));
    const selectors = canvases.map(({ selector }) => selector);
    // `body` carries the base colour too, for the instant before #root mounts.
    expect(selectors).toContain('#root');
    for (const selector of selectors) expect(['#root', 'body']).toContain(selector);
  });

  it('leaves the title bar, sidebar and content region without a fill or a border of their own', async () => {
    for (const [file, tag] of regions) {
      const classes = await rootClasses(file, tag);
      const painted = paintingRules(await build(classes));
      // Tailwind compiles only the candidates it is given, so anything left
      // here came from one of this region's own classes.
      const own = painted.filter(({ selector }) =>
        classes.some((c) => selector.includes(c.replace(/[[\]()/:.%]/g, (ch) => `\\${ch}`))),
      );
      expect(own, `${file} <${tag}>`).toEqual([]);
    }
  });

  it('has no stylesheet rule that paints a shell region', async () => {
    const css = await build([]);
    // The subject (last compound) is what gets painted: `main h2` paints a
    // heading, `nav.shell-chrome` paints the sidebar.
    const shell = /^(?:header|nav|main)\b|#main-content|\.shell-chrome|\.surface-chrome/;
    const subject = (selector: string): string[] =>
      selector.split(',').map(
        (part) =>
          part
            .trim()
            .split(/[\s>+~]+/)
            .at(-1) ?? '',
      );
    const hits = paintingRules(css).filter(({ selector }) =>
      subject(selector).some((s) => shell.test(s)),
    );
    expect(hits).toEqual([]);
  });

  it('draws no divider inside the chrome either', async () => {
    // The sidebar footer had a border-t; a seam inside the chrome reads as a
    // panel edge just as much as one between regions.
    for (const file of ['shell/TitleBar.tsx', 'shell/Sidebar.tsx']) {
      const source = await readFile(resolve(here, file), 'utf8');
      expect(source, file).not.toMatch(/(?<![\w-])border(?:-[trblxy])?(?=[\s'"`])/);
    }
  });
});

describe('the dashboard fits the window', () => {
  // S12-25: the dashboard scrolled 438 px at 1280×800 in two columns of
  // content-height cards. It now shares the height between its rows and a
  // card that is too short scrolls inside itself.
  it('shares the height between rows instead of growing with content', async () => {
    const css = await build([]);
    const grid = /\.dashboard-grid\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(grid).toMatch(/grid-auto-rows:\s*minmax\(0,\s*1fr\)/);
    expect(grid).toMatch(/min-height:\s*0/);
    expect(grid).not.toMatch(/overflow(-y)?:\s*(auto|scroll)/);
  });

  it('puts the grid directly in the screen, not in a scrolling wrapper', async () => {
    const source = await readFile(resolve(here, 'features/dashboard/DashboardScreen.tsx'), 'utf8');
    const grid = source.indexOf('dashboard-grid');
    expect(grid).toBeGreaterThan(0);
    // The nearest wrapper opened before the grid must not be `screen-scroll`.
    const before = source.slice(0, grid);
    const lastScroll = before.lastIndexOf('screen-scroll');
    const lastEmpty = before.lastIndexOf(': placements.length === 0');
    expect(lastScroll).toBeLessThan(lastEmpty);
  });

  it('lets a card scroll its own body when its share of the height is too small', async () => {
    const source = await readFile(resolve(here, 'features/dashboard/WidgetFrame.tsx'), 'utf8');
    expect(source).toMatch(/className="widget-body[^"]*\bmin-h-0\b[^"]*\boverflow-y-auto\b/);
    expect(source).toMatch(/'@container\/widget flex min-h-0 min-w-0 flex-col overflow-hidden'/);
  });
});

describe('screens made of panes', () => {
  // S12-26: Devices, Storage, Benchmarks and Users scrolled their whole body
  // under a fixed title, so section headers and buttons scrolled away. At a
  // normal size the body now fits and each pane scrolls itself; only a small
  // window stacks the panes and scrolls the body.
  // Every regex metacharacter is escaped, not only the dot: a code scan reads
  // a partial escape as incomplete sanitisation, and none of the selectors
  // below needs a character to act as a pattern.
  const escapeSelector = (selector: string): string =>
    selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = (css: string, selector: string): string =>
    // Anchored to the start of a line, so `.pane-scroll` does not match the
    // descendant rule `.pane-stack > .pane .pane-scroll`.
    new RegExp(`(?:^|\\n)\\s*${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

  it('sizes every card to its content and scrolls the body, not the card', async () => {
    // S16-17: sharing the height between cards made each growing card a
    // small scroller of its own (Storage's clean-up list scrolled inside a
    // 250 px card on a page with room below). Cards are content-sized now.
    const css = await build([]);
    const body = rule(css, '.screen-body');
    expect(body).toMatch(/grid-auto-rows:\s*max-content/);
    expect(body).toMatch(/min-height:\s*0/);
    expect(body).toMatch(/overflow-y:\s*auto/);
    expect(rule(css, '.pane-scroll')).toMatch(/overflow:\s*auto/);
    // Inside the body a list grows with its content and scrolls only past
    // the cap; a stack is never a scroller of its own.
    expect(rule(css, '.screen-body .pane-scroll')).toMatch(/max-height:\s*var\(--section-max\)/);
    expect(rule(css, '.screen-body .pane-scroll')).toMatch(/flex:\s*none/);
    expect(rule(css, '.screen-body .pane-stack')).toMatch(/overflow:\s*visible/);
    expect(css).toMatch(/--section-max:\s*min\(\d+rem,\s*\d+vh\)/);
  });

  it('lets the wheel pass from an inner scroller to the page when it has nothing left to scroll', async () => {
    // S22-04: `overscroll-behavior: contain` on .pane-scroll / .screen-body
    // stopped the wheel at every content-sized card on Storage, empty or not.
    // Containment belongs to modal surfaces only, which lock the page anyway.
    const css = await build([]);
    for (const selector of [
      '.screen-scroll',
      '.table-scroll',
      '.screen-body',
      '.pane-stack',
      '.pane-scroll',
      '.list-scroll',
    ]) {
      expect(rule(css, selector), selector).not.toMatch(/overscroll-behavior:\s*(contain|none)/);
    }
  });

  it('gives every screen the same title row, so actions sit in the same place on every page', async () => {
    // S22-04: ten hand-written copies had drifted (items-start vs center) and
    // let the Refresh button drop under a long Romanian subtitle.
    for (const file of [
      'features/users/UsersScreen.tsx',
      'features/connections/ConnectionsScreen.tsx',
      'features/benchmarks/BenchmarksScreen.tsx',
      'features/storage/StorageScreen.tsx',
      'features/agents/AgentsScreen.tsx',
      'features/devices/DevicesScreen.tsx',
      'features/apps/AppsScreen.tsx',
      'features/history/AppHistoryScreen.tsx',
      'features/startup/StartupScreen.tsx',
      'features/dashboard/DashboardScreen.tsx',
    ]) {
      const tsx = await readFile(resolve(here, file), 'utf8');
      expect(tsx, file).toContain('<header className="screen-header">');
    }
    const css = await build([]);
    expect(rule(css, '.screen-header')).toMatch(/justify-content:\s*space-between/);
  });

  it('lets no screen hand its cards a share of the height', async () => {
    const source = await readFile(resolve(here, 'styles.css'), 'utf8');
    expect(source).not.toMatch(/\.devices-body\s*\{[^}]*grid-template-rows/);
    for (const file of [
      'features/storage/StorageScreen.tsx',
      'features/benchmarks/BenchmarksScreen.tsx',
    ]) {
      const tsx = await readFile(resolve(here, file), 'utf8');
      const classes = /className="(screen-body[^"]*)"/.exec(tsx)?.[1] ?? '';
      expect(classes, file).not.toBe('');
      expect(classes, file).not.toMatch(/grid-rows-/);
    }
  });

  it('stacks the cards in one column when the content column is narrow', async () => {
    const source = await readFile(resolve(here, 'styles.css'), 'utf8');
    const query = '@container main (width < 40rem)';
    const start = source.indexOf(query);
    expect(start, query).toBeGreaterThan(0);
    const block = source.slice(start, source.indexOf('\n}\n', start));
    expect(block).toMatch(/\.screen-body\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(block).toMatch(/\.screen-body > \*\s*\{[^}]*grid-column:\s*auto/);
  });

  it('leaves no screen scrolling its whole body with `screen-scroll` except the rail detail', async () => {
    // A walk in Node rather than a ripgrep subprocess: CI runners have no
    // `rg`, and a test that depends on a developer's PATH passes locally and
    // fails everywhere else (it did, on the first CI run).
    //
    // Read in parallel and given a budget, for the reason the sibling below
    // records: this test used to read the tree one file at a time inside the
    // default 15 s timeout, and on the loaded release Verify runner that walk
    // timed out while the other 1518 tests passed around it - Release run
    // 45959255091 on v1.5.0, the run whose failure stopped the release before
    // anything was published. Locally the whole file is 1.5 s, so the timeout
    // measured the runner's disk and not this assertion. Only the reading of the
    // files changed; the expectation below did not.
    const { readdir } = await import('node:fs/promises');
    const root = resolve(here, 'features');
    const hits: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true });
      await Promise.all(
        entries.map(async (entry) => {
          const path = resolve(dir, entry.name);
          if (entry.isDirectory()) await walk(path);
          else if (/\.tsx?$/.test(entry.name)) {
            if ((await readFile(path, 'utf8')).includes('className="screen-scroll')) {
              hits.push(path.replace(/\\/g, '/').split('/features/')[1] ?? path);
            }
          }
        }),
      );
    };
    await walk(root);
    // Performance: the detail beside the rail, a pane in all but name.
    // Dashboard: only its loading skeleton.
    expect(hits.sort()).toEqual([
      'dashboard/DashboardScreen.tsx',
      'performance/PerformanceScreen.tsx',
    ]);
  }, 60_000);
});

describe('Windows Contrast themes', () => {
  // A11Y-2: forced colours repaint fills as Canvas and drop box-shadow, which
  // is all that marked a selected row, the active nav item, a meter's level
  // and an "on" switch; the page title was transparent text over a gradient.
  function forcedBlocks(css: string): string {
    const marker = '@media (forced-colors: active)';
    const parts: string[] = [];
    let at = css.indexOf(marker);
    while (at >= 0) {
      let depth = 0;
      let end = css.length - 1;
      for (let i = css.indexOf('{', at); i < css.length; i++) {
        if (css[i] === '{') depth++;
        else if (css[i] === '}' && --depth === 0) {
          end = i;
          break;
        }
      }
      parts.push(css.slice(at, end + 1));
      at = css.indexOf(marker, end);
    }
    return parts.join('\n');
  }
  function ruleIn(block: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(block)?.[1] ?? '';
  }

  it('outlines the selected process row and the active nav item in Highlight, since their tint and bar are erased', async () => {
    const block = forcedBlocks(await build([]));
    expect(ruleIn(block, `[role='row'][aria-selected='true']`)).toMatch(
      /outline:\s*2px solid Highlight/,
    );
    expect(ruleIn(block, `nav.shell-chrome [aria-current='page']`)).toMatch(
      /outline:\s*2px solid Highlight/,
    );
  });

  it('paints meter, progress and per-core fills in Highlight with forced-color-adjust none, so a level stays visible', async () => {
    const block = forcedBlocks(await build([]));
    for (const selector of [
      `[role='progressbar'] > div`,
      `.perf-panel [role='img'] .items-end > div`,
    ]) {
      const body = ruleIn(block, selector);
      expect(body, selector).toMatch(/forced-color-adjust:\s*none/);
      expect(body, selector).toMatch(/background:\s*Highlight/);
    }
  });

  it('marks a checked switch and an on segment with a Highlight border', async () => {
    const block = forcedBlocks(await build([]));
    expect(ruleIn(block, `[role='switch'][data-state='checked']`)).toMatch(
      /border:\s*2px solid Highlight/,
    );
    expect(ruleIn(block, `[aria-pressed='true'][data-state='on']`)).toMatch(
      /border:\s*2px solid Highlight/,
    );
  });

  it('gives the gradient page title a real colour, because transparent text over a removed background is invisible', async () => {
    const body = ruleIn(forcedBlocks(await build([])), 'main h2.text-lg');
    expect(body).toMatch(/color:\s*CanvasText/);
    expect(body).toMatch(/background-clip:\s*border-box/);
  });
});

describe('status colours used as text', () => {
  // A11Y-5/6/8: the status fills are too light to read as 11px text on a
  // light surface. Text uses the -text tokens, which brand/contrast-pairs.json
  // proves at >= 4.5:1. A11Y-7: every referenced token must exist.
  const themePath = resolve(here, '../../../packages/ui/src/styles/theme.css');

  it('defines ok/warn/danger text tokens and fg-subtle in both light and dark', async () => {
    const theme = await readFile(themePath, 'utf8');
    for (const token of ['ok-text', 'warn-text', 'danger-text', 'fg-subtle']) {
      expect(tokenValues(theme, `color-${token}`).length, token).toBe(2);
    }
  });

  it('never uses a status fill token as a text colour in the app or the UI kit', async () => {
    const { readdir } = await import('node:fs/promises');
    const fill = /text-\[var\(--color-status-(?:warn|danger|ok)\)\]/;
    const hits: string[] = [];
    // Concurrent per directory: ~400 serial reads timed out at 15 s on the
    // loaded release Verify runner (v1.2.0, run 40700651708).
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true });
      await Promise.all(
        entries.map(async (entry) => {
          const path = resolve(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') await walk(path);
          } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
            if (fill.test(await readFile(path, 'utf8'))) hits.push(path);
          }
        }),
      );
    };
    await walk(here);
    await walk(resolve(here, '../../../packages/ui/src'));
    expect(hits).toEqual([]);
  }, 60_000);

  it('references no colour token the theme does not define', async () => {
    const theme = await readFile(themePath, 'utf8');
    const watchdog = await readFile(resolve(here, 'settings/WatchdogPanel.tsx'), 'utf8');
    expect(watchdog).toContain('--color-danger-text');
    expect(tokenValues(theme, 'color-danger-text').length).toBeGreaterThan(0);
    const explorer = await readFile(resolve(here, 'features/storage/Explorer.tsx'), 'utf8');
    expect(explorer).not.toContain('--color-bg-elevated');
  });

  it('gives the settings tabs the AA accent-text step, not the fill accent', async () => {
    const dialog = await readFile(resolve(here, 'settings/SettingsDialog.tsx'), 'utf8');
    expect(dialog).toContain('data-[state=active]:text-[var(--color-accent-text)]');
    expect(dialog).not.toContain('data-[state=active]:text-[var(--color-accent)]');
  });
});
