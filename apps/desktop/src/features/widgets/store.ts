/**
 * The widget registry, persisted and mirrored into real windows.
 *
 * Two debounced writers, and the split matters. The disk write is 250 ms —
 * the same interval the dashboard layout uses — because a drag emits a
 * position change per pointer move and each save is an open, serialise and
 * fsync. The push to Rust is faster (120 ms) so the window follows the setting
 * without a visible lag, and it is cheap despite the frequency: the backend
 * compares the incoming spec against the window it already has and returns
 * early when only the position moved, which is the case for every tick of a
 * drag. That comparison is why this can re-send the whole list rather than
 * track a dirty subset.
 *
 * The list is never pruned from the sync answer. A widget window the backend
 * refused to build and one the user closed are indistinguishable in a list of
 * ids, so treating a missing id as "delete it" would let one unbuildable spec
 * — a window-manager refusal, a display that went away — silently delete the
 * user's configuration. Closure arrives as its own event, with a reason.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { reportToLog } from '@/lib/logToFile';
import { createKeyedBackend, type KeyedBackend } from '@/settings/persistence';

import {
  addWidget,
  applyAppearanceToKind,
  CASCADE_STEP,
  exportWidgets,
  importWidgets,
  duplicateWidget,
  geometryFor,
  newWidgetId,
  parseWidgets,
  removeWidget,
  sameRegistry,
  toWindowSpec,
  updateWidget,
  type WidgetInstance,
  type WidgetKind,
  type WidgetRegistry,
} from './model';
import {
  alignToPanels,
  bringOnScreen,
  createScreenSource,
  nextCascadePosition,
  positionOnNextScreen,
  snapToGrid,
  tauriWidgetBridge,
  type ScreenSource,
  type WidgetBridge,
} from './windows';

const KEY = 'widgets';
const WRITE_DEBOUNCE_MS = 250;
const SYNC_DEBOUNCE_MS = 120;

export interface WidgetController {
  readonly widgets: WidgetRegistry;
  /** False until the stored list has been read; the screen shows a skeleton. */
  readonly hydrated: boolean;
  /** The ids the host reports as on screen, for the screen's "open" marks. */
  readonly open: readonly string[];
  /** A widget added from a string id, so a test can name it and a cascade is deterministic. */
  add: (kind: WidgetKind, id?: string) => void;
  remove: (id: string) => void;
  update: (id: string, patch: Partial<Omit<WidgetInstance, 'id' | 'kind'>>) => void;
  /**
   * Brings every widget back onto a screen, for the case where the monitor a
   * widget lived on has gone. A no-op — no write, no push — when they are all
   * already reachable, or when no screen could be learned at all.
   */
  bringAllOnScreen: () => void;
  /** Copies a widget onto its next screen, keeping everything the user tuned. */
  duplicate: (id: string) => void;
  /** Gives every other panel of this kind this one's size, look and flags. */
  applyToKind: (id: string) => void;
  /** The arrangement as text a person can keep, or hand to another machine. */
  exportAll: () => string;
  /**
   * Replaces the whole arrangement from text.
   *
   * Answers whether the text was usable, so the caller can say the load failed
   * instead of appearing to succeed while the list stays exactly as it was.
   */
  importAll: (text: string) => boolean;
  /** Whether every panel is currently hidden rather than closed. */
  hidden: boolean;
  /**
   * Hides every panel or brings them all back, without deleting anything.
   *
   * Hiding pushes an empty window list and leaves the registry untouched, so
   * showing them again is the same effect running with the real list.
   */
  toggleHidden: () => void;
  reset: () => void;
}

export interface WidgetStoreOptions {
  readonly backend?: KeyedBackend;
  readonly bridge?: WidgetBridge;
  /** Where a widget may be brought back to; injected so a test needs no host. */
  readonly screens?: ScreenSource;
}

