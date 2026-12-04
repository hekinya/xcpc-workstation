// Zero-reflow drag reordering (§8.3, Phase 6G §5) for the outline, samples, nav rail, and
// contest problem list: a 4-point threshold, rows measured once when drag starts, native
// `AnimatedValue` `translateY` on both the dragged row and live-displaced siblings via
// `SPRING.standard`, and on drop the dragged row starts at its exact offset relative to its
// new slot (zero jump) and springs to 0 preserving ~50ms release velocity.

import {
  Animated,
  batch,
  createAnimatedValue,
  effect,
  signal,
  untracked,
  type AnimatedValue,
  type CompositeAnimation,
  type MouseEvent,
  type PressEvent,
  type ViewRef,
  type ViewStyle,
} from "nsh";
import { dropIndex } from "../logic";
import { motionSlowFactor, scaledSpring, spatialEnabled, SPRING } from "../tokens";

export interface ReorderSlot {
  top: number;
  height: number;
}

export interface PointerSample {
  t: number;
  y: number;
}

const VELOCITY_WINDOW_MS = 50;
const MAX_RELEASE_VELOCITY = 3000;

/** Computes the dragged row's initial `translateY` relative to its new slot so its
 *  screen position at the moment of drop does not jump by a single pixel. */
export function computeDropDeltaY(
  slots: readonly ReorderSlot[],
  from: number,
  to: number,
  offset: number,
): number {
  const fromSlot = slots[from];
  const toSlot = slots[to];
  if (!fromSlot || !toSlot || from === to) return offset;
  const visualTop = fromSlot.top + offset;
  const newSlotTop = to < from ? toSlot.top : toSlot.top + toSlot.height - fromSlot.height;
  return visualTop - newSlotTop;
}

/** Computes signed vertical release velocity (pt/s) over the trailing ~50ms window. */
export function computeReleaseVelocity(samples: readonly PointerSample[], now: number): number {
  if (samples.length < 2) return 0;
  const cutoff = now - VELOCITY_WINDOW_MS;
  let first = samples[samples.length - 1];
  for (let i = samples.length - 2; i >= 0; i -= 1) {
    if (samples[i].t < cutoff) break;
    first = samples[i];
  }
  const last = samples[samples.length - 1];
  const dt = last.t - first.t;
  if (dt < 4) return 0;
  const raw = ((last.y - first.y) / dt) * 1000;
  return Math.max(-MAX_RELEASE_VELOCITY, Math.min(MAX_RELEASE_VELOCITY, raw));
}

