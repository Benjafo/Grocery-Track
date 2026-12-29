import type { z } from "zod";

// What the app keeps on the phone so that a shopping trip survives a lost
// connection and a reloaded page: the signed-in person, the trip that is open,
// the barcodes the household has confirmed, and changes not yet sent.
//
// It is the household's own data in the browser's storage for this site, so it
// is removed when the person signs out (see `forgetPerson`). Everything read
// back is checked against a schema: anything that does not fit, from an older
// version of the app or a damaged entry, is treated as not there.

/** The part of `Storage` used here, so tests can pass a plain stand-in. */
export interface KeyValueStore {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PREFIX = "grocery-track:v1:";

/** The browser's storage, or null where it is switched off (some private modes). */
export function browserStore(): KeyValueStore | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A store that lives only as long as the page: the fallback, and what tests use. */
export function memoryStore(): KeyValueStore {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    key: (index) => [...entries.keys()][index] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

export function readStored<Schema extends z.ZodType>(
  store: KeyValueStore | null,
  key: string,
  schema: Schema,
): z.infer<Schema> | null {
  if (!store) return null;
  try {
    const raw = store.getItem(PREFIX + key);
    if (raw === null) return null;
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** False when the value could not be kept (storage full or switched off). */
export function writeStored(store: KeyValueStore | null, key: string, value: unknown): boolean {
  if (!store) return false;
  try {
    store.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeStored(store: KeyValueStore | null, key: string): void {
  try {
    store?.removeItem(PREFIX + key);
  } catch {
    // Nothing to remove from a store that cannot be used.
  }
}

/** Removes every entry whose key starts with `keyStart`, except `keep`. */
export function removeStoredUnder(
  store: KeyValueStore | null,
  keyStart: string,
  keep?: string,
): void {
  if (!store) return;
  try {
    const doomed: string[] = [];
    for (let index = 0; index < store.length; index++) {
      const key = store.key(index);
      if (key?.startsWith(PREFIX + keyStart) && key !== PREFIX + keep) doomed.push(key);
    }
    for (const key of doomed) store.removeItem(key);
  } catch {
    // As above.
  }
}

// ---- The keys ----

export const STORED = {
  /** Who was last signed in on this phone. */
  me: "me",
  /** Changes made while shopping that the server has not yet confirmed. */
  outbox: (person: string) => `${person}:outbox`,
  /** The barcodes the household has confirmed. */
  confirmed: (person: string) => `${person}:confirmed`,
  /** The trip last opened: one at a time. */
  trip: (person: string, periodId: string) => `${person}:trip:${periodId}`,
  trips: (person: string) => `${person}:trip:`,
  everything: (person: string) => `${person}:`,
};

/**
 * The name everything kept for someone is filed under: the person and the
 * household together, since what is kept is the household's data as that person
 * may see it. Joining another household starts a fresh set.
 */
export function personKey(me: { user: { id: string }; household: { id: string } }): string {
  return `${me.user.id}.${me.household.id}`;
}

/**
 * Removes what was kept for a person. On signing out, changes still waiting to
 * be sent are kept: they are that person's alone, and are sent when they sign in
 * again. On leaving for another household, nothing is kept.
 */
export function forgetPerson(
  store: KeyValueStore | null,
  person: string | null,
  options: { keepOutbox: boolean },
): void {
  removeStored(store, STORED.me);
  if (person === null) return;
  removeStoredUnder(
    store,
    STORED.everything(person),
    options.keepOutbox ? STORED.outbox(person) : undefined,
  );
}
