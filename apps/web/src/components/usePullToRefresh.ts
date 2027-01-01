import { useEffect, useRef, useState, type RefObject } from "react";
import {
  IDLE,
  pullCancel,
  pullEnd,
  pullGap,
  pullMove,
  pullStart,
  pullText,
  type Point,
  type Pull,
} from "./pullToRefresh";

/** "Refreshing…" is shown at least this long, so it can be read. */
const SHOWN_AT_LEAST_MS = 400;
/** And no longer than this: on a weak signal a request can hang for ever. */
const SHOWN_AT_MOST_MS = 10_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function pointOf(event: TouchEvent): Point | null {
  const touch = event.touches[0];
  return touch ? { x: touch.clientX, y: touch.clientY } : null;
}

/**
 * A pull may begin with one finger, with the screen at its top, and not inside a
 * panel or anything that has been scrolled itself. "At its top" allows a pixel:
 * a short screen is made one pixel too tall so that it can be scrolled at all.
 */
function canPull(scroller: HTMLElement, event: TouchEvent): boolean {
  if (event.touches.length !== 1 || scroller.scrollTop > 1) return false;
  let element = event.target instanceof Element ? event.target : null;
  for (; element && element !== scroller; element = element.parentElement) {
    if (element instanceof HTMLDialogElement || element.scrollTop > 0) return false;
  }
  return true;
}

/**
 * Pull-to-refresh on the element the returned ref is given to. The gap is the
 * `--pull` length set on that element; `text` is what to say in it. The pure
 * part is in `pullToRefresh.ts`.
 */
export function usePullToRefresh(onRefresh: () => Promise<unknown>): {
  scrollerRef: RefObject<HTMLDivElement | null>;
  text: string | null;
} {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState<string | null>(null);
  const refresh = useRef(onRefresh);
  useEffect(() => {
    refresh.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let pull: Pull = IDLE;
    let mounted = true;

    const show = (next: Pull) => {
      pull = next;
      scroller.style.setProperty("--pull", `${pullGap(next)}px`);
      // While a finger holds it the gap follows at once; let go, it eases shut.
      scroller.toggleAttribute("data-dragging", next.phase === "pulling");
      setText(pullText(next));
    };

    const start = (event: TouchEvent) => {
      const at = pointOf(event);
      if (at) show(pullStart(pull, at, canPull(scroller, event)));
    };

    const move = (event: TouchEvent) => {
      const at = pointOf(event);
      if (!at) return;
      const next = pullMove(pull, at);
      // Ours now: without this the browser scrolls and bounces along with it.
      if (next.phase === "pulling" && event.cancelable) event.preventDefault();
      if (next !== pull) show(next);
    };

    const end = () => {
      const was = pull;
      show(pullEnd(pull));
      if (was.phase !== "pulling" || pull.phase !== "refreshing") return;
      const done = Promise.race([refresh.current().catch(() => undefined), wait(SHOWN_AT_MOST_MS)]);
      void Promise.all([done, wait(SHOWN_AT_LEAST_MS)]).then(() => {
        if (mounted) show(IDLE);
      });
    };

    const cancel = () => show(pullCancel(pull));

    scroller.addEventListener("touchstart", start, { passive: true });
    // Not passive: a passive listener is not allowed to stop the scroll.
    scroller.addEventListener("touchmove", move, { passive: false });
    scroller.addEventListener("touchend", end);
    scroller.addEventListener("touchcancel", cancel);
    return () => {
      mounted = false;
      scroller.removeEventListener("touchstart", start);
      scroller.removeEventListener("touchmove", move);
      scroller.removeEventListener("touchend", end);
      scroller.removeEventListener("touchcancel", cancel);
    };
  }, []);

  return { scrollerRef, text };
}
