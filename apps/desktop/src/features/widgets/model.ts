/**
 * The widget overlay's configuration model.
 *
 * A widget is a small always-on-top window showing one reading. The user may
 * place several, each with its own content, size, look and position, so the
 * persisted shape is a list of these records — one per window.
 *
 * This module is pure: no React, no Tauri, no DOM. That is deliberate. The
 * rules that decide what a widget *is* — which kinds exist, how big a "large
 * CPU" widget is, what happens when the stored JSON is nonsense — are the
 * rules most likely to be wrong and the cheapest to test, so they live
 * somewhere a unit test can reach them without a window.
 *
 * The matching Rust struct is `WidgetSpec` in
 * `apps/desktop/src-tauri/src/widgets.rs`. It carries exactly the fields the
 * window host needs (geometry and the two window flags) plus the content
 * fields it hands back to the overlay; `widget_spec_matches_the_frontend`
 * there pins the field names so the two cannot drift silently.
 */

/** What a widget shows. */
export const widgetKinds = ['cpu', 'memory', 'disk', 'network', 'thermal', 'overview'] as const;
export type WidgetKind = (typeof widgetKinds)[number];

/**
 * How large the inside of a panel is drawn.
 *
 * Three named steps rather than a number, and the reason is the one the widget
 * catalogue already gives for its sizes: a free number invites a panel whose
 * text no longer fits the window the host built for it, and the window is sized
 * from `geometryFor`, which knows nothing about type.
 */
export const widgetScales = ['compact', 'normal', 'roomy'] as const;
export type WidgetScale = (typeof widgetScales)[number];

export function isWidgetScale(value: unknown): value is WidgetScale {
  return typeof value === 'string' && (widgetScales as readonly string[]).includes(value);
}

/**
 * The multiplier a step applies to the panel's base type size.
 *
 * Modest on purpose: the panel is placed in a window whose size is fixed by the
 * host, so a large multiplier would push text out of a box nothing can enlarge.
 * `roomy` is +15 % and `compact` -10 %, which is the range that fits the same
 * window at every size step and layout.
 */
export function scaleFactor(scale: WidgetScale): number {
  if (scale === 'compact') return 0.9;
  if (scale === 'roomy') return 1.15;
  return 1;
}

/**
 * The colours a panel may be drawn in.
 *
 * Not a new palette: these are the chart tokens the readings already use, so a
 * panel repainted onto another one cannot land on a colour that has not been
 * checked for contrast in both themes (the `--color-chart-*` set is what
 * `packages/ui`'s contrast pairs cover).
 */
export const widgetTones = [
  'cpu',
  'memory',
  'gpu',
  'disk',
  'network',
  'thermal',
  'neutral',
] as const;
export type WidgetTone = (typeof widgetTones)[number];

export function isWidgetTone(value: unknown): value is WidgetTone {
  return typeof value === 'string' && (widgetTones as readonly string[]).includes(value);
}

/**
 * The metrics a panel can be asked to show.
 *
 * The kinds a widget can be, minus `overview`: that one is already a summary of
 * others rather than a reading of its own. Kept as its own vocabulary because
 * the two answer different questions — the kind says what a row is called and
 * which layouts make sense, the metrics say what the panel actually prints, and
 * a user who wants CPU and memory in one panel is not asking for a new kind.
 */
export const widgetMetrics = ['cpu', 'memory', 'disk', 'network', 'thermal'] as const;
export type WidgetMetric = (typeof widgetMetrics)[number];

export function isWidgetMetric(value: unknown): value is WidgetMetric {
  return typeof value === 'string' && (widgetMetrics as readonly string[]).includes(value);
}

/**
 * What a widget shows when the user has not chosen.
 *
 * The kind's own reading, so every widget that existed before this choice did
 * look exactly as it did; a summary kind opens with the two readings a summary
 * is for.
 */
export function metricsFor(kind: WidgetKind): readonly WidgetMetric[] {
  if (kind === 'overview') return ['cpu', 'memory'];
  return isWidgetMetric(kind) ? [kind] : ['cpu'];
}

/** The metrics a widget shows, explicitly or from its kind. */
export function resolveMetrics(widget: WidgetInstance): readonly WidgetMetric[] {
  return widget.metrics ?? metricsFor(widget.kind);
}

