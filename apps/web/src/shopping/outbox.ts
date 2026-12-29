import {
  cartAddRequestSchema,
  cartItemSchema,
  type CartAddRequest,
  type CartItem,
  type CartResponse,
} from "@grocery-track/shared";
import { z } from "zod";
import { ApiError, isUnreachable } from "../api/client";

// The outbox: every change to the cart is written here first and shown at once,
// then sent. With a connection that takes a moment; without one the changes wait,
// on the phone, and are sent in order when it comes back.
//
// Sending one twice is harmless, which is what makes waiting safe: a cart row's
// id is made here, on the phone, and the server adds a row with an id it has
// already seen exactly never (decision 50). So an entry is only dropped from the
// outbox once the server has answered for it, and anything in doubt is sent again.
//
// This file has no React and no browser in it; the pieces it needs (storage, the
// sender, the timer) are passed in, so its behaviour is tested as plain functions.

const addEntrySchema = z.object({
  kind: z.literal("add"),
  /** The cart row's id: the idempotency key. */
  id: z.string(),
  periodId: z.string(),
  /** Exactly what is sent. */
  body: cartAddRequestSchema,
  /** The row as the cart shows it until the server's own copy arrives. */
  item: cartItemSchema,
  /** Times the server has answered with an error of its own making (a 5xx). */
  attempts: z.number().default(0),
});
const removeEntrySchema = z.object({
  kind: z.literal("remove"),
  /** The id of the cart row to take back out. */
  id: z.string(),
  periodId: z.string(),
  /** What the row was, for a message if the removal fails. */
  name: z.string(),
  attempts: z.number().default(0),
});
export const outboxEntrySchema = z.discriminatedUnion("kind", [addEntrySchema, removeEntrySchema]);
export type OutboxEntry = z.infer<typeof outboxEntrySchema>;
export type AddEntry = z.infer<typeof addEntrySchema>;

/** A barcode scanned with no connection, which the phone could not say anything about. */
export const unresolvedScanSchema = z.object({
  /** Becomes the cart row's id when the scan is sorted out, so that is idempotent too. */
  id: z.string(),
  periodId: z.string(),
  gtin: z.string(),
  scannedAt: z.string(),
});
export type UnresolvedScan = z.infer<typeof unresolvedScanSchema>;

/** A change the server refused. Kept until the person has seen it. */
export const sendProblemSchema = z.object({
  id: z.string(),
  periodId: z.string(),
  text: z.string(),
});
export type SendProblem = z.infer<typeof sendProblemSchema>;

export const outboxStateSchema = z.object({
  entries: z.array(outboxEntrySchema),
  unresolved: z.array(unresolvedScanSchema),
  problems: z.array(sendProblemSchema),
});
export type OutboxState = z.infer<typeof outboxStateSchema>;

export const EMPTY_OUTBOX: OutboxState = { entries: [], unresolved: [], problems: [] };

/** How long to wait before trying again after the server could not be reached. */
export const RETRY_MS = 4000;
/** A change the server keeps failing on (5xx) is given up after this many answers. */
export const MAX_SERVER_FAILURES = 5;

// ---- Pure: what the queue holds, and what the cart looks like with it ----

const sameEntry = (a: OutboxEntry, b: Pick<OutboxEntry, "kind" | "id">) =>
  a.kind === b.kind && a.id === b.id;

/**
 * Queues taking a row back out. If the row's own add has not been sent yet the
 * two cancel out and nothing is sent at all, unless that add is on its way to
 * the server this moment (`sending`), in which case the removal follows it.
 */
export function withRemoval(
  entries: OutboxEntry[],
  removal: { id: string; periodId: string; name: string },
  sending: Pick<OutboxEntry, "kind" | "id"> | null,
): OutboxEntry[] {
  const unsentAdd = entries.find((entry) => entry.kind === "add" && entry.id === removal.id);
  if (unsentAdd && !(sending && sameEntry(unsentAdd, sending))) {
    return entries.filter((entry) => entry !== unsentAdd);
  }
  if (entries.some((entry) => entry.kind === "remove" && entry.id === removal.id)) return entries;
  return [...entries, { kind: "remove", attempts: 0, ...removal }];
}

