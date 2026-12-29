import type { CartAddRequest, CartItem, CartResponse } from "@grocery-track/shared";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import {
  cartWithOutbox,
  createOutbox,
  MAX_SERVER_FAILURES,
  outboxStateSchema,
  outcomeOfFailure,
  RETRY_MS,
  waitingCount,
  withRemoval,
  type OutboxEntry,
  type OutboxState,
} from "./outbox";

const PERIOD = "period-1";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function item(n: number, name = `thing ${n}`): CartItem {
  return {
    id: uuid(n),
    ingredient: null,
    extraId: uuid(900 + n),
    label: name,
    product: null,
    gtin: null,
    packages: 1,
    amount: null,
    unit: null,
    addedBy: "Ana",
    addedAt: `2027-01-04T10:00:${String(n).padStart(2, "0")}.000Z`,
  };
}
const body = (n: number): CartAddRequest => ({
  kind: "extra",
  id: uuid(n),
  extraId: uuid(900 + n),
});
const adding = (n: number, periodId = PERIOD): OutboxEntry => ({
  kind: "add",
  id: uuid(n),
  periodId,
  body: body(n),
  item: item(n),
  attempts: 0,
});
const removing = (n: number, periodId = PERIOD): OutboxEntry => ({
  kind: "remove",
  id: uuid(n),
  periodId,
  name: `thing ${n}`,
  attempts: 0,
});
const ids = (items: CartItem[]) => items.map((row) => Number(row.id.slice(-3)));
const unreachable = () => new ApiError(0, "Could not reach the server.");

describe("taking a row back out", () => {
  const removal = (n: number) => ({ id: uuid(n), periodId: PERIOD, name: `thing ${n}` });

  it("queues a removal for a row the server has", () => {
    expect(withRemoval([], removal(1), null)).toEqual([removing(1)]);
  });

  it("cancels an add that has not been sent, so nothing is sent at all", () => {
    expect(withRemoval([adding(1), adding(2)], removal(1), null)).toEqual([adding(2)]);
  });

  it("follows an add that is on its way to the server this moment", () => {
    const entries = [adding(1), adding(2)];
    expect(withRemoval(entries, removal(1), { kind: "add", id: uuid(1) })).toEqual([
      adding(1),
      adding(2),
      removing(1),
    ]);
  });

  it("is queued once however often it is asked for", () => {
    const entries = [removing(1)];
    expect(withRemoval(entries, removal(1), null)).toBe(entries);
  });
});

describe("the cart with unsent changes applied", () => {
  it("is the server's cart when nothing is waiting", () => {
    const view = cartWithOutbox([item(2), item(1)], [], PERIOD);
    expect(ids(view.items)).toEqual([2, 1]);
    expect(view.unsent.size).toBe(0);
  });

  it("shows rows waiting to be added, newest first, and marks them unsent", () => {
    const view = cartWithOutbox([item(1)], [adding(2), adding(3)], PERIOD);
    expect(ids(view.items)).toEqual([3, 2, 1]);
    expect([...view.unsent]).toEqual([uuid(3), uuid(2)]);
  });

  it("shows a row once when the server already has it: the send is being repeated", () => {
    const view = cartWithOutbox([item(2), item(1)], [adding(2)], PERIOD);
    expect(ids(view.items)).toEqual([2, 1]);
    expect(view.unsent.size).toBe(0);
  });

  it("hides rows waiting to be removed, whether the server has them or not", () => {
    const view = cartWithOutbox([item(2), item(1)], [removing(1), adding(3), removing(3)], PERIOD);
    expect(ids(view.items)).toEqual([2]);
  });

  it("leaves another period's changes out", () => {
    const view = cartWithOutbox([item(1)], [adding(2, "other"), removing(1, "other")], PERIOD);
    expect(ids(view.items)).toEqual([1]);
    expect(waitingCount([adding(2, "other"), adding(3)], PERIOD)).toBe(1);
    expect(waitingCount([adding(2, "other"), adding(3)])).toBe(2);
  });
});

