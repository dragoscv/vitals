import { describe, expect, it } from 'vitest';

import { describe as describeWidget, describeAll, EMPTY_WIDGET_INPUT } from './describe';
import {
  applyAppearanceToKind,
  defaultPosition,
  duplicateWidget,
  exportWidgets,
  importWidgets,
  MAX_WIDGETS,
  metricsFor,
  parseWidgets,
  resolveScale,
  sameWidget,
  scaleFactor,
} from './model';
import {
  alignToPanels,
  bringOnScreen,
  cascadeSlots,
  createScreenSource,
  GRID_STEP,
  nextCascadePosition,
  positionOnNextScreen,
  readScreens,
  snapToGrid,
  type ScreenRect,
  type WidgetRect,
} from './windows';

const LAPTOP: ScreenRect = { x: 0, y: 0, width: 1920, height: 1080 };
const RIGHT: ScreenRect = { x: 1920, y: 0, width: 1280, height: 1024 };

function aWidget(overrides: Partial<WidgetRect> = {}): WidgetRect {
  return { x: 0, y: 0, width: 280, height: 170, ...overrides };
}

describe('snapping a dragged widget to the grid', () => {
  it('rounds each coordinate to the nearest step', () => {
    expect(snapToGrid({ x: 103, y: 207 })).toEqual({ x: 104, y: 208 });
  });

  it('is idempotent, and answers with the same object the second time', () => {
    const once = snapToGrid({ x: 103, y: 207 });
    const twice = snapToGrid(once);

    expect(twice).toBe(once);
  });

  it('returns a point already on the grid unchanged, so a drag on the grid writes nothing', () => {
    const onGrid = { x: 104, y: 208 };

    expect(snapToGrid(onGrid)).toBe(onGrid);
  });

  it('leaves an unmeasurable coordinate alone rather than inventing the origin', () => {
    const point = { x: Number.NaN, y: 40 };

    expect(snapToGrid(point)).toBe(point);
  });

  it('ignores a step that cannot divide, so a bad caller cannot move anything', () => {
    const point = { x: 103, y: 207 };

    expect(snapToGrid(point, 0)).toBe(point);
    expect(snapToGrid(point, Number.NaN)).toBe(point);
  });

  it('every cascade slot is already on the grid, so a fresh widget never moves on first snap', () => {
    const slots = cascadeSlots();

    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(snapToGrid(slot)).toBe(slot);
    }
  });

  it('the grid divides the cascade origin and step, which is why a fresh widget does not move', () => {
    // The claim the constant rests on: 80 = origin, 28 = step, 4 = gcd.
    expect(defaultPosition(0).x % GRID_STEP).toBe(0);
    expect((defaultPosition(1).x - defaultPosition(0).x) % GRID_STEP).toBe(0);
  });
});

describe('choosing the cascade slot for a new widget', () => {
  it('takes the first slot when nothing is placed', () => {
    expect(nextCascadePosition([])).toEqual({ x: 80, y: 80 });
  });

  it('skips a slot that is already occupied', () => {
    const occupied = [defaultPosition(0), defaultPosition(1)];

    expect(nextCascadePosition(occupied)).toEqual(defaultPosition(2));
  });

  it('survives a removal, which the index-based default does not', () => {
    // Three widgets, the middle one removed, so the list length is two and the
    // index-based default would land the newcomer under the third.
    const occupied = [defaultPosition(0), defaultPosition(2)];
    const position = nextCascadePosition(occupied);

    expect(position).toEqual(defaultPosition(1));
    expect(position).not.toEqual(defaultPosition(occupied.length));
  });

  it('falls back to the index-based default once every slot is taken', () => {
    const occupied = cascadeSlots();
    const position = nextCascadePosition(occupied);

    expect(position).toEqual(snapToGrid(defaultPosition(occupied.length)));
  });

  it('does not run past the wrap, so the slot list is bounded by the cap', () => {
    expect(cascadeSlots().length).toBeLessThanOrEqual(MAX_WIDGETS);
  });
});