/** How much of it fits on screen. */
export const widgetSizes = ['small', 'medium', 'large'] as const;
export type WidgetSize = (typeof widgetSizes)[number];

/**
 * The panel's look.
 *
 * `plain` is a nearly opaque panel that reads over anything; `glass` is
 * lighter with a hairline edge, meant for someone who wants the desktop to
 * show through. Both avoid `backdrop-filter`: on a transparent Windows
 * webview it is expensive and renders differently over a full-screen game,
 * which is exactly where an overlay earns its keep (see `hud.rs`).
 */
export const widgetStyles = ['plain', 'glass'] as const;
export type WidgetStyle = (typeof widgetStyles)[number];

/** How the readings are arranged inside the panel. */
export const widgetLayouts = ['stack', 'split', 'ring'] as const;
export type WidgetLayout = (typeof widgetLayouts)[number];

/**
 * One placed widget, as persisted.
 *
 * Deliberately does NOT carry pixel dimensions: those follow from `size`, and
 * storing them would let a record disagree with the size the user picked after
 * a future change to the table. `geometryFor` derives them at the moment the
 * window is created.
 */
export interface WidgetInstance {
  readonly id: string;
  readonly kind: WidgetKind;
  /**
   * What the user calls this widget, or `null` for the kind's own name.
   *
   * The kind is a fixed vocabulary, so two CPU widgets are indistinguishable in
   * a list of rows; this is how someone tells "CPU" from "CPU, gaming session"
   * once they have several. An empty string is normalised to `null` on read, so
   * a hand-edited file holding `""` does not produce a blank heading.
   *
   * Optional in the type, and always written by `parseWidgets` and `addWidget`:
   * every row this app produces has the key, while a hand-built record — a
   * fixture, a row stored by an older build — may simply not mention it, and
   * "absent" and "no name" mean the same thing to every reader.
   */
  readonly title?: string | null;
  /**
   * The readings the panel prints, in the order the user put them.
   *
   * Optional in the type for the same reason as `title`, and normalised on
   * read: a record written before this choice existed shows what its kind
   * always showed, rather than an empty panel. An unknown metric is dropped
   * rather than rendered as a blank row.
   */
  readonly metrics?: readonly WidgetMetric[];
  /**
   * The colour every reading in this panel is drawn in, or `null` to let each
   * reading keep its own.
   *
   * The default matters: a CPU panel shows its percentage in the CPU colour and
   * its temperature in the thermal one, and that is information. An override is
   * for someone who wants a panel to be one colour at a glance, which is why
   * `null` and not a stored `'cpu'` is what "leave it alone" means here.
   */
  readonly tone?: WidgetTone | null;
  /**
   * Hidden from the screen but kept in the arrangement.
   *
   * The difference that matters: closing a widget removes it from the registry
   * and its settings with it, so "put this away for now" and "throw this away"
   * would be the same gesture. Hidden keeps everything — position, readings,
   * colour — and only stops the window from existing, which is what the
   * right-click menu's hide is meant to do.
   */
  readonly hidden?: boolean;
  /**
   * How large the text and spacing inside the panel are drawn.
   *
   * Optional for the same reason as the fields above, and normalised on read:
   * a record written before this existed renders at the normal scale.
   */
  readonly scale?: WidgetScale;
  readonly size: WidgetSize;
  readonly style: WidgetStyle;
  readonly layout: WidgetLayout;
  /** Panel opacity, `MIN_OPACITY`..1. Below that the numbers stop reading. */
  readonly opacity: number;
  readonly alwaysOnTop: boolean;
  readonly clickThrough: boolean;
  /** Logical screen coordinates of the window's top-left corner. */
  readonly x: number;
  readonly y: number;
  /**
   * The other machine whose readings this widget shows, or `null` for this
   * one.
   *
   * A machine's identity, not its address: the address and its token live in
   * the remote registry (`remote.ts`), so moving a pairing to a new port does
   * not rewrite every widget that watches it. A widget whose machine is gone
   * from that registry keeps its record and shows an honest "unreachable"
   * rather than silently falling back to this machine, which would be a widget
   * confidently showing the wrong computer's numbers.
   */
  readonly remoteConnectionId: string | null;
}