describe("the server's answer to a change", () => {
  it("waits when the server was not reached, however often", () => {
    expect(outcomeOfFailure(adding(1), unreachable())).toEqual({
      kind: "wait",
      serverFailed: false,
    });
  });

  it("waits when signed out or asked to slow down: the change itself is fine", () => {
    for (const status of [401, 429]) {
      expect(outcomeOfFailure(adding(1), new ApiError(status, "no"))).toEqual({
        kind: "wait",
        serverFailed: false,
      });
    }
  });

  it("counts a server error against the change, and waits", () => {
    expect(outcomeOfFailure(adding(1), new ApiError(500, "oops"))).toEqual({
      kind: "wait",
      serverFailed: true,
    });
  });

  it("takes any other answer as final, with the server's reason", () => {
    expect(outcomeOfFailure(adding(1), new ApiError(404, "That period does not exist."))).toEqual({
      kind: "refused",
      message: "That period does not exist.",
    });
    expect(outcomeOfFailure(adding(1), new ApiError(409, "Not confirmed.")).kind).toBe("refused");
  });

  it("treats a removal of something already gone as done", () => {
    expect(outcomeOfFailure(removing(1), new ApiError(404, "gone"))).toEqual({ kind: "sent" });
  });

  it("treats an answer it could not read as sent: the server acted on it", () => {
    expect(outcomeOfFailure(adding(1), new Error("unexpected response"))).toEqual({ kind: "sent" });
  });
});

/** An outbox whose server, storage and clock are all in the test's hands. */
function harness(initial: OutboxState | null = null) {
  let stored = initial ? JSON.stringify(initial) : null;
  const sent: string[] = [];
  const acknowledged: string[] = [];
  const timers: { task: () => void; ms: number }[] = [];
  /** What the server does with each request, in order. Past the end, it accepts. */
  const script: ((entry: OutboxEntry) => CartResponse | null)[] = [];
  const queuedWhenSent: number[] = [];
  const session = { signedIn: true };

  const make = () =>
    createOutbox({
      canSend: () => session.signedIn,
      load: () => (stored === null ? null : outboxStateSchema.parse(JSON.parse(stored))),
      save: (state) => {
        stored = JSON.stringify(state);
      },
      send: async (entry) => {
        sent.push(`${entry.kind} ${Number(entry.id.slice(-3))}`);
        await Promise.resolve();
        const answer = script.shift();
        return answer ? answer(entry) : entry.kind === "add" ? { items: [entry.item] } : null;
      },
      onSent: (entry) => {
        acknowledged.push(`${entry.kind} ${Number(entry.id.slice(-3))}`);
        queuedWhenSent.push(outbox.getState().entries.length);
      },
      later: (task, ms) => {
        const timer = { task, ms };
        timers.push(timer);
        return () => void timers.splice(timers.indexOf(timer), 1);
      },
    });
  let outbox = make();
  return {
    get outbox() {
      return outbox;
    },
    sent,
    acknowledged,
    timers,
    script,
    queuedWhenSent,
    session,
    stored: () => outboxStateSchema.parse(JSON.parse(stored ?? "null")),
    /** The page is closed and opened again: only what was stored survives. */
    restart() {
      outbox = make();
      return outbox;
    },
    fail: (error: unknown) => () => {
      throw error;
    },
  };
}

