import type { ComponentChildren, CSSProperties } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/** How fast a fling has to be, in pixels a second, to go on to the next resting height. */
const FLICK = 900;

/**
 * A sheet from the bottom edge of the screen: drag it (or scroll what's in it) between its
 * resting heights, low, middle and high; let go and it eases to the nearest, or further on with
 * a flick. With [onDismiss], pulled down from the lowest it goes away. Tapping the handle goes
 * from low up to the middle, and otherwise down.
 */
export function EdgeSheet({ low, middle, high, onDismiss, header, children, glideKey, style, class: cls }: {
  /** Resting heights in pixels. */
  low: number;
  middle: number;
  high: number;
  onDismiss?: () => void;
  /** Drag here to move the sheet. */
  header: ComponentChildren;
  children: ComponentChildren;
  /** A new value glides the sheet back to the middle, as for another place or new results. */
  glideKey?: unknown;
  style?: CSSProperties;
  class?: string;
}) {
  const anchors = [low, Math.min(Math.max(middle, low), Math.max(high, low)), Math.max(high, low)];
  const [height, setHeight] = useState(anchors[1]);
  const [animating, setAnimating] = useState(true);
  const at = useRef(1);
  const held = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const live = useRef({ height, anchors, onDismiss });
  live.current = { height, anchors, onDismiss };

  const glideTo = (index: number) => {
    at.current = index;
    setAnimating(true);
    setHeight(live.current.anchors[index]);
  };

  // New heights (a turned phone, a longer header): back to the one it rests at.
  const key = anchors.join(",");
  useLayoutEffect(() => {
    if (!held.current) {
      setAnimating(true);
      setHeight(anchors[at.current]);
    }
  }, [key]);
  useEffect(() => glideTo(1), [glideKey]);

  const moveBy = (delta: number) => {
    held.current = true;
    setAnimating(false);
    const { anchors: a, onDismiss: dismiss } = live.current;
    const next = Math.min(Math.max(live.current.height + delta, dismiss ? 0 : a[0]), a[2]);
    live.current.height = next;
    setHeight(next);
    return next;
  };

  /** Eases to a resting height, or away; [velocity] is the finger's, positive going down. */
  const settle = (velocity: number) => {
    held.current = false;
    const { anchors: a, height: h, onDismiss: dismiss } = live.current;
    if (dismiss && (h < a[0] * 0.6 || (velocity > FLICK && h <= a[0] + 1))) {
      setAnimating(true);
      setHeight(0);
      setTimeout(dismiss, 200);
      return;
    }
    let target: number;
    if (velocity < -FLICK) target = a.findIndex((v) => v > h + 1);
    else if (velocity > FLICK) target = a.map((v, k) => (v < h - 1 ? k : -1)).filter((k) => k >= 0).pop() ?? 0;
    else target = a.map((v, k) => [Math.abs(v - h), k]).sort((x, y) => x[0] - y[0])[0][1];
    glideTo(target < 0 ? 2 : target);
  };

  const toggle = () => settle(live.current.height < live.current.anchors[1] - 1 ? -FLICK * 2 : FLICK * 2);

  // Dragging the header, by mouse or finger.
  const drag = useRef<{ y: number; last: number; t: number; v: number; moved: boolean } | null>(null);
  const onDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    drag.current = { y: e.clientY, last: e.clientY, t: performance.now(), v: 0, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientY - d.y) < 4) return;
    d.moved = true;
    const now = performance.now();
    d.v = ((e.clientY - d.last) / Math.max(now - d.t, 1)) * 1000;
    moveBy(d.last - e.clientY);
    d.last = e.clientY;
    d.t = now;
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) settle(d.v);
  };

  // Scrolling the content moves the sheet first, up until it's as high as it goes, and down
  // once the content is back at its top.
  useEffect(() => {
    const el = content.current;
    if (!el) return;
    let y = 0;
    let t = 0;
    let v = 0;
    let moving = false;
    const start = (e: TouchEvent) => {
      y = e.touches[0].clientY;
      t = performance.now();
      v = 0;
      moving = false;
    };
    const move = (e: TouchEvent) => {
      const ny = e.touches[0].clientY;
      const dy = y - ny;
      const { height: h, anchors: a } = live.current;
      const up = dy > 0 && h < a[2] - 0.5;
      const down = dy < 0 && el.scrollTop <= 0;
      if (up || down || moving) {
        if (!(up || down)) return;
        moving = true;
        e.preventDefault();
        const now = performance.now();
        v = ((ny - y) / Math.max(now - t, 1)) * 1000;
        t = now;
        moveBy(dy);
      }
      y = ny;
    };
    const end = () => {
      if (moving) settle(v);
      moving = false;
    };
    const wheel = (e: WheelEvent) => {
      const { height: h, anchors: a } = live.current;
      if ((e.deltaY > 0 && h < a[2] - 0.5) || (e.deltaY < 0 && el.scrollTop <= 0 && h > a[0] + 0.5)) {
        e.preventDefault();
        glideTo(e.deltaY > 0 ? Math.min(at.current + 1, 2) : Math.max(at.current - 1, 0));
      }
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("wheel", wheel);
    };
  }, []);

  return (
    <div class={`edge-sheet ${cls ?? ""}`} style={{ ...style, height: `${height}px`, transition: animating ? "height 320ms cubic-bezier(0.2, 0, 0, 1)" : "none" }}>
      <div class="drag" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div class="handle-tap" onClick={toggle} role="button" aria-label="Resize">
          <div class="handle" />
        </div>
        {header}
      </div>
      <div class="vscroll grow" ref={content} style={{ flex: "1 1 auto", minHeight: 0 }}>
        {children}
      </div>
    </div>
  );
}

/** The size of an element, kept up to date. */
export function useSize<T extends HTMLElement>(): [(el: T | null) => void, { width: number; height: number }] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | undefined>(undefined);
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    if (!el) return;
    observer.current = new ResizeObserver(([entry]) => {
      const r = entry.target.getBoundingClientRect();
      setSize((s) => (s.width === r.width && s.height === r.height ? s : { width: r.width, height: r.height }));
    });
    observer.current.observe(el);
  }, []);
  return [ref, size];
}