/** The list of placed widgets, as persisted. */
export type WidgetRegistry = readonly WidgetInstance[];

/** Opacity floor. A panel lighter than this is unreadable over a bright desktop. */
export const MIN_OPACITY = 0.25;

/**
 * How many widgets one machine may place.
 *
 * Each one is a separate webview process, so this is a real resource budget
 * rather than an arbitrary round number: a dozen widgets is already a dozen
 * renderers sitting on top of whatever is running underneath. The cap is
 * enforced on load as well as on add, so a hand-edited settings file cannot
 * smuggle past it.
 */
export const MAX_WIDGETS = 12;

/** Logical size of the window, in CSS pixels, for a given size step. */
const GEOMETRY: Record<WidgetSize, { readonly width: number; readonly height: number }> = {
  small: { width: 190, height: 120 },
  medium: { width: 280, height: 170 },
  large: { width: 400, height: 260 },
};

/** The window size for a size step. */
export function geometryFor(size: WidgetSize): { readonly width: number; readonly height: number } {
  return GEOMETRY[size];
}

/**
 * Where a new widget goes when the user has not moved it yet.
 *
 * A cascade rather than dead centre: several widgets stacked on the same spot
 * would look like one, and the first thing the user would have to do is drag
 * them apart. Wraps after eight steps so the tenth widget is still on screen.
 */
export const CASCADE_STEP = 28;
const CASCADE_WRAP = 8;
const CASCADE_ORIGIN = { x: 80, y: 80 };

export function defaultPosition(index: number): { readonly x: number; readonly y: number } {
  const step = index % CASCADE_WRAP;
  return { x: CASCADE_ORIGIN.x + step * CASCADE_STEP, y: CASCADE_ORIGIN.y + step * CASCADE_STEP };
}

/**
 * The layout a kind gets before the user picks one.
 *
 * CPU is a percentage with a trace, so the ring reads best at a glance;
 * everything else opens as rows. This is a default, never a restriction — the
 * user may choose any layout the kind offers (`layoutsFor`).
 */
export function defaultLayoutFor(kind: WidgetKind): WidgetLayout {
  return kind === 'cpu' ? 'ring' : 'stack';
}

/**
 * The layouts offered for a kind.
 *
 * Not every arrangement suits every reading: a ring gauge needs one number
 * that reads 0–100, so a widget whose content is three byte counters offers
 * the two row layouts and not the ring. Offering a layout that renders an
 * empty gauge is how a settings screen teaches people it cannot be trusted.
 */
export function layoutsFor(kind: WidgetKind): readonly WidgetLayout[] {
  return kind === 'cpu' || kind === 'memory' ? ['ring', 'stack', 'split'] : ['stack', 'split'];
}

/** Whether a layout is meaningful for a kind. */
export function layoutFits(kind: WidgetKind, layout: WidgetLayout): boolean {
  return layoutsFor(kind).includes(layout);
}

/** Clamps an opacity into the readable range. */
export function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(MIN_OPACITY, value));
}

/**
 * Whether the animation should run.
 *
 * One place decides, so no component has to remember: reduced motion means
 * instant state changes, everywhere, including the morph between a widget's
 * compact and expanded forms.
 */
export function shouldAnimate(reducedMotion: boolean): boolean {
  return !reducedMotion;
}

/** A counter that makes generated ids unique within a session. */
let counter = 0;

/**
 * A fresh identifier.
 *
 * Not a UUID: the id becomes part of the window label (`widget-<id>`), which
 * Tauri requires to be a stable, URL-safe string, and a short one keeps the
 * label readable in the logs when a window misbehaves. Uniqueness within one
 * machine's registry is all that is needed, and the timestamp plus a counter
 * gives that even if two are created in the same millisecond.
 */
export function newWidgetId(now: number = Date.now()): string {
  counter += 1;
  return `w${now.toString(36)}${counter.toString(36)}`;
}

/**
 * Adds a widget of `kind`, placed after whatever is already there.
 *
 * Returns the SAME array when the cap is reached, rather than one the caller
 * has to compare — the store uses identity to decide whether to persist.
 */
