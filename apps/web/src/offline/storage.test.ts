import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  forgetPerson,
  memoryStore,
  personKey,
  readStored,
  removeStoredUnder,
  STORED,
  writeStored,
  type KeyValueStore,
} from "./storage";

const note = z.object({ text: z.string() });
const ANA = personKey({ user: { id: "ana" }, household: { id: "home" } });
const BEN = personKey({ user: { id: "ben" }, household: { id: "home" } });

/** Every key in a store, as written. */
const keys = (store: KeyValueStore) =>
  Array.from({ length: store.length }, (_, index) => store.key(index)).sort();

describe("what is kept on the phone", () => {
  it("comes back as it was written", () => {
    const store = memoryStore();
    expect(writeStored(store, "a", { text: "hello" })).toBe(true);
    expect(readStored(store, "a", note)).toEqual({ text: "hello" });
    expect(readStored(store, "b", note)).toBeNull();
  });

  it("is treated as not there when it does not fit what is expected", () => {
    const store = memoryStore();
    // Written by an older version of the app, or damaged.
    writeStored(store, "a", { words: "hello" });
    expect(readStored(store, "a", note)).toBeNull();
    store.setItem("grocery-track:v1:b", "{not json");
    expect(readStored(store, "b", note)).toBeNull();
  });

  it("keeps to its own corner of the browser's storage", () => {
    const store = memoryStore();
    store.setItem("someone-elses-key", "theirs");
    writeStored(store, "a", { text: "ours" });
    expect(keys(store)).toEqual(["grocery-track:v1:a", "someone-elses-key"]);
    removeStoredUnder(store, "");
    expect(keys(store)).toEqual(["someone-elses-key"]);
  });

  it("does nothing, quietly, where storage is switched off or full", () => {
    expect(readStored(null, "a", note)).toBeNull();
    expect(writeStored(null, "a", { text: "x" })).toBe(false);
    const full: KeyValueStore = {
      ...memoryStore(),
      length: 0,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(writeStored(full, "a", { text: "x" })).toBe(false);
  });

  it("removes everything under a key but the one to keep", () => {
    const store = memoryStore();
    writeStored(store, STORED.trip(ANA, "one"), 1);
    writeStored(store, STORED.trip(ANA, "two"), 2);
    writeStored(store, STORED.trip(BEN, "one"), 3);
    removeStoredUnder(store, STORED.trips(ANA), STORED.trip(ANA, "two"));
    expect(keys(store)).toEqual([
      `grocery-track:v1:${STORED.trip(ANA, "two")}`,
      `grocery-track:v1:${STORED.trip(BEN, "one")}`,
    ]);
  });
});

describe("forgetting someone", () => {
  function filled() {
    const store = memoryStore();
    writeStored(store, STORED.me, { text: "ana" });
    for (const person of [ANA, BEN]) {
      writeStored(store, STORED.outbox(person), 1);
      writeStored(store, STORED.confirmed(person), 2);
      writeStored(store, STORED.trip(person, "one"), 3);
    }
    return store;
  }
  const mine = (store: KeyValueStore, person: string) =>
    keys(store)
      .filter((key) => key?.includes(person))
      .map((key) => key?.split(":").slice(3).join(":"));

  it("on signing out, removes the household's data and keeps only changes not yet sent", () => {
    const store = filled();
    forgetPerson(store, ANA, { keepOutbox: true });
    expect(readStored(store, STORED.me, note)).toBeNull();
    expect(mine(store, ANA)).toEqual(["outbox"]);
    // Someone else who uses this phone is untouched.
    expect(mine(store, BEN)).toEqual(["confirmed", "outbox", "trip:one"]);
  });

  it("on leaving for another household, keeps nothing", () => {
    const store = filled();
    forgetPerson(store, ANA, { keepOutbox: false });
    expect(mine(store, ANA)).toEqual([]);
  });

  it("files the same person in another household separately", () => {
    const elsewhere = personKey({ user: { id: "ana" }, household: { id: "cabin" } });
    expect(elsewhere).not.toBe(ANA);
    const store = filled();
    writeStored(store, STORED.outbox(elsewhere), 1);
    forgetPerson(store, ANA, { keepOutbox: false });
    expect(mine(store, elsewhere)).toEqual(["outbox"]);
  });
});