export function createReorder(commit: (from: number, to: number) => void, gap = 0) {
  const drag = signal<{ from: number; to: number } | undefined>(undefined);
  const settling = signal<number | undefined>(undefined);
  const dragY = createAnimatedValue(0);
  const settleY = createAnimatedValue(0);
  const sibY: AnimatedValue[] = [];
  const sibTarget: number[] = [];
  const rows: (ViewRef | undefined)[] = [];
  let slots: ReorderSlot[] = [];
  let dragOffset = 0;
  let pressSeq = 0;
  let press:
    | {
        index: number;
        y: number;
        measured: boolean;
        pendingMove?: MouseEvent;
        pendingEnd?: { event: MouseEvent; samples: PointerSample[]; now: number };
      }
    | undefined;
  let dragged = false;
  let samples: PointerSample[] = [];
  let activeAnim: CompositeAnimation | undefined;

  function ensureSib(i: number): AnimatedValue {
    while (sibY.length <= i) {
      sibY.push(createAnimatedValue(0));
      sibTarget.push(0);
    }
    return sibY[i];
  }

  function resetSiblings() {
    for (let i = 0; i < sibY.length; i += 1) {
      void sibY[i].stop();
      sibY[i].set(0);
      sibTarget[i] = 0;
    }
  }

  function updateSiblings(from: number, to: number) {
    const fromSlot = slots[from];
    if (!fromSlot) return;
    const step =
      from + 1 < slots.length && slots[from + 1].top > fromSlot.top
        ? slots[from + 1].top - fromSlot.top
        : fromSlot.height + gap;
    const springCfg = spatialEnabled() ? scaledSpring(SPRING.standard) : undefined;
    for (let i = 0; i < slots.length; i += 1) {
      if (i === from) continue;
      const target =
        from < to && i > from && i <= to
          ? -step
          : from > to && i >= to && i < from
            ? step
            : 0;
      const v = ensureSib(i);
      if (sibTarget[i] !== target) {
        sibTarget[i] = target;
        if (springCfg) {
          void v.spring(target, springCfg);
        } else {
          void v.stop();
          v.set(target);
        }
      }
    }
  }

  function stopSettle() {
    if (activeAnim) {
      activeAnim.stop();
      activeAnim = undefined;
    }
    void settleY.stop();
    if (settling() !== undefined) settling.set(undefined);
    settleY.set(0);
  }

  function finish(to: number | undefined, from: number, releaseOffset: number, velocity: number) {
    const dest = to ?? from;
    const moved = dest !== from;
    const deltaY = computeDropDeltaY(slots, from, dest, releaseOffset);
    const shouldSpring = spatialEnabled() && (Math.abs(deltaY) >= 0.5 || Math.abs(velocity) >= 5);

    batch(() => {
      drag.set(undefined);
      stopSettle();
      resetSiblings();
      dragY.set(0);
      dragOffset = 0;
      if (moved) commit(from, dest);
      if (shouldSpring) {
        settleY.set(deltaY);
        settling.set(dest);
      }
    });

    if (!shouldSpring) return;

    const slow = motionSlowFactor();
    const springCfg = scaledSpring(SPRING.standard);
    const anim = Animated.spring(settleY, {
      toValue: 0,
      stiffness: springCfg.stiffness,
      damping: springCfg.damping,
      mass: springCfg.mass,
      velocity: velocity / slow,
    });
    activeAnim = anim;
    void anim.start(({ finished }) => {
      if (activeAnim === anim) {
        activeAnim = undefined;
        if (finished) {
          settling.set(undefined);
          settleY.set(0);
        }
      }
    });
  }

  /** Ends the drag; a release past the threshold before any move frame still lands. */
  function end(e?: MouseEvent) {
    const d = drag();
    const p = press;
    const releaseOffset = dragOffset;
    const now = performance.now();
    if (e) samples.push({ t: now, y: e.pagePosition.y });
    const pendingSamples = samples;
    samples = [];
    press = undefined;
    if (!d && !p) return;

    if (d) {
      const velocity = computeReleaseVelocity(pendingSamples, now);
      finish(d.to, d.from, releaseOffset, velocity);
      return;
    }

    if (p) {
      const finalEvent = e ?? p.pendingMove;
      if (!p.measured) {
        if (finalEvent && Math.abs(finalEvent.pagePosition.y - p.y) >= 4) {
          dragged = true;
          p.pendingEnd = { event: finalEvent, samples: pendingSamples, now };
        }
        return;
      }
      if (finalEvent && Math.abs(finalEvent.pagePosition.y - p.y) >= 4) {
        dragged = true;
        const velocity = computeReleaseVelocity(pendingSamples, now);
        finish(dropIndex(slots, p.index, finalEvent.pagePosition.y), p.index, finalEvent.pagePosition.y - p.y, velocity);
      }
    }
  }

  function move(e: MouseEvent) {
    if (!press) return;
    if (e.pressedButton !== "left") return end(e);
    const now = performance.now();
    samples.push({ t: now, y: e.pagePosition.y });
    if (samples.length > 16) samples = samples.slice(-12);
    if (!press.measured) {
      press.pendingMove = e;
      return;
    }
    const dy = e.pagePosition.y - press.y;
    const d = drag();
    if (!d && Math.abs(dy) < 4) return;
    dragged = true;
    dragOffset = dy;
    dragY.set(dy);
    const from = d ? d.from : press.index;
    const to = dropIndex(slots, from, e.pagePosition.y);
    if (!d || to !== d.to) {
      drag.set({ from, to });
      updateSiblings(from, to);
    }
  }

  return {
    /** The drag in progress: the row's index and where it would land. */
    drag,
    /** Whether row `index` is currently dragged or springing into its new slot (keep elevated z-index and shadow). */
    isElevated(index: number): boolean {
      return drag()?.from === index || settling() === index;
    },
    /** Compositor-only transform for row `index` during drag, live sibling displacement, and spring settle. */
    rowTransform(index: number): ViewStyle["transform"] {
      const d = drag();
      if (d) {
        if (d.from === index) return [{ translateY: dragY }];
        return [{ translateY: ensureSib(index) }];
      }
      if (settling() === index) return [{ translateY: settleY }];
      return undefined;
    },
    container(_r: ViewRef) {},
    row(index: number, r: ViewRef) {
      rows[index] = r;
    },
    /** Reactive row ref binding for `<Each>` lists: keeps `rows[index()]` in sync after reorders/deletions when keyed views are reused. */
    bindRow(index: () => number): (r: ViewRef) => void {
      let el: ViewRef | undefined;
      effect(() => {
        const i = index();
        if (el) rows[i] = el;
      });
      return (r) => {
        el = r;
        rows[untracked(index)] = r;
      };
    },
    /** Truncates stale refs and resets pooled sibling values after rows are removed. */
    prune(count: number) {
      if (rows.length > count) rows.length = count;
      if (sibY.length > count) {
        for (let i = count; i < sibY.length; i += 1) sibY[i].set(0);
        sibY.length = count;
        sibTarget.length = count;
      }
    },
    /** A press on row `index` of `count`: the slots are measured now, once, for the drag it may start. */
    pressDown(index: number, e: PressEvent, count: number) {
      stopSettle();
      resetSiblings();
      dragY.set(0);
      dragOffset = 0;
      if (rows.length > count) rows.length = count;
      const seq = ++pressSeq;
      const p: NonNullable<typeof press> = { index, y: e.pagePosition.y, measured: false };
      press = p;
      dragged = false;
      samples = [{ t: performance.now(), y: e.pagePosition.y }];
      void Promise.all(rows.slice(0, count).map((r) => r?.measure())).then((ms) => {
        if (seq !== pressSeq) return;
        slots = ms.map((m) => (m ? { top: m.pagePosition.y, height: m.bounds.size.height } : { top: 0, height: 0 }));
        p.measured = true;
        if (p.pendingEnd) {
          const pe = p.pendingEnd;
          p.pendingEnd = undefined;
          const fy = pe.event.pagePosition.y;
          const vel = computeReleaseVelocity(pe.samples, pe.now);
          finish(dropIndex(slots, p.index, fy), p.index, fy - p.y, vel);
          return;
        }
        if (press !== p) return;
        if (p.pendingMove) {
          const pm = p.pendingMove;
          p.pendingMove = undefined;
          move(pm);
        }
      });
    },
    /** A press that ended a drag is no click. */
    clicked(): boolean {
      const was = dragged;
      dragged = false;
      return !was;
    },
    move,
    end,
    /** Settles an in-flight drag if the pointer leaves the outer scroll area. */
    leave(e?: MouseEvent) {
      if (press || drag()) end(e);
    },
  };
}

export type Reorder = ReturnType<typeof createReorder>;
