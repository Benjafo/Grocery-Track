import { describe, expect, it } from "vitest";
import {
  IDLE,
  PULL_HOLD,
  PULL_MAX,
  PULL_TRIGGER,
  pullCancel,
  pullEnd,
  pullGap,
  pullMove,
  pullStart,
  pullText,
  type Pull,
} from "./pullToRefresh";

const top = { x: 100, y: 200 };
const armed = pullStart(IDLE, top, true);

/** A finger dragged straight down by `dy` pixels from the top of the screen. */
function draggedDown(dy: number): Pull {
  return pullMove(armed, { x: top.x, y: top.y + dy });
}

describe("starting a pull", () => {
  it("is armed only where a pull may begin", () => {
    expect(armed.phase).toBe("armed");
    expect(pullStart(IDLE, top, false)).toEqual(IDLE);
  });

  it("does not begin again while a refresh is running", () => {
    const refreshing: Pull = { phase: "refreshing" };
    expect(pullStart(refreshing, top, true)).toBe(refreshing);
  });
});

describe("moving the finger", () => {
  it("waits while the finger has hardly moved, so a tap stays a tap", () => {
    expect(pullMove(armed, { x: top.x + 2, y: top.y + 3 })).toBe(armed);
  });

  it("leaves an upward drag to the screen's own scrolling", () => {
    expect(pullMove(armed, { x: top.x, y: top.y - 20 })).toEqual(IDLE);
  });

  it("leaves a sideways drag to a row that scrolls sideways", () => {
    expect(pullMove(armed, { x: top.x + 30, y: top.y + 10 })).toEqual(IDLE);
  });

  it("opens the gap at half the finger's speed", () => {
    expect(pullGap(draggedDown(60))).toBe(30);
  });

  it("follows the finger back up and never goes below nothing", () => {
    const pulling = draggedDown(100);
    expect(pullGap(pullMove(pulling, { x: top.x, y: top.y + 40 }))).toBe(20);
    const above = pullMove(pulling, { x: top.x, y: top.y - 50 });
    expect(above.phase).toBe("pulling");
    expect(pullGap(above)).toBe(0);
  });

  it("stops opening at the limit", () => {
    expect(pullGap(draggedDown(5000))).toBe(PULL_MAX);
  });

  it("ignores movement when nothing was started", () => {
    expect(pullMove(IDLE, { x: 0, y: 500 })).toEqual(IDLE);
  });
});

describe("letting go", () => {
  it("refreshes when pulled far enough", () => {
    expect(pullEnd(draggedDown(PULL_TRIGGER * 2))).toEqual({ phase: "refreshing" });
  });

  it("closes without refreshing when not", () => {
    expect(pullEnd(draggedDown(PULL_TRIGGER * 2 - 2))).toEqual(IDLE);
    expect(pullEnd(armed)).toEqual(IDLE);
  });

  it("does nothing when the system takes the touch away", () => {
    expect(pullCancel(draggedDown(PULL_TRIGGER * 2))).toEqual(IDLE);
  });

  it("keeps a running refresh whatever the fingers do", () => {
    const refreshing: Pull = { phase: "refreshing" };
    expect(pullMove(refreshing, { x: 0, y: 900 })).toBe(refreshing);
    expect(pullEnd(refreshing)).toBe(refreshing);
    expect(pullCancel(refreshing)).toBe(refreshing);
  });
});

describe("what the gap shows", () => {
  it("says nothing and takes no room when idle or only armed", () => {
    expect(pullText(IDLE)).toBeNull();
    expect(pullText(armed)).toBeNull();
    expect(pullGap(armed)).toBe(0);
  });

  it("changes its wording at the point where letting go will refresh", () => {
    expect(pullText(draggedDown(PULL_TRIGGER * 2 - 2))).toBe("Pull to refresh");
    expect(pullText(draggedDown(PULL_TRIGGER * 2))).toBe("Let go to refresh");
  });

  it("stays a little open while refreshing", () => {
    const refreshing: Pull = { phase: "refreshing" };
    expect(pullGap(refreshing)).toBe(PULL_HOLD);
    expect(pullText(refreshing)).toBe("Refreshing…");
  });
});