export function useWidgets(options: WidgetStoreOptions = {}): WidgetController {
  const {
    backend = createKeyedBackend(KEY),
    bridge = tauriWidgetBridge,
    screens = createScreenSource(),
  } = options;

  const [widgets, setWidgets] = useState<WidgetRegistry>([]);
  const [hydrated, setHydrated] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState<readonly string[]>([]);
  // Not persisted, and deliberately: this is the panic button — a panel over a
  // full-screen game, or a shared screen — and a state that survived a restart
  // would leave someone wondering where their overlay went.

  // Both defaults allocate (or are module constants), and a caller may pass a
  // fresh object literal, so neither can be a dependency. The refs are stable
  // and the effects read `.current` when they need it.
  const backendRef = useRef(backend);
  const bridgeRef = useRef(bridge);
  const screensRef = useRef(screens);
  // The list as of the last render, for the one caller that needs to read it
  // without being a render: exporting.
  const widgetsRef = useRef<WidgetRegistry>(widgets);
  widgetsRef.current = widgets;
  useEffect(() => {
    backendRef.current = backend;
    bridgeRef.current = bridge;
    screensRef.current = screens;
  });

  useEffect(() => {
    let cancelled = false;

    void backendRef.current
      .load()
      .then((raw) => {
        if (cancelled) return;
        setWidgets(parseWidgets(raw));
      })
      .catch((error: unknown) => {
        // Defaults, never a throw: a corrupt file must not stop the app from
        // opening, which would turn a cosmetic problem into a broken product.
        reportToLog('warn', error, 'widgets');
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [backendRef]);

  useEffect(() => {
    if (!hydrated) return;

    const timer = setTimeout(() => {
      void backendRef.current.save(widgets).catch((error: unknown) => {
        reportToLog('warn', error, 'widgets');
      });
    }, WRITE_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [widgets, hydrated, backendRef]);

  useEffect(() => {
    if (!hydrated) return;

    // Hidden is a push of an empty list rather than a flag the host has to
    // learn: the registry stays exactly as it is, so showing them again is this
    // effect running with the real list. That is also why hiding cannot lose an
    // arrangement — nothing about the widgets is written, only what is on screen.
    //
    // A panel the user hid on its own is filtered out the same way, and for the
    // same reason: the window is what goes away, not the widget.
    const specs = hidden
      ? []
      : widgets.filter((widget) => widget.hidden !== true).map(toWindowSpec);

    // A burst of edits — a drag reporting a position per frame — collapses to
    // one push, because each run of this effect cancels the previous timer.
    const timer = setTimeout(() => {
      void bridgeRef.current
        .sync(specs)
        .then((live) => {
          setOpen(live);
          const wanted = new Set(specs.map((spec) => spec.id));
          const missing = live.filter((id) => !wanted.has(id));
          if (missing.length > 0) {
            // Not an error to act on — the ids that failed are already logged by
            // the backend — but a list that disagrees with the screen forever in
            // silence is exactly the bug nobody reports.
            reportToLog(
              'warn',
              new Error(`widget windows refused: ${missing.join(', ')}`),
              'widgets',
            );
          }
        })
        .catch((error: unknown) => {
          // `sync` never rejects; this is the belt to its braces, because a
          // window that silently never appears is invisible otherwise.
          reportToLog('warn', error, 'widgets');
        });
    }, SYNC_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [widgets, hidden, hydrated, bridgeRef]);

  // The window host is the authority on where a window is: it is the side that
  // sees the drag. Applying its report here keeps the stored position the one
  // the user last chose, so a restart does not undo the move.
  useEffect(() => {
    if (!hydrated) return;
    return bridgeRef.current.onMoved((move) => {
      // Snapped on the way in, so the stored position is one two widgets can
      // share a row on rather than the raw pointer coordinate. When the snap
      // changes nothing — the common case for every tick after the first, and
      // for a drag that ended on the grid — `updateWidget` answers with the
      // SAME array, React bails out, and neither the debounced write nor the
      // debounced push is scheduled. That is what keeps a slow drag from
      // writing the file once per frame.
      setWidgets((current) => {
        const snapped = snapToGrid({ x: move.x, y: move.y });
        const { width, height } = geometryFor(
          current.find((widget) => widget.id === move.id)?.size ?? 'small',
        );
        // Then onto a neighbour's edge or centre line, when one is near. The
        // moved panel is left out of the candidates: aligning it to itself
        // would pin it where it is and the drag would never move it.
        const eased = alignToPanels(
          { x: snapped.x, y: snapped.y, width, height },
          current
            .filter((widget) => widget.id !== move.id)
            .map((widget) => {
              const size = geometryFor(widget.size);
              return { x: widget.x, y: widget.y, ...size };
            }),
        );
        return updateWidget(current, move.id, { x: eased.x, y: eased.y });
      });
    });
  }, [hydrated, bridgeRef]);

  // Closed from inside the widget, the only way a widget can be closed without
  // the settings screen being open. Its own event rather than a missing id in a
  // sync answer — see the module note.
  useEffect(() => {
    if (!hydrated) return;
    return bridgeRef.current.onClosed(({ id }) => {
      setWidgets((current) => removeWidget(current, id));
    });
  }, [hydrated, bridgeRef]);

  // A flag flipped from the widget's own toolbar. Without this the settings
  // screen would show a pin as off after the user turned it on in the widget.
  useEffect(() => {
    if (!hydrated) return;
    return bridgeRef.current.onChanged((spec) => {
      // Snapped here too, for the same reason as a move: this is the other
      // path a position reported by the host can enter through, and a widget
      // that reached the grid by dragging must not leave it by having a flag
      // flipped. Two entry points, one invariant.
      const snapped = snapToGrid({ x: spec.x, y: spec.y });
      setWidgets((current) =>
        updateWidget(current, spec.id, {
          x: snapped.x,
          y: snapped.y,
          opacity: spec.opacity,
          alwaysOnTop: spec.alwaysOnTop,
          clickThrough: spec.clickThrough,
        }),
      );
    });
  }, [hydrated, bridgeRef]);

  const add = useCallback((kind: WidgetKind, id?: string) => {
    setWidgets((current) => {
      const next = addWidget(current, kind, id ?? newWidgetId());
      // The same array at the cap, so a click that could not add anything does
      // not schedule a write that would rewrite the file identically.
      if (sameRegistry(current, next)) return current;
      // `addWidget` places the newcomer at the cascade step matching the list
      // length, which collides after a removal: remove the second of three and
      // the next widget lands on the third. Move it to the first cascade slot
      // nothing occupies — the same cascade rule, made to survive a removal.
      const added = next.at(-1);
      if (added === undefined) return next;
      const position = nextCascadePosition(current);
      return updateWidget(next, added.id, { x: position.x, y: position.y });
    });
  }, []);

  const remove = useCallback((id: string) => {
    setWidgets((current) => removeWidget(current, id));
  }, []);

  const update = useCallback((id: string, patch: Partial<Omit<WidgetInstance, 'id' | 'kind'>>) => {
    setWidgets((current) => updateWidget(current, id, patch));
  }, []);

  // Async, because the host is: the screens are asked for, and the answer is
  // applied when it arrives. Called once when the overlay opens, after the
  // stored positions are hydrated, so a widget left on a monitor that is no
  // longer attached comes back before the user sees it missing.
  //
  // A widget is only patched when the answer differs from where it is, so the
  // common case — every widget already on a screen — returns the same array,
  // writes nothing, and pushes nothing. With no screens learned at all the
  // action does nothing and says so in the log: an empty answer is not a
  // licence to guess a coordinate system, and a wrong move would lose a widget
  // that was merely on another monitor today.
  const bringAllOnScreen = useCallback(() => {
    void screensRef.current
      .screens()
      .then((available) => {
        if (available.length === 0) {
          reportToLog(
            'warn',
            new Error('no screens known; widgets left where they are'),
            'widgets',
          );
          return;
        }
        setWidgets((current) => {
          let next = current;
          for (const widget of current) {
            const { width, height } = geometryFor(widget.size);
            const target = bringOnScreen({ x: widget.x, y: widget.y, width, height }, available);
            if (target.x !== widget.x || target.y !== widget.y) {
              next = updateWidget(next, widget.id, { x: target.x, y: target.y });
            }
          }
          return next;
        });
      })
      .catch((error: unknown) => {
        reportToLog('warn', error, 'widgets');
      });
  }, []);

  /**
   * Copies a widget onto its next screen.
   *
   * The copy is a real second widget rather than a second window for the same
   * record, so the two are configured independently afterwards — which is the
   * point of duplicating one onto a second monitor. With a single screen, or
   * with a widget none of the screens contains, it falls back to a cascade step
   * away from the original: a duplicate the user has to hunt for is worse than
   * one that lands beside its original, and the placement rules will put it back
   * on screen anyway.
   */
  const duplicate = useCallback((id: string) => {
    void screensRef.current
      .screens()
      .then((available) => {
        setWidgets((current) => {
          const source = current.find((widget) => widget.id === id);
          if (source === undefined) return current;
          const { width, height } = geometryFor(source.size);
          const beside = {
            x: source.x + CASCADE_STEP,
            y: source.y + CASCADE_STEP,
          };
          const target =
            positionOnNextScreen({ x: source.x, y: source.y, width, height }, available) ?? beside;
          return duplicateWidget(current, id, target);
        });
      })
      .catch((error: unknown) => {
        reportToLog('warn', error, 'widgets');
      });
  }, []);

  // Written by the render that produced the current `duplicate`, so the
  // subscription above can call it without listing a callback defined later in
  // this body as a dependency (which would resubscribe on every render).
  const duplicateRef = useRef(duplicate);
  duplicateRef.current = duplicate;

  /**
   * Gives every other panel of this kind the appearance of this one.
   *
   * A user with three CPU panels wants them to match, and matching them one
   * settings card at a time is the tedium this removes. Positions are left
   * alone: copying those would stack the panels on one another.
   */
  const applyToKind = useCallback((id: string) => {
    setWidgets((current) => applyAppearanceToKind(current, id));
  }, []);

  const toggleHidden = useCallback(() => setHidden((current) => !current), []);

  // Through a ref, not through `setWidgets`: an updater handed to a state
  // setter is not promised to run before the call returns, so reading the list
  // that way would export whatever the previous render had. The ref is written
  // by the render that produced the current list.
  const exportAll = useCallback((): string => exportWidgets(widgetsRef.current), []);

  const importAll = useCallback((text: string): boolean => {
    const parsed = importWidgets(text);
    if (parsed === null) return false;
    setWidgets(parsed);
    return true;
  }, []);

  const reset = useCallback(() => {
    setWidgets([]);
  }, []);

  // The two things a panel's own menu can ask for. Subscribed here rather than
  // in the settings screen because this hook owns the registry, and a screen
  // that is not open must still honour them: a right-click on an overlay with
  // the settings window closed is the common case.
  useEffect(() => {
    if (!hydrated) return;
    const offHide = bridgeRef.current.onHide(({ id }) => {
      setWidgets((current) => updateWidget(current, id, { hidden: true }));
    });
    const offDuplicate = bridgeRef.current.onDuplicate(({ id }) => {
      duplicateRef.current(id);
    });
    return () => {
      offHide();
      offDuplicate();
    };
  }, [hydrated, bridgeRef]);

  // The recovery runs by itself, once, as soon as the stored layout has been
  // read. Left to a button in the settings screen it would only help a user who
  // already suspected a widget was missing, which is exactly the situation this
  // feature exists to remove. Running it here also means a widget whose monitor
  // was unplugged comes back before the overlay is ever opened.
  //
  // Once, because the guard is `hydrated`, which flips a single time. Nothing
  // is scheduled when the pass finds every widget reachable, so an ordinary
  // start does not write the file.
  useEffect(() => {
    if (!hydrated) return;
    bringAllOnScreen();
  }, [hydrated, bringAllOnScreen]);

  return {
    widgets,
    hydrated,
    open,
    add,
    duplicate,
    applyToKind,
    exportAll,
    importAll,
    hidden,
    toggleHidden,
    remove,
    update,
    bringAllOnScreen,
    reset,
  };
}