export interface CartView {
  /** The cart as the person should see it, newest first. */
  items: CartItem[];
  /** Ids of rows shown that the server has not confirmed yet. */
  unsent: Set<string>;
}

/**
 * The cart as the server last gave it, with this phone's unsent changes applied:
 * rows waiting to be added are shown, rows waiting to be removed are not.
 */
export function cartWithOutbox(
  serverItems: CartItem[],
  entries: OutboxEntry[],
  periodId: string,
): CartView {
  const mine = entries.filter((entry) => entry.periodId === periodId);
  const removed = new Set(mine.flatMap((entry) => (entry.kind === "remove" ? [entry.id] : [])));
  const known = new Set(serverItems.map((item) => item.id));
  const waiting = mine
    .flatMap((entry) => (entry.kind === "add" ? [entry.item] : []))
    // Already on the server: the answer to the send has not come back yet, or
    // the send is being repeated. The server's copy is shown, once.
    .filter((item) => !known.has(item.id) && !removed.has(item.id));
  return {
    // The queue is oldest first; the cart is newest first.
    items: [...waiting.reverse(), ...serverItems.filter((item) => !removed.has(item.id))],
    unsent: new Set(waiting.map((item) => item.id)),
  };
}

/** How many of a period's changes are still waiting to be sent. */
export function waitingCount(entries: OutboxEntry[], periodId?: string): number {
  return entries.filter((entry) => periodId === undefined || entry.periodId === periodId).length;
}

// ---- What to do with the server's answer to one entry ----

export type SendOutcome =
  /** The server has it (or, for a removal, the row is gone either way). */
  | { kind: "sent" }
  /** Not this time: leave it at the head of the queue and try again later. */
  | { kind: "wait"; serverFailed: boolean }
  /** The server said no, and saying it again will not help. */
  | { kind: "refused"; message: string };

export function outcomeOfFailure(entry: OutboxEntry, error: unknown): SendOutcome {
  // The request was answered but the answer could not be read. The server has
  // acted on it; the next look at the cart shows what it did.
  if (!(error instanceof ApiError)) return { kind: "sent" };
  if (isUnreachable(error)) return { kind: "wait", serverFailed: false };
  // Signed out, or asked to slow down: nothing wrong with the change itself.
  if (error.status === 401 || error.status === 429) return { kind: "wait", serverFailed: false };
  if (error.status >= 500) return { kind: "wait", serverFailed: true };
  // A row or period that is not there is as removed as it will ever be.
  if (entry.kind === "remove" && error.status === 404) return { kind: "sent" };
  return { kind: "refused", message: error.message };
}

/** What the person is told when a change could not be made. */
export function refusalText(entry: OutboxEntry, message: string): string {
  if (entry.kind === "remove") return `Could not take ${entry.name} back out. ${message}`;
  const name = entry.item.ingredient?.name ?? entry.item.label ?? "that";
  return `${name} was not added. ${message}`;
}

// ---- The store ----

export interface OutboxDeps {
  /** The state kept from last time, or null. */
  load: () => OutboxState | null;
  save: (state: OutboxState) => void;
  /**
   * Whether this outbox may send just now: only while the person it belongs to
   * is the one signed in. Changes made by one person are never sent under
   * another's session; they wait for their owner to sign in again.
   */
  canSend: () => boolean;
  /** Sends one entry. Resolves with the cart for an add, nothing for a removal. */
  send: (entry: OutboxEntry) => Promise<CartResponse | null>;
  /**
   * Called when the server has taken an entry, just before it leaves the queue,
   * so whoever holds the cart can bring it up to date in the same step.
   */
  onSent: (entry: OutboxEntry, cart: CartResponse | null) => void;
  /** Runs `task` after `ms`; returns a function that cancels it. */
  later: (task: () => void, ms: number) => () => void;
}

