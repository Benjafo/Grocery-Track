import {
  cartResponseSchema,
  confirmedProductsResponseSchema,
  cookedResponseSchema,
  finishTripResponseSchema,
  productLookupSchema,
  tripReport,
  tripResponseSchema,
  type CartItem,
  type ConfirmedProductsResponse,
  type NeedsReport,
  type ProductLookup,
  type ProductOverrideRequest,
  type TripResponse,
} from "@grocery-track/shared";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import { api, ApiError } from "../api/client";
import { connection, useReachable } from "../api/connection";
import { ME_KEY, rememberedMe, useSignedIn } from "../auth/useMe";
import {
  browserStore,
  memoryStore,
  personKey,
  readStored,
  removeStoredUnder,
  STORED,
  writeStored,
} from "../offline/storage";
import { PANTRY_KEY } from "../pantry/usePantry";
import { LIVE_REFETCH_MS, periodKey, PERIODS_KEY } from "../periods/usePeriods";
import {
  cartWithOutbox,
  createOutbox,
  EMPTY_OUTBOX,
  outboxStateSchema,
  waitingCount,
  type Outbox,
  type OutboxEntry,
  type OutboxState,
  type SendProblem,
  type UnresolvedScan,
} from "./outbox";
import { cartItemName, type CartChange } from "./shoppingView";

const tripKey = (periodId: string) => [...periodKey(periodId), "trip"] as const;
const CONFIRMED_KEY = ["products", "confirmed"] as const;

// How long a request made while shopping may hang before the server is taken to
// be out of reach. A weak signal in a shop hangs more often than it fails.
const POLL_TIMEOUT_MS = 8000;
const SEND_TIMEOUT_MS = 10_000;
/** A first lookup can wait on an outside product database and the mapper. */
const LOOKUP_TIMEOUT_MS = 25_000;

// ---- The trip, kept on the phone ----

const storedTripSchema = z.object({ trip: tripResponseSchema, savedAt: z.number() });

/** Keeps the trip that is open, and only that one. */
function keepTrip(person: string, periodId: string, trip: TripResponse): void {
  const store = browserStore();
  removeStoredUnder(store, STORED.trips(person), STORED.trip(person, periodId));
  writeStored(store, STORED.trip(person, periodId), { trip, savedAt: Date.now() });
}

/** The key everything is kept under for whoever is signed in, or null. */
function usePerson(): string | null {
  const me = useSignedIn();
  return me ? personKey(me) : null;
}

/**
 * The trip: plan, pantry and cart in one answer. Asked for again every few
 * seconds, so what someone else in the household adds shows up without a reload.
 * Each answer is kept on the phone, and the last one is what a page opened with
 * no connection starts from.
 */
export function useTrip(periodId: string) {
  const person = usePerson();
  const kept = useMemo(
    () =>
      person ? readStored(browserStore(), STORED.trip(person, periodId), storedTripSchema) : null,
    [person, periodId],
  );
  return useQuery({
    queryKey: tripKey(periodId),
    queryFn: async () => {
      const trip = await api.get(`/api/periods/${periodId}/trip`, tripResponseSchema, {
        timeoutMs: POLL_TIMEOUT_MS,
      });
      if (person) keepTrip(person, periodId, trip);
      return trip;
    },
    initialData: kept?.trip,
    initialDataUpdatedAt: kept?.savedAt,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: LIVE_REFETCH_MS,
    retry: false,
  });
}

// ---- The outbox, one per signed-in person ----

const outboxes = new Map<string, Outbox>();

/** After the cart changes: the plan screen, its status and the lists are out of date. */
function tripChanged(queryClient: QueryClient, periodId: string) {
  // The plan, the report and the trip all sit under the period's key.
  void queryClient.invalidateQueries({ queryKey: periodKey(periodId) });
  void queryClient.invalidateQueries({ queryKey: PERIODS_KEY, exact: true });
}

function send(entry: OutboxEntry) {
  const cart = `/api/periods/${entry.periodId}/cart`;
  const options = { timeoutMs: SEND_TIMEOUT_MS };
  return entry.kind === "add"
    ? api.post(cart, entry.body, cartResponseSchema, options)
    : api.delete(`${cart}/${entry.id}`, options).then(() => null);
}