describe('bringing a widget back onto a screen', () => {
  it('returns the same object when the widget is already on a screen', () => {
    const widget = aWidget({ x: 40, y: 40 });

    expect(bringOnScreen(widget, [LAPTOP])).toBe(widget);
  });

  it('clamps a widget stored far off every screen back inside one', () => {
    const widget = aWidget({ x: 9000, y: 9000 });

    // 1920 - 280 = 1640; 1080 - 170 = 910.
    expect(bringOnScreen(widget, [LAPTOP])).toEqual({ x: 1640, y: 910 });
  });

  it('clamps a widget hanging off the right edge so its whole rectangle fits', () => {
    const widget = aWidget({ x: 1900, y: 1000 });

    expect(bringOnScreen(widget, [LAPTOP])).toEqual({ x: 1640, y: 910 });
  });

  it('chooses the nearest screen when the corner is off all of them', () => {
    // x = 3300 is past the right screen (ends at 3200); the nearest corner is
    // its right edge, so the widget is clamped to 1920 + 1280 - 280 = 2920.
    const widget = aWidget({ x: 3300, y: 200 });

    expect(bringOnScreen(widget, [LAPTOP, RIGHT])).toEqual({ x: 2920, y: 200 });
  });

  it('pins a widget bigger than the screen to the work area rather than off the edge', () => {
    const screen: ScreenRect = { x: 0, y: 0, width: 100, height: 100 };
    const widget = aWidget({ x: 500, y: 500, width: 240, height: 160 });

    expect(bringOnScreen(widget, [screen])).toEqual({ x: 0, y: 0 });
  });

  it('leaves the widget untouched when no screen could be learned', () => {
    const widget = aWidget({ x: 9000, y: 9000 });

    expect(bringOnScreen(widget, [])).toBe(widget);
  });

  it('moves a widget back onto a screen whose origin is not zero', () => {
    const screen: ScreenRect = { x: -1920, y: 0, width: 1920, height: 1080 };
    const widget = aWidget({ x: -9000, y: -9000 });

    expect(bringOnScreen(widget, [screen])).toEqual({ x: -1920, y: 0 });
  });
});

describe('learning the screens this machine has', () => {
  it('resolves to a list and never rejects, host or no host', async () => {
    const screens = await readScreens();

    expect(Array.isArray(screens)).toBe(true);
    for (const screen of screens) {
      expect(screen.width).toBeGreaterThan(0);
      expect(screen.height).toBeGreaterThan(0);
    }
  });

  it('a screen source answers with what it was given, so a test needs no host', async () => {
    const source = createScreenSource(() => Promise.resolve([LAPTOP]));

    await expect(source.screens()).resolves.toEqual([LAPTOP]);
  });
});

describe('positionOnNextScreen', () => {
  const LEFT: ScreenRect = { x: 0, y: 0, width: 1920, height: 1040 };
  const RIGHT: ScreenRect = { x: 1920, y: 0, width: 1920, height: 1040 };
  const CRAMPED: ScreenRect = { x: 1920, y: 0, width: 200, height: 150 };

  const widget = (x: number, y: number): WidgetRect => ({ x, y, width: 280, height: 170 });

  it('keeps where the widget sat on its screen, relative to the next one', () => {
    expect(positionOnNextScreen(widget(100, 60), [LEFT, RIGHT])).toEqual({ x: 2020, y: 60 });
  });

  it('wraps from the last screen to the first, so the action never dead-ends', () => {
    expect(positionOnNextScreen(widget(2020, 60), [LEFT, RIGHT])).toEqual({ x: 100, y: 60 });
  });

  it('answers null when one screen is all there is, rather than moving it nowhere', () => {
    expect(positionOnNextScreen(widget(100, 60), [LEFT])).toBeNull();
  });

  it('pins a widget too big for the target screen to its corner, not off its edge', () => {
    // The bug this pins: without the "max is behind the origin" branch the
    // clamp would produce a negative offset and the widget would land outside
    // the smaller screen, exactly where the user cannot reach it.
    expect(positionOnNextScreen(widget(100, 60), [LEFT, CRAMPED])).toEqual({ x: 1920, y: 0 });
  });
});