export interface Outbox {
  /** The same object until something changes, so it can be subscribed to. */
  getState(): OutboxState;
  subscribe(listener: () => void): () => void;
  /** Queues a row to add and starts sending. `item` is shown meanwhile. */
  add(periodId: string, body: CartAddRequest, item: CartItem): void;
  /** Queues taking a row back out. */
  remove(periodId: string, id: string, name: string): void;
  /** Keeps a barcode scanned with no connection, to be sorted out later. */
  scanLater(periodId: string, gtin: string, id: string, scannedAt: string): void;
  /** A kept barcode has been dealt with (or given up on). */
  dropScan(id: string): void;
  dismissProblem(id: string): void;
  /** Sends what is waiting, in order, until done or stopped. Safe to call at any time. */
  flush(): Promise<void>;
  /** Reads the state again from storage: another tab has changed it. */
  reload(): void;
  /** Stops any pending retry. */
  stop(): void;
}

export function createOutbox(deps: OutboxDeps): Outbox {
  let state = deps.load() ?? EMPTY_OUTBOX;
  const listeners = new Set<() => void>();
  let sending: OutboxEntry | null = null;
  let flushing = false;
  let cancelRetry: (() => void) | null = null;

  function set(next: OutboxState) {
    state = next;
    deps.save(state);
    for (const listener of [...listeners]) listener();
  }
  const drop = (entry: OutboxEntry) => state.entries.filter((queued) => !sameEntry(queued, entry));

  async function flush() {
    if (flushing || !deps.canSend()) return;
    flushing = true;
    cancelRetry?.();
    cancelRetry = null;
    try {
      for (;;) {
        const entry = state.entries[0];
        // Asked again before every send: signing out stops the queue where it is.
        if (!entry || !deps.canSend()) break;
        sending = entry;
        let outcome: SendOutcome;
        let cart: CartResponse | null = null;
        try {
          cart = await deps.send(entry);
          outcome = { kind: "sent" };
        } catch (error) {
          outcome = outcomeOfFailure(entry, error);
        } finally {
          sending = null;
        }

        if (outcome.kind === "sent") {
          deps.onSent(entry, cart);
          set({ ...state, entries: drop(entry) });
          continue;
        }
        const failures = entry.attempts + 1;
        if (outcome.kind === "wait" && !(outcome.serverFailed && failures >= MAX_SERVER_FAILURES)) {
          if (outcome.serverFailed) {
            set({
              ...state,
              entries: state.entries.map((queued) =>
                sameEntry(queued, entry) ? { ...queued, attempts: failures } : queued,
              ),
            });
          }
          break;
        }
        const message =
          outcome.kind === "refused"
            ? outcome.message
            : "The server kept failing, so it was given up. Add it again when things settle.";
        set({
          ...state,
          entries: drop(entry),
          problems: [
            ...state.problems,
            {
              id: `${entry.kind}:${entry.id}`,
              periodId: entry.periodId,
              text: refusalText(entry, message),
            },
          ],
        });
      }
    } finally {
      flushing = false;
    }
    if (state.entries.length > 0 && !cancelRetry && deps.canSend()) {
      cancelRetry = deps.later(() => {
        cancelRetry = null;
        void flush();
      }, RETRY_MS);
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    add(periodId, body, item) {
      if (state.entries.some((entry) => entry.kind === "add" && entry.id === body.id)) return;
      set({
        ...state,
        entries: [
          ...state.entries,
          { kind: "add", id: body.id, periodId, body, item, attempts: 0 },
        ],
      });
      void flush();
    },
    remove(periodId, id, name) {
      const entries = withRemoval(state.entries, { id, periodId, name }, sending);
      if (entries === state.entries) return;
      set({ ...state, entries });
      void flush();
    },
    scanLater(periodId, gtin, id, scannedAt) {
      set({ ...state, unresolved: [...state.unresolved, { id, periodId, gtin, scannedAt }] });
    },
    dropScan(id) {
      if (!state.unresolved.some((scan) => scan.id === id)) return;
      set({ ...state, unresolved: state.unresolved.filter((scan) => scan.id !== id) });
    },
    dismissProblem(id) {
      set({ ...state, problems: state.problems.filter((problem) => problem.id !== id) });
    },
    flush,
    reload() {
      state = deps.load() ?? EMPTY_OUTBOX;
      for (const listener of [...listeners]) listener();
    },
    stop() {
      cancelRetry?.();
      cancelRetry = null;
    },
  };
}