/** Lets every queued promise step run. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("the outbox", () => {
  it("sends changes in the order they were made, and empties", async () => {
    const h = harness();
    h.outbox.add(PERIOD, body(1), item(1));
    h.outbox.add(PERIOD, body(2), item(2));
    h.outbox.remove(PERIOD, uuid(7), "thing 7");
    await settle();
    expect(h.sent).toEqual(["add 1", "add 2", "remove 7"]);
    expect(h.outbox.getState().entries).toEqual([]);
    expect(h.timers).toEqual([]);
  });

  it("tells the cart's holder before an entry leaves the queue, so no row blinks out", async () => {
    const h = harness();
    h.outbox.add(PERIOD, body(1), item(1));
    await settle();
    expect(h.acknowledged).toEqual(["add 1"]);
    // Still queued at that moment: the holder can add the server's copy first.
    expect(h.queuedWhenSent).toEqual([1]);
  });

  it("keeps everything while the server cannot be reached, and tries again later", async () => {
    const h = harness();
    h.script.push(h.fail(unreachable()));
    h.outbox.add(PERIOD, body(1), item(1));
    h.outbox.add(PERIOD, body(2), item(2));
    await settle();
    // The first was tried; the second was not sent ahead of it.
    expect(h.sent).toEqual(["add 1"]);
    expect(h.outbox.getState().entries.map((entry) => entry.id)).toEqual([uuid(1), uuid(2)]);
    expect(h.timers.map((timer) => timer.ms)).toEqual([RETRY_MS]);

    // More changes while waiting do not stack up retries.
    h.script.push(h.fail(unreachable()));
    h.outbox.add(PERIOD, body(3), item(3));
    await settle();
    expect(h.timers).toHaveLength(1);

    // The connection is back.
    h.timers[0]!.task();
    await settle();
    expect(h.sent).toEqual(["add 1", "add 1", "add 1", "add 2", "add 3"]);
    expect(h.outbox.getState().entries).toEqual([]);
    expect(h.acknowledged).toEqual(["add 1", "add 2", "add 3"]);
  });

  it("survives the page being closed: what was not confirmed is sent again", async () => {
    const h = harness();
    h.script.push(h.fail(unreachable()));
    h.outbox.add(PERIOD, body(1), item(1));
    h.outbox.scanLater(PERIOD, "04006381333931", uuid(50), "2027-01-04T10:00:00.000Z");
    await settle();
    expect(h.stored().entries).toHaveLength(1);

    const reopened = h.restart();
    expect(reopened.getState().entries.map((entry) => entry.id)).toEqual([uuid(1)]);
    expect(reopened.getState().unresolved.map((scan) => scan.gtin)).toEqual(["04006381333931"]);
    await reopened.flush();
    // The same id goes again; the server adds a row for an id once.
    expect(h.sent).toEqual(["add 1", "add 1"]);
    expect(h.stored().entries).toEqual([]);
  });

  it("drops a change the server refuses, says why, and carries on with the rest", async () => {
    const h = harness();
    h.script.push(h.fail(new ApiError(404, "That item is not on the list.")));
    h.outbox.add(PERIOD, body(1), item(1, "paper towels"));
    h.outbox.add(PERIOD, body(2), item(2));
    await settle();
    expect(h.sent).toEqual(["add 1", "add 2"]);
    expect(h.outbox.getState().entries).toEqual([]);
    expect(h.outbox.getState().problems).toEqual([
      {
        id: `add:${uuid(1)}`,
        periodId: PERIOD,
        text: "paper towels was not added. That item is not on the list.",
      },
    ]);
    expect(h.acknowledged).toEqual(["add 2"]);

    h.outbox.dismissProblem(`add:${uuid(1)}`);
    expect(h.stored().problems).toEqual([]);
  });

  it("gives a failing server several chances, then gives up and says so", async () => {
    const h = harness();
    for (let i = 0; i < MAX_SERVER_FAILURES; i++) h.script.push(h.fail(new ApiError(500, "oops")));
    h.outbox.add(PERIOD, body(1), item(1, "eggs"));
    await settle();
    for (let i = 1; i < MAX_SERVER_FAILURES; i++) {
      expect(h.outbox.getState().entries[0]?.attempts).toBe(i);
      h.timers[0]!.task();
      await settle();
    }
    expect(h.sent).toHaveLength(MAX_SERVER_FAILURES);
    expect(h.outbox.getState().entries).toEqual([]);
    expect(h.outbox.getState().problems[0]?.text).toMatch(/^eggs was not added\. The server kept/);
  });

  it("never counts an unreachable server against a change", async () => {
    const h = harness();
    for (let i = 0; i < 20; i++) h.script.push(h.fail(unreachable()));
    h.outbox.add(PERIOD, body(1), item(1));
    await settle();
    for (let i = 0; i < 19; i++) {
      h.timers[0]!.task();
      await settle();
    }
    expect(h.outbox.getState().entries).toHaveLength(1);
    expect(h.outbox.getState().entries[0]?.attempts).toBe(0);
    expect(h.outbox.getState().problems).toEqual([]);
  });

  it("sends nothing for a row added and taken back out before it could be sent", async () => {
    const h = harness();
    h.script.push(h.fail(unreachable()), h.fail(unreachable()));
    h.outbox.add(PERIOD, body(1), item(1));
    await settle();
    h.outbox.add(PERIOD, body(2), item(2));
    await settle();
    h.outbox.remove(PERIOD, uuid(2), "thing 2");
    // Any change is a reason to try sending again; this time the server answers.
    await settle();
    expect(h.sent).toEqual(["add 1", "add 1", "add 1"]);
    expect(h.sent.filter((line) => line.endsWith(" 2"))).toEqual([]);
    expect(h.outbox.getState().entries).toEqual([]);
  });

  it("sends the removal after the add when the add was already on its way", async () => {
    const h = harness();
    h.outbox.add(PERIOD, body(1), item(1));
    // The request for the add is in flight; the person taps Undo.
    h.outbox.remove(PERIOD, uuid(1), "thing 1");
    await settle();
    expect(h.sent).toEqual(["add 1", "remove 1"]);
    expect(h.outbox.getState().entries).toEqual([]);
  });

  it("queues a row once however often it is added, and runs one sender at a time", async () => {
    const h = harness();
    h.outbox.add(PERIOD, body(1), item(1));
    h.outbox.add(PERIOD, body(1), item(1));
    void h.outbox.flush();
    void h.outbox.flush();
    await settle();
    expect(h.sent).toEqual(["add 1"]);
  });

  it("sends nothing while its owner is not the one signed in, and loses nothing", async () => {
    const h = harness();
    h.session.signedIn = false;
    h.outbox.add(PERIOD, body(1), item(1));
    await h.outbox.flush();
    await settle();
    expect(h.sent).toEqual([]);
    // No retry is left ticking under someone else's session.
    expect(h.timers).toEqual([]);
    expect(h.stored().entries.map((entry) => entry.id)).toEqual([uuid(1)]);

    h.session.signedIn = true;
    await h.outbox.flush();
    expect(h.sent).toEqual(["add 1"]);
    expect(h.stored().entries).toEqual([]);
  });

  it("stops where it is when its owner signs out half-way through", async () => {
    const h = harness();
    h.script.push((entry) => {
      h.session.signedIn = false;
      return { items: [(entry as { item: CartItem }).item] };
    });
    h.outbox.add(PERIOD, body(1), item(1));
    h.outbox.add(PERIOD, body(2), item(2));
    await settle();
    expect(h.sent).toEqual(["add 1"]);
    expect(h.outbox.getState().entries.map((entry) => entry.id)).toEqual([uuid(2)]);
    expect(h.timers).toEqual([]);
  });

  it("keeps scanned barcodes it could not look up until they are dealt with", () => {
    const h = harness();
    h.outbox.scanLater(PERIOD, "04006381333931", uuid(50), "2027-01-04T10:00:00.000Z");
    h.outbox.scanLater(PERIOD, "04006381333931", uuid(51), "2027-01-04T10:00:05.000Z");
    expect(h.stored().unresolved.map((scan) => scan.id)).toEqual([uuid(50), uuid(51)]);
    h.outbox.dropScan(uuid(50));
    expect(h.stored().unresolved.map((scan) => scan.id)).toEqual([uuid(51)]);
    expect(h.sent).toEqual([]);
  });

  it("starts empty when what was stored cannot be read", () => {
    const h = harness();
    expect(h.outbox.getState()).toEqual({ entries: [], unresolved: [], problems: [] });
  });
});