export function addWidget(
  registry: WidgetRegistry,
  kind: WidgetKind,
  id: string = newWidgetId(),
): WidgetRegistry {
  if (registry.length >= MAX_WIDGETS) return registry;
  const position = defaultPosition(registry.length);
  return [
    ...registry,
    {
      id,
      kind,
      title: null,
      metrics: [...metricsFor(kind)],
      tone: null,
      hidden: false,
      scale: 'normal',
      size: 'small',
      style: 'plain',
      layout: defaultLayoutFor(kind),
      opacity: 1,
      alwaysOnTop: true,
      clickThrough: false,
      x: position.x,
      y: position.y,
      remoteConnectionId: null,
    },
  ];
}

/** The scale a widget draws at, explicitly or its default. */
export function resolveScale(widget: WidgetInstance): WidgetScale {
  return widget.scale ?? 'normal';
}

/**
 * A copy of a widget, placed where the caller says.
 *
 * The copy keeps everything the user tuned — size, look, layout, opacity, the
 * two window flags and the machine it watches — because a duplicate that
 * resets those is a widget the user has to configure again. It takes a new id,
 * since the id is the window label, and it is placed by the caller rather than
 * cascaded here: the caller is the one that knows where the user meant to put
 * it.
 *
 * Returns the SAME array for a source that is not in the registry and at the
 * cap, which is what tells the store that nothing changed and nothing needs
 * writing. A duplicate of a widget that is not there would be a row the
 * settings screen could never show.
 */
export function duplicateWidget(
  registry: WidgetRegistry,
  sourceId: string,
  position: { readonly x: number; readonly y: number },
  id: string = newWidgetId(),
): WidgetRegistry {
  if (registry.length >= MAX_WIDGETS) return registry;
  const source = registry.find((widget) => widget.id === sourceId);
  if (source === undefined) return registry;
  return [...registry, { ...source, id, x: position.x, y: position.y }];
}

/**
 * Copies one widget's appearance onto every other widget of its kind.
 *
 * Size, look, layout, opacity and the two window flags: the settings that are
 * about *how* a panel looks rather than what it shows or where it sits. Position
 * is deliberately not among them — two panels of a kind at the same coordinates
 * are two windows on top of each other, and that is the one outcome that would
 * make this action destructive rather than convenient.
 *
 * Returns the SAME registry when there is no other panel of that kind, and when
 * every one of them already looks like the source, so a caller that persists on
 * identity writes nothing.
 */
export function applyAppearanceToKind(registry: WidgetRegistry, sourceId: string): WidgetRegistry {
  const source = registry.find((widget) => widget.id === sourceId);
  if (source === undefined) return registry;

  let changed = false;
  const next = registry.map((widget) => {
    if (widget.id === source.id || widget.kind !== source.kind) return widget;
    if (
      widget.size === source.size &&
      widget.style === source.style &&
      widget.layout === source.layout &&
      widget.opacity === source.opacity &&
      widget.alwaysOnTop === source.alwaysOnTop &&
      widget.clickThrough === source.clickThrough
    ) {
      return widget;
    }
    changed = true;
    return {
      ...widget,
      size: source.size,
      style: source.style,
      layout: source.layout,
      opacity: source.opacity,
      alwaysOnTop: source.alwaysOnTop,
      clickThrough: source.clickThrough,
    };
  });

  return changed ? next : registry;
}

/** Removes a widget by id. Returns the same array when nothing matched. */
export function removeWidget(registry: WidgetRegistry, id: string): WidgetRegistry {
  const next = registry.filter((widget) => widget.id !== id);
  return next.length === registry.length ? registry : next;
}

/**
 * Whether two records describe the same widget.
 *
 * Used to make an update idempotent. The window host applies geometry on every
 * sync, so a store that persisted and pushed an unchanged list would ask the
 * host to move a window the user is dragging — fighting them, one frame behind.
 */
export function sameWidget(a: WidgetInstance, b: WidgetInstance): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.title === b.title &&
    resolveMetrics(a).join(',') === resolveMetrics(b).join(',') &&
    (a.tone ?? null) === (b.tone ?? null) &&
    (a.hidden ?? false) === (b.hidden ?? false) &&
    // Through the resolver, so an absent field and an explicit 'normal' are the
    // same panel and a store that compares them does not write on every render.
    resolveScale(a) === resolveScale(b) &&
    a.size === b.size &&
    a.style === b.style &&
    a.layout === b.layout &&
    a.opacity === b.opacity &&
    a.alwaysOnTop === b.alwaysOnTop &&
    a.clickThrough === b.clickThrough &&
    a.x === b.x &&
    a.y === b.y &&
    a.remoteConnectionId === b.remoteConnectionId
  );
}