describe('duplicateWidget', () => {
  const one = {
    id: 'w1',
    kind: 'cpu',
    size: 'large',
    style: 'glass',
    layout: 'ring',
    opacity: 0.6,
    alwaysOnTop: false,
    clickThrough: true,
    x: 10,
    y: 20,
    remoteConnectionId: 'peer-7',
  } as const;

  it('keeps everything the user tuned and takes the position it is given', () => {
    const next = duplicateWidget([one], 'w1', { x: 500, y: 400 }, 'copy');
    expect(next).toHaveLength(2);
    expect(next[1]).toEqual({ ...one, id: 'copy', x: 500, y: 400 });
  });

  it('returns the same registry for a widget that is not there', () => {
    // Identity, not equality: the store persists on identity, so a duplicate of
    // a missing widget must be a no-op rather than a write.
    const registry = [one];
    expect(duplicateWidget(registry, 'gone', { x: 0, y: 0 })).toBe(registry);
  });

  it('refuses at the cap rather than building a thirteenth window', () => {
    const full = Array.from({ length: MAX_WIDGETS }, (_, index) => ({
      ...one,
      id: `w${String(index)}`,
    }));
    expect(duplicateWidget(full, 'w0', { x: 0, y: 0 })).toBe(full);
  });
});

describe('a widget name', () => {
  const base = {
    id: 'w1',
    kind: 'cpu',
    title: null,
    size: 'small',
    style: 'plain',
    layout: 'stack',
    opacity: 1,
    alwaysOnTop: true,
    clickThrough: false,
    x: 0,
    y: 0,
    remoteConnectionId: null,
  } as const;

  it('keeps what the user typed and normalises a blank one to no name', () => {
    const parsed = parseWidgets([
      { ...base, title: 'Gaming session' },
      { ...base, id: 'w2', title: '   ' },
    ]);
    expect(parsed[0]?.title).toBe('Gaming session');
    // A hand-edited file holding whitespace must not produce a blank heading,
    // which is why the parser normalises instead of trusting the stored value.
    expect(parsed[1]?.title).toBeNull();
  });

  it('counts as a change, so a rename is written and pushed to the window', () => {
    expect(sameWidget(base, { ...base, title: 'Gaming session' })).toBe(false);
    expect(sameWidget(base, { ...base })).toBe(true);
  });
});

describe('which readings a panel shows', () => {
  it('defaults to the kind own reading, so nothing that existed changes', () => {
    expect(metricsFor('cpu')).toEqual(['cpu']);
    expect(metricsFor('disk')).toEqual(['disk']);
    // The summary kind is the exception: it is not a reading of its own, and a
    // summary of one thing is not a summary.
    expect(metricsFor('overview')).toEqual(['cpu', 'memory']);
  });

  it('drops a metric this build cannot draw and keeps the kind own reading', () => {
    const parsed = parseWidgets([
      { id: 'w1', kind: 'cpu', metrics: ['cpu', 'nonsense'] },
      { id: 'w2', kind: 'cpu', metrics: [] },
      { id: 'w3', kind: 'cpu' },
    ]);
    expect(parsed[0]?.metrics).toEqual(['cpu']);
    // Empty and absent both mean "what the kind always showed": a blank panel
    // is a window the user would have to delete to be rid of.
    expect(parsed[1]?.metrics).toEqual(['cpu']);
    expect(parsed[2]?.metrics).toEqual(['cpu']);
  });

  it('counts a change of readings as a change, so the window follows', () => {
    // Built by the parser rather than hand-written, so the record is complete
    // by construction and this test cannot drift from the interface.
    const [one] = parseWidgets([{ id: 'w1', kind: 'cpu' }]);
    expect(one).toBeDefined();
    expect(sameWidget(one!, { ...one!, metrics: ['cpu', 'memory'] })).toBe(false);
    expect(sameWidget(one!, { ...one!, metrics: ['cpu'] })).toBe(true);
  });
});

describe('describeAll', () => {
  it('returns one metric exactly as it was, heading included', () => {
    // Deep equality, not identity: the description is rebuilt on every render,
    // and this asserts the thing that matters — one metric produces exactly the
    // output it produced before this choice existed.
    expect(describeAll(['cpu'], EMPTY_WIDGET_INPUT, 'en')).toEqual(
      describeWidget('cpu', EMPTY_WIDGET_INPUT, 'en'),
    );
  });

  it('gives every reading a unique id once two metrics are combined', () => {
    // The guarantee that matters: readings are keyed by id downstream, and both
    // disk and thermal emit a reading for temperature. Unprefixed ids would
    // collide the moment a user ticks two metrics.
    const combined = describeAll(['disk', 'thermal'], EMPTY_WIDGET_INPUT, 'en');
    const ids = combined.readings.map((entry) => entry.id);
    expect(ids.length).toBeGreaterThan(1);
    expect(new Set(ids).size).toBe(ids.length);
    expect(combined.titleKey).toBe(describeWidget('disk', EMPTY_WIDGET_INPUT, 'en').titleKey);
  });
});