function outboxFor(person: string, queryClient: QueryClient): Outbox {
  const existing = outboxes.get(person);
  if (existing) return existing;

  // Where storage is switched off the outbox still works, for as long as the page is open.
  const store = browserStore() ?? memoryStore();
  const outbox = createOutbox({
    canSend() {
      const me = rememberedMe();
      return me !== null && personKey(me) === person;
    },
    load: () => readStored(store, STORED.outbox(person), outboxStateSchema),
    save: (state) => void writeStored(store, STORED.outbox(person), state),
    send: (entry) =>
      send(entry).catch((error: unknown) => {
        // The session has ended. Ask who is signed in, which shows the sign-in
        // page; the change waits here until its owner is back.
        if (error instanceof ApiError && error.status === 401) {
          void queryClient.invalidateQueries({ queryKey: ME_KEY });
        }
        throw error;
      }),
    onSent(entry, cart) {
      const key = tripKey(entry.periodId);
      // An answer to a question asked before this change would undo it on screen.
      void queryClient.cancelQueries({ queryKey: key });
      const trip = queryClient.setQueryData<TripResponse>(key, (held) =>
        held
          ? {
              ...held,
              cart: cart ? cart.items : held.cart.filter((item) => item.id !== entry.id),
            }
          : held,
      );
      if (trip) keepTrip(person, entry.periodId, trip);
      tripChanged(queryClient, entry.periodId);
    },
    later: (task, ms) => {
      const timer = window.setTimeout(task, ms);
      return () => window.clearTimeout(timer);
    },
  });
  outboxes.set(person, outbox);
  return outbox;
}

/** The signed-in person's outbox. Null only when nobody is signed in. */
function useOutbox(): Outbox | null {
  const person = usePerson();
  const queryClient = useQueryClient();
  return useMemo(() => (person ? outboxFor(person, queryClient) : null), [person, queryClient]);
}

const noOutbox = () => () => undefined;
const emptyState = () => EMPTY_OUTBOX;

function useOutboxState(outbox: Outbox | null): OutboxState {
  return useSyncExternalStore(
    outbox?.subscribe ?? noOutbox,
    outbox?.getState ?? emptyState,
    emptyState,
  );
}

/**
 * Keeps the outbox moving on every signed-in screen: sends what is waiting when
 * the server comes back within reach, when the app is brought back to the front,
 * and picks up changes made in another tab.
 */
export function useOutboxSync(): { waiting: number } {
  const outbox = useOutbox();
  const person = usePerson();
  const reachable = useReachable();
  const state = useOutboxState(outbox);

  useEffect(() => {
    if (outbox && reachable) void outbox.flush();
  }, [outbox, reachable]);

  useEffect(() => {
    if (!outbox || !person) return;
    const front = () => {
      if (document.visibilityState === "visible") void outbox.flush();
    };
    const changedElsewhere = (event: StorageEvent) => {
      if (event.key?.endsWith(STORED.outbox(person))) outbox.reload();
    };
    document.addEventListener("visibilitychange", front);
    window.addEventListener("storage", changedElsewhere);
    return () => {
      document.removeEventListener("visibilitychange", front);
      window.removeEventListener("storage", changedElsewhere);
    };
  }, [outbox, person]);

  return { waiting: waitingCount(state.entries) };
}

// ---- The shopping screen's view of it all ----

export interface TripView {
  /** What is left to get, worked out here from the plan and the cart as shown. */
  report: NeedsReport;
  /** The cart with this phone's unsent changes applied, newest first. */
  items: CartItem[];
  /** Ids of rows shown that the server has not confirmed yet. */
  unsent: Set<string>;
  /** How many changes to this trip are waiting to be sent. */
  waiting: number;
  /** Barcodes scanned with no connection, not yet sorted out. */
  unresolved: UnresolvedScan[];
  /** Changes the server refused, until dismissed. */
  problems: SendProblem[];
}

/**
 * The trip as the person should see it now: the server's last answer with this
 * phone's own unsent changes on top. The list is worked out with the same
 * function the server uses (rule 2), so it follows the cart with or without a
 * connection.
 */
export function useTripView(periodId: string, trip: TripResponse): TripView {
  const state = useOutboxState(useOutbox());
  return useMemo(() => {
    const cart = cartWithOutbox(trip.cart, state.entries, periodId);
    return {
      report: tripReport(trip.plan, cart.items, trip.stockedExtraIds),
      items: cart.items,
      unsent: cart.unsent,
      waiting: waitingCount(state.entries, periodId),
      unresolved: state.unresolved.filter((scan) => scan.periodId === periodId),
      problems: state.problems.filter((problem) => problem.periodId === periodId),
    };
  }, [trip, state, periodId]);
}

/**
 * Changes to the cart. Each is shown at once and sent in the background; none
 * of these waits for the server or can fail on the spot.
 */