/**
 * Whether a widget shows another machine.
 *
 * Named once so no renderer has to remember that "no machine" is `null` rather
 * than an empty string: a record parsed from a hand-edited file could hold
 * either, and `parseWidgets` normalises the empty one away.
 */
export function isRemoteWidget(widget: WidgetInstance): boolean {
  return widget.remoteConnectionId !== null;
}

/** Whether two registries are identical, in order and content. */
export function sameRegistry(a: WidgetRegistry, b: WidgetRegistry): boolean {
  return (
    a.length === b.length &&
    a.every((widget, index) => {
      const other = b[index];
      return other !== undefined && sameWidget(widget, other);
    })
  );
}

/**
 * Applies a change to one widget.
 *
 * A patch cannot change `id` or `kind`: the first is the window's identity and
 * the second would silently repoint a placed widget at different content,
 * which reads as the widget having lost its configuration. Changing content is
 * a remove-and-add, and the settings screen presents it that way.
 *
 * Returns the same array when the change is a no-op, so an idempotent caller
 * does not trigger a persist.
 */
export function updateWidget(
  registry: WidgetRegistry,
  id: string,
  patch: Partial<Omit<WidgetInstance, 'id' | 'kind'>>,
): WidgetRegistry {
  let changed = false;
  const next = registry.map((widget) => {
    if (widget.id !== id) return widget;
    const merged: WidgetInstance = { ...widget, ...patch };
    // Keep a layout the kind can actually draw. A kind given a layout it does
    // not offer would render an empty panel; falling back is better than
    // dropping the widget, which would look like the edit failed.
    const resolved: WidgetInstance =
      merged.layout !== undefined && layoutFits(widget.kind, merged.layout)
        ? merged
        : { ...merged, layout: defaultLayoutFor(widget.kind) };
    const clamped: WidgetInstance = { ...resolved, opacity: clampOpacity(resolved.opacity) };
    if (sameWidget(widget, clamped)) return widget;
    changed = true;
    return clamped;
  });
  return changed ? next : registry;
}

/* ------------------------------------------------------------------ */
/* Parsing                                                             */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asMember<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asCoordinate(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A stored machine id, or `null` for anything that is not a usable one. */
function asConnectionId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The version an exported arrangement carries.
 *
 * Written so a future build can tell how a file was written. Nothing reads it
 * for behaviour yet, and that is deliberate: `parseWidgets` is already lenient,
 * so an old file keeps working, and a version check that refuses would turn a
 * compatible file into a lost one.
 */
export const WIDGET_EXPORT_VERSION = 1;

/**
 * The arrangement, as a file or a clipboard's worth of text.
 *
 * Pretty-printed on purpose: this is a document a person may open, edit and
 * hand to someone else, and a single line of JSON is one nobody can read.
 */
export function exportWidgets(registry: WidgetRegistry): string {
  return `${JSON.stringify({ version: WIDGET_EXPORT_VERSION, widgets: registry }, null, 2)}\n`;
}

/**
 * An arrangement read back from text, or `null` when there is not one there.
 *
 * Accepts both what `exportWidgets` writes and a bare array, because a user who
 * copied the list out of their own settings file has exported an arrangement by
 * any reasonable reading, and being told their file is the wrong shape would be
 * pedantry rather than safety.
 *
 * `null` for text that yields no widgets at all, including valid JSON that is
 * empty. That is the one case worth refusing: importing it would silently wipe
 * the arrangement the user already had, and a wipe is not a recoverable mistake.
 * A file that parses into an empty list is far likelier to be the wrong file
 * than an instruction to delete everything.
 */
export function importWidgets(text: string): WidgetRegistry | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const payload = Array.isArray(parsed) ? parsed : (asRecord(parsed)?.['widgets'] ?? null);
  if (payload === null) return null;

  const widgets = parseWidgets(payload);
  return widgets.length === 0 ? null : widgets;
}