describe('applyAppearanceToKind', () => {
  const build = () =>
    parseWidgets([
      { id: 'a', kind: 'cpu', size: 'large', style: 'glass', opacity: 0.5 },
      { id: 'b', kind: 'cpu', size: 'small', x: 300, y: 200 },
      { id: 'c', kind: 'disk', size: 'small' },
    ]);

  it('gives the other panels of the kind the look, and leaves their positions alone', () => {
    const registry = build();
    const next = applyAppearanceToKind(registry, 'a');
    const [a, b, c] = next;
    expect(b?.size).toBe('large');
    expect(b?.style).toBe('glass');
    expect(b?.opacity).toBe(0.5);
    // The position is the one thing it must not copy: two panels at the same
    // coordinates are two windows on top of one another.
    expect(b?.x).toBe(300);
    expect(b?.y).toBe(200);
    // And it stops at the kind.
    expect(c?.size).toBe('small');
    expect(a).toEqual(registry[0]);
  });

  it('returns the same registry when nothing would change', () => {
    // Identity, because the store persists on it: a panel with no sibling of
    // its kind must not cause a write.
    const registry = parseWidgets([{ id: 'a', kind: 'cpu' }]);
    expect(applyAppearanceToKind(registry, 'a')).toBe(registry);
  });
});

describe('exporting and importing the arrangement', () => {
  const original = () =>
    parseWidgets([
      { id: 'a', kind: 'cpu', title: 'Work', size: 'large', metrics: ['cpu', 'memory'] },
      { id: 'b', kind: 'disk', x: 640, y: 300 },
    ]);

  it('round-trips: what was exported comes back the same', () => {
    const registry = original();
    // Value equality of the whole list, so a field the export forgot to carry
    // fails here rather than silently disappearing on someone's second machine.
    expect(importWidgets(exportWidgets(registry))).toEqual(registry);
  });

  it('accepts a bare list as well as the envelope', () => {
    // Someone who copied the array out of their own settings file has exported
    // an arrangement by any reasonable reading.
    expect(importWidgets(JSON.stringify(original()))).toEqual(original());
  });

  it('refuses text that is not an arrangement, and a file that holds no panels', () => {
    expect(importWidgets('not json at all')).toBeNull();
    expect(importWidgets('{"widgets": [{"kind": "nonsense"}]}')).toBeNull();
    // The one worth refusing deliberately: importing this would wipe the
    // arrangement the user already had, and a wipe is not recoverable.
    expect(importWidgets('{"version": 1, "widgets": []}')).toBeNull();
    expect(importWidgets('{"version": 1}')).toBeNull();
  });
});

describe('alignToPanels', () => {
  const panel = (x: number, y: number): WidgetRect => ({ x, y, width: 280, height: 170 });

  it('pulls a panel onto a neighbour leading edge when it is close', () => {
    // 4 px away: inside the threshold, so it lands exactly on the edge.
    expect(alignToPanels(panel(104, 300), [panel(100, 40)])).toEqual({ x: 100, y: 300 });
  });

  it('leaves a panel where it is when no neighbour is near', () => {
    // Identity, because the store persists and pushes on identity: a drag far
    // from anything must not schedule either.
    const rect = panel(400, 300);
    expect(alignToPanels(rect, [panel(100, 40)])).toBe(rect);
  });

  it('snaps to the nearer of two candidates rather than the first one found', () => {
    // Left edges at 100 and 104 with the panel at 106: the second is 2 px away
    // and the first is 6, and both are inside the threshold.
    expect(alignToPanels(panel(106, 300), [panel(100, 40), panel(104, 900)])).toEqual({
      x: 104,
      y: 300,
    });
  });

  it('lines up a centre with a centre, which is what a small panel in a large column needs', () => {
    // The neighbour is wider, so its centre is at 240 while its left edge is at
    // 100: a panel whose centre is 3 px from 240 moves by 3, not by 137.
    const wide: WidgetRect = { x: 100, y: 40, width: 280, height: 170 };
    const small: WidgetRect = { x: 100, y: 400, width: 130, height: 90 };
    // small centre = 165; wide centre = 240; the panel's centre at 243 is 3 away.
    expect(alignToPanels({ x: 178, y: 400, width: 130, height: 90 }, [wide, small])).toEqual({
      x: 175,
      y: 400,
    });
  });

  it('does nothing at all with no neighbours, and never throws on a nonsense rect', () => {
    const rect: WidgetRect = { x: Number.NaN, y: 40, width: 280, height: 170 };
    expect(alignToPanels(rect, [])).toBe(rect);
    // A NaN coordinate is unmeasured, not zero: it must survive untouched
    // rather than be pulled to a neighbour that happens to be near zero.
    expect(alignToPanels(rect, [panel(0, 40)]).x).toBeNaN();
  });
});

