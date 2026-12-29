import { meResponseSchema, type MeResponse } from "@grocery-track/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../api/client";

export const ME_KEY = ["me"] as const;

/** The signed-in user and household, or null when nobody is signed in. */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<MeResponse | null> => {
      try {
        return await api.get("/api/me", meResponseSchema);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

/** Stores a fresh `me` (after sign-in or joining a household) or clears it (after sign-out). */
export function useSetMe() {
  const queryClient = useQueryClient();
  return (me: MeResponse | null) => queryClient.setQueryData(ME_KEY, me);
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