/**
 * Reads a persisted registry, keeping every widget that can be drawn.
 *
 * Lenient about the things a person would not expect to lose a widget over —
 * an opacity outside the range, a size added by a newer version, a missing
 * position — and strict about the things that make a record meaningless: a
 * kind this build cannot render, or an empty or duplicated id, which would
 * mean two windows claiming the same label.
 *
 * A hand-edited or half-written settings file is the realistic input here, so
 * "recover as much as possible" beats "reject the whole list".
 */
export function parseWidgets(value: unknown): WidgetRegistry {
  if (!Array.isArray(value)) return [];

  const seen = new Set<string>();
  const widgets: WidgetInstance[] = [];

  for (const entry of value) {
    if (widgets.length >= MAX_WIDGETS) break;
    const record = asRecord(entry);
    if (record === null) continue;

    const id = typeof record['id'] === 'string' ? record['id'].trim() : '';
    if (id === '' || seen.has(id)) continue;

    const kind = asMember(record['kind'], widgetKinds);
    if (kind === null) continue;

    seen.add(id);
    const index = widgets.length;
    const position = defaultPosition(index);
    const size = asMember(record['size'], widgetSizes) ?? 'small';
    const style = asMember(record['style'], widgetStyles) ?? 'plain';
    const storedLayout = asMember(record['layout'], widgetLayouts);
    const layout =
      storedLayout !== null && layoutFits(kind, storedLayout)
        ? storedLayout
        : defaultLayoutFor(kind);

    widgets.push({
      id,
      kind,
      title:
        typeof record['title'] === 'string' && record['title'].trim() !== ''
          ? record['title'].trim()
          : null,
      // Unknown metrics are dropped and an empty list falls back to the kind's
      // own: a blank panel is a worse answer than the reading the kind implies.
      tone: isWidgetTone(record['tone']) ? record['tone'] : null,
      // Absent and `false` mean the same thing, so a record written before this
      // existed stays visible rather than disappearing on the next load.
      hidden: record['hidden'] === true,
      scale: isWidgetScale(record['scale']) ? record['scale'] : 'normal',
      metrics: ((): readonly WidgetMetric[] => {
        const stored = record['metrics'];
        if (!Array.isArray(stored)) return metricsFor(kind);
        const kept = stored.filter(isWidgetMetric);
        return kept.length === 0 ? metricsFor(kind) : kept;
      })(),
      size,
      style,
      layout,
      opacity: clampOpacity(typeof record['opacity'] === 'number' ? record['opacity'] : 1),
      alwaysOnTop: asBoolean(record['alwaysOnTop'], true),
      clickThrough: asBoolean(record['clickThrough'], false),
      x: asCoordinate(record['x'], position.x),
      y: asCoordinate(record['y'], position.y),
      // Trimmed and dropped when empty: `""` would be a machine id that
      // matches nothing and reads as "remote but unknown", which is a worse
      // lie than "this machine".
      remoteConnectionId: asConnectionId(record['remoteConnectionId']),
    });
  }

  return widgets;
}

/* ------------------------------------------------------------------ */
/* Window spec                                                         */
/* ------------------------------------------------------------------ */

/**
 * What the window host is told for one widget.
 *
 * The same fields as a `WidgetInstance` plus the geometry the host needs to
 * size the window. The host deliberately does not carry the size table: if it
 * did, changing a widget's dimensions would mean editing Rust and TypeScript
 * in step, and a mismatch would be a subtly wrong window rather than a
 * compile error.
 */
export interface WidgetWindowSpec extends WidgetInstance {
  readonly width: number;
  readonly height: number;
}

/** Adds the resolved geometry to a widget for the window host. */
export function toWindowSpec(widget: WidgetInstance): WidgetWindowSpec {
  const { width, height } = geometryFor(widget.size);
  return { ...widget, width, height };
}

/** The window label for a widget. Must match `label_for` in `widgets.rs`. */
export const WIDGET_LABEL_PREFIX = 'widget-';

export function widgetLabel(id: string): string {
  return `${WIDGET_LABEL_PREFIX}${id}`;
}

/** Recovers the widget id from a window label, or `null` for any other window. */
export function widgetIdFromLabel(label: string): string | null {
  if (!label.startsWith(WIDGET_LABEL_PREFIX)) return null;
  const id = label.slice(WIDGET_LABEL_PREFIX.length);
  return id === '' ? null : id;
}