describe('a panel colour', () => {
  it('is kept when it names a tone this build draws, and dropped when it does not', () => {
    const parsed = parseWidgets([
      { id: 'a', kind: 'cpu', tone: 'thermal' },
      { id: 'b', kind: 'cpu', tone: 'chartreuse' },
      { id: 'c', kind: 'cpu' },
    ]);
    expect(parsed[0]?.tone).toBe('thermal');
    // An unknown tone falls back to each reading keeping its own colour, which
    // is information rather than a missing setting.
    expect(parsed[1]?.tone).toBeNull();
    expect(parsed[2]?.tone).toBeNull();
  });

  it('counts as a change, so choosing one reaches the window', () => {
    const [one] = parseWidgets([{ id: 'a', kind: 'cpu' }]);
    expect(one).toBeDefined();
    expect(sameWidget(one!, { ...one!, tone: 'neutral' })).toBe(false);
    expect(sameWidget(one!, { ...one!, tone: null })).toBe(true);
  });
});

describe('how large the inside of a panel is drawn', () => {
  it('defaults to normal, and is exactly a multiplier of one there', () => {
    const [one] = parseWidgets([{ id: 'a', kind: 'cpu' }]);
    expect(one).toBeDefined();
    expect(resolveScale(one!)).toBe('normal');
    // The number that makes "nothing changes at the default" true.
    expect(scaleFactor('normal')).toBe(1);
    expect(scaleFactor('compact')).toBeLessThan(1);
    expect(scaleFactor('roomy')).toBeGreaterThan(1);
  });

  it('drops a step this build cannot draw rather than scaling by nothing', () => {
    const parsed = parseWidgets([
      { id: 'a', kind: 'cpu', scale: 'enormous' },
      { id: 'b', kind: 'cpu', scale: 'roomy' },
    ]);
    expect(parsed[0]?.scale).toBe('normal');
    expect(parsed[1]?.scale).toBe('roomy');
  });

  it('counts as a change, so the window follows', () => {
    const [one] = parseWidgets([{ id: 'a', kind: 'cpu', scale: 'compact' }]);
    expect(one).toBeDefined();
    expect(sameWidget(one!, { ...one!, scale: 'roomy' })).toBe(false);
    // An absent field and an explicit normal are the same panel: a store that
    // compared them would write and push on every render.
    expect(sameWidget(one!, { ...one!, scale: 'compact' })).toBe(true);
  });
});

describe('hiding one panel', () => {
  it('is off by default, so a record written before it existed stays visible', () => {
    const [one] = parseWidgets([{ id: 'a', kind: 'cpu' }]);
    expect(one?.hidden).toBe(false);
    // Only a literal true hides one: a hand-edited file holding "false", 0 or a
    // nonsense value must not make a panel disappear.
    const [odd] = parseWidgets([{ id: 'b', kind: 'cpu', hidden: 'yes' }]);
    expect(odd?.hidden).toBe(false);
  });

  it('keeps the widget itself, which is the whole difference from closing it', () => {
    const parsed = parseWidgets([
      { id: 'a', kind: 'cpu', hidden: true, title: 'Work', x: 640, y: 300 },
    ]);
    // Everything is still there: a hidden panel is put away, not thrown away.
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ title: 'Work', x: 640, y: 300, hidden: true });
  });

  it('counts as a change, so the window is actually closed and reopened', () => {
    const [one] = parseWidgets([{ id: 'a', kind: 'cpu' }]);
    expect(one).toBeDefined();
    expect(sameWidget(one!, { ...one!, hidden: true })).toBe(false);
    expect(sameWidget(one!, { ...one!, hidden: false })).toBe(true);
  });
});
