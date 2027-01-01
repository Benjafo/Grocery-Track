/**
 * Pulling a signed-in screen down from its top to fetch it afresh. The screen
 * scrolls inside the shell, not as a page, so the browser's own pull-to-reload
 * never sees the gesture; this is its replacement (decision 73).
 *
 * Only the deciding is here: what a finger's movement means and what to show for
 * it. `usePullToRefresh` listens to the touches and does the refreshing.
 */

/** How far a finger may wander before it is going anywhere, in pixels. */
export const PULL_SLOP = 4;
/** The gap opened above the screen at which letting go refreshes. */
export const PULL_TRIGGER = 64;
/** The gap never opens further than this, however far the finger goes. */
export const PULL_MAX = 112;
/** The gap kept open while the refresh runs. */
export const PULL_HOLD = 48;
/** The gap opens at half the finger's speed, so it feels held back. */
const PULL_RESISTANCE = 0.5;

export interface Point {
  x: number;
  y: number;
}

export type Pull =
  | { phase: "idle" }
  /** A finger is down at the top of the screen; which way it will go is not known. */
  | { phase: "armed"; from: Point }
  /** It went down: the gap is `height` pixels open and follows the finger. */
  | { phase: "pulling"; from: Point; height: number }
  | { phase: "refreshing" };

export const IDLE: Pull = { phase: "idle" };

function gapFor(from: Point, at: Point): number {
  return Math.max(0, Math.min(PULL_MAX, (at.y - from.y) * PULL_RESISTANCE));
}

/**
 * A finger went down. `canPull` is whether a pull may begin here: one finger, the
 * screen at its top, and not on something with a scroll of its own.
 */
export function pullStart(pull: Pull, at: Point, canPull: boolean): Pull {
  if (pull.phase === "refreshing") return pull;
  return canPull ? { phase: "armed", from: at } : IDLE;
}

/**
 * The finger moved. While the answer is `pulling` the gesture is ours and the
 * browser must not scroll with it as well.
 */
export function pullMove(pull: Pull, at: Point): Pull {
  if (pull.phase === "pulling") return { ...pull, height: gapFor(pull.from, at) };
  if (pull.phase !== "armed") return pull;
  const dx = Math.abs(at.x - pull.from.x);
  const dy = at.y - pull.from.y;
  if (dx < PULL_SLOP && Math.abs(dy) < PULL_SLOP) return pull;
  // Upwards is an ordinary scroll; sideways belongs to a row that scrolls that way.
  if (dy <= 0 || dx > dy) return IDLE;
  return { phase: "pulling", from: pull.from, height: gapFor(pull.from, at) };
}

/** The finger lifted: far enough refreshes, anything less closes the gap. */
export function pullEnd(pull: Pull): Pull {
  if (pull.phase === "refreshing") return pull;
  if (pull.phase === "pulling" && pull.height >= PULL_TRIGGER) return { phase: "refreshing" };
  return IDLE;
}

/** The system took the touch away (a call, a gesture of its own): nothing happens. */
export function pullCancel(pull: Pull): Pull {
  return pull.phase === "refreshing" ? pull : IDLE;
}

/** How far open the gap above the screen is, in pixels. */
export function pullGap(pull: Pull): number {
  if (pull.phase === "pulling") return pull.height;
  return pull.phase === "refreshing" ? PULL_HOLD : 0;
}

/** What the gap says, or null while there is none. */
export function pullText(pull: Pull): string | null {
  if (pull.phase === "pulling") {
    return pull.height >= PULL_TRIGGER ? "Let go to refresh" : "Pull to refresh";
  }
  return pull.phase === "refreshing" ? "Refreshing…" : null;
}