export function useCartActions(periodId: string) {
  const outbox = useOutbox();
  const who = useSignedIn()?.user.displayName ?? null;
  return useMemo(
    () => ({
      /** What every new row starts from: a fresh id, who, and when. */
      by: (id: string = crypto.randomUUID()) => ({ id, who, at: new Date().toISOString() }),
      /** Puts a row in the cart, and returns it as shown. */
      add(change: CartChange): CartItem {
        outbox?.add(periodId, change.body, change.item);
        return change.item;
      },
      remove: (item: CartItem) => outbox?.remove(periodId, item.id, cartItemName(item)),
      /** Keeps a barcode that could not be looked up, to sort out when the connection is back. */
      scanLater: (gtin: string) =>
        outbox?.scanLater(periodId, gtin, crypto.randomUUID(), new Date().toISOString()),
      dropScan: (id: string) => outbox?.dropScan(id),
      dismissProblem: (id: string) => outbox?.dismissProblem(id),
    }),
    [outbox, periodId, who],
  );
}
export type CartActions = ReturnType<typeof useCartActions>;

/** Moves the cart into the pantry and marks the period done. */
export function useFinishTrip(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post(`/api/periods/${periodId}/finish`, undefined, finishTripResponseSchema),
    onSuccess: () => {
      tripChanged(queryClient, periodId);
      void queryClient.invalidateQueries({ queryKey: PANTRY_KEY });
    },
  });
}

/** Marks a planned recipe cooked, which takes what it used out of the pantry. */
export function useMarkCooked(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recipeId: string) =>
      api.post(
        `/api/periods/${periodId}/recipes/${recipeId}/cooked`,
        undefined,
        cookedResponseSchema,
      ),
    onSuccess: () => {
      tripChanged(queryClient, periodId);
      void queryClient.invalidateQueries({ queryKey: PANTRY_KEY });
    },
  });
}

// ---- Barcodes ----

/**
 * The barcodes this household has confirmed, fetched when shopping mode opens
 * and kept on the phone. It is what lets a product scanned before go straight
 * into the cart with no connection to ask over.
 */
export function useConfirmedProducts() {
  const person = usePerson();
  const kept = useMemo(
    () =>
      person
        ? readStored(browserStore(), STORED.confirmed(person), confirmedProductsResponseSchema)
        : null,
    [person],
  );
  return useQuery({
    queryKey: CONFIRMED_KEY,
    queryFn: async () => {
      const list = await api.get("/api/products/confirmed", confirmedProductsResponseSchema, {
        timeoutMs: POLL_TIMEOUT_MS,
      });
      if (person) writeStored(browserStore(), STORED.confirmed(person), list);
      return list;
    },
    initialData: kept ?? undefined,
    // What was kept is a starting point; the server is asked as soon as it can be.
    initialDataUpdatedAt: 0,
    staleTime: 60_000,
    retry: false,
  });
}

/** Adds one answer to the confirmed barcodes held in memory and on the phone. */
function rememberConfirmed(queryClient: QueryClient, person: string | null, lookup: ProductLookup) {
  const list = queryClient.setQueryData<ConfirmedProductsResponse>(CONFIRMED_KEY, (held) => ({
    products: [lookup, ...(held?.products ?? []).filter((known) => known.gtin !== lookup.gtin)],
  }));
  if (person && list) writeStored(browserStore(), STORED.confirmed(person), list);
}

/**
 * Returns a function that says what a scanned barcode is. A barcode this
 * household has confirmed is answered from what the phone holds, at once and
 * with no connection; anything else is asked of the server, since someone else
 * may have confirmed it meanwhile. Either way the server decides what goes in
 * the cart. Rejects with an unreachable error when the server had to be asked
 * and could not be.
 */
export function useProductLookup() {
  const queryClient = useQueryClient();
  const person = usePerson();
  return async (gtin: string): Promise<ProductLookup> => {
    const held = queryClient.getQueryData<ConfirmedProductsResponse>(CONFIRMED_KEY);
    const known = held?.products.find((product) => product.gtin === gtin);
    if (known) return known;
    // Known to be out of reach: say so at once. A first lookup is allowed a long
    // wait, and nobody should stand in an aisle for it when it cannot succeed.
    // The barcode is kept and asked about when the server is back.
    if (!connection.reachable) throw new ApiError(0, "Could not reach the server.");
    const lookup = await api.get(`/api/products/${gtin}`, productLookupSchema, {
      timeoutMs: LOOKUP_TIMEOUT_MS,
    });
    if (lookup.confirmed) rememberConfirmed(queryClient, person, lookup);
    return lookup;
  };
}

/** Records this household's answer for a barcode. */
export function useConfirmProduct() {
  const queryClient = useQueryClient();
  const person = usePerson();
  return useMutation({
    mutationFn: (change: { gtin: string; body: ProductOverrideRequest }) =>
      api.put(`/api/products/${change.gtin}/override`, change.body, productLookupSchema, {
        timeoutMs: SEND_TIMEOUT_MS,
      }),
    onSuccess: (lookup) => rememberConfirmed(queryClient, person, lookup),
  });
}
