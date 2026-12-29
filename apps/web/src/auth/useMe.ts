import { meResponseSchema, type MeResponse } from "@grocery-track/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, isUnreachable } from "../api/client";
import {
  browserStore,
  forgetPerson,
  personKey,
  readStored,
  STORED,
  writeStored,
} from "../offline/storage";

export const ME_KEY = ["me"] as const;
const ME_TIMEOUT_MS = 8000;

// Who was last signed in on this phone is kept, so that a page opened with no
// connection still knows whose shopping trip to show. It says nothing about
// whether the session is still good: only the server can say that, and every
// request still needs the session cookie. It is removed on signing out.

let remembered: MeResponse | null | undefined;

/** Who was last known to be signed in here, or null. */
export function rememberedMe(): MeResponse | null {
  if (remembered === undefined) {
    remembered = readStored(browserStore(), STORED.me, meResponseSchema);
  }
  return remembered;
}

/** Records who is signed in now, or that nobody is. */
function remember(me: MeResponse | null): void {
  const before = rememberedMe();
  const store = browserStore();
  if (before && (me === null || personKey(me) !== personKey(before))) {
    // Signed out: changes not yet sent wait for the next sign-in. Moved to
    // another household: nothing kept for the old one applies any more.
    forgetPerson(store, personKey(before), { keepOutbox: me === null });
  }
  if (me) writeStored(store, STORED.me, me);
  remembered = me;
}

/** The signed-in user and household, or null when nobody is signed in. */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<MeResponse | null> => {
      try {
        // With a limit: on a dead signal a request can hang instead of failing,
        // and the app must not sit waiting to learn who is using it.
        const me = await api.get("/api/me", meResponseSchema, { timeoutMs: ME_TIMEOUT_MS });
        remember(me);
        return me;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          remember(null);
          return null;
        }
        throw error;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Who to treat as signed in: what the server last said. Until it has answered,
 * and for as long as it cannot be reached, that is whoever was signed in on this
 * phone before, so the app opens at once and opens with no connection. The
 * moment the server says otherwise (a 401) that person is forgotten.
 * Undefined while the first answer is awaited and nobody is remembered; null
 * for nobody.
 */
export function useSignedIn(): MeResponse | null | undefined {
  const me = useMe();
  if (me.data !== undefined) return me.data;
  if (me.isPending) return rememberedMe() ?? undefined;
  return isUnreachable(me.error) ? rememberedMe() : null;
}

/** Stores a fresh `me` (after sign-in or joining a household) or clears it (after sign-out). */
export function useSetMe() {
  const queryClient = useQueryClient();
  return (me: MeResponse | null) => {
    remember(me);
    queryClient.setQueryData(ME_KEY, me);
  };
}

/**
 * Where to send the user after signing in. Only same-site paths are honoured, so a
 * crafted link cannot bounce someone to another website.
 */
export function safeNextPath(next: string | null): string {
  if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")) {
    return next;
  }
  return "/";
}
