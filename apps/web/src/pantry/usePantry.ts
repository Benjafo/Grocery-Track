import {
  ingredientSearchResponseSchema,
  pantryItemSchema,
  pantryResponseSchema,
  type PantryItem,
  type PantryResponse,
  type Quantity,
} from "@grocery-track/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../api/client";

export const PANTRY_KEY = ["pantry"] as const;
const STEP_KEY = ["pantry", "step"] as const;

/** The household's pantry. */
export function usePantry() {
  return useQuery({
    queryKey: PANTRY_KEY,
    queryFn: () => api.get("/api/pantry", pantryResponseSchema),
  });
}

/** `value`, but only after it has stopped changing for `delayMs`. */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/** Catalogue ingredients matching what is being typed. */
export function useIngredientSearch(text: string) {
  const query = useDebounced(text.trim(), 150);
  return useQuery({
    queryKey: ["ingredients", query],
    queryFn: () =>
      api.get(
        `/api/ingredients?${new URLSearchParams({ q: query, limit: "12" })}`,
        ingredientSearchResponseSchema,
      ),
    enabled: query.length > 0,
    // The catalogue rarely changes; keep showing the last results while typing on.
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}

/** Puts a changed item into the cached pantry, or adds it. */
function withItem(pantry: PantryResponse | undefined, item: PantryItem): PantryResponse {
  const items = pantry?.items ?? [];
  const exists = items.some((entry) => entry.ingredient.id === item.ingredient.id);
  return {
    items: exists
      ? items.map((entry) => (entry.ingredient.id === item.ingredient.id ? item : entry))
      : [...items, item],
  };
}

/** Add to the pantry (in any comparable unit), or set the total outright. */
export function useSaveAmount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: { ingredientId: string; mode: "add" | "set"; quantity: Quantity }) =>
      change.mode === "add"
        ? api.post(`/api/pantry/${change.ingredientId}/adjust`, change.quantity, pantryItemSchema)
        : api.put(`/api/pantry/${change.ingredientId}`, change.quantity, pantryItemSchema),
    onSuccess: (item) => {
      queryClient.setQueryData<PantryResponse>(PANTRY_KEY, (pantry) => withItem(pantry, item));
    },
  });
}

/**
 * One tap of plus or minus on a pantry row, in the row's own unit. The row changes
 * at once; the server is the judge, and its answer replaces the estimate once the
 * last tap in a burst has landed.
 */
export function useStepAmount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: STEP_KEY,
    mutationFn: (step: { item: PantryItem; by: number }) =>
      api.post(
        `/api/pantry/${step.item.ingredient.id}/adjust`,
        { amount: step.by, unit: step.item.unit },
        pantryItemSchema,
      ),
    onMutate: async (step) => {
      await queryClient.cancelQueries({ queryKey: PANTRY_KEY });
      queryClient.setQueryData<PantryResponse>(PANTRY_KEY, (pantry) => {
        const current = pantry?.items.find(
          (entry) => entry.ingredient.id === step.item.ingredient.id,
        );
        if (!current) return pantry;
        // Same unit in and out, so this is plain addition, not a unit conversion.
        const amount = Math.max(0, Math.round((current.amount + step.by) * 1000) / 1000);
        return withItem(pantry, { ...current, amount });
      });
    },
    onSettled: () => {
      // While more taps are in flight, an older answer would make the number jump back.
      if (queryClient.isMutating({ mutationKey: STEP_KEY }) === 1) {
        void queryClient.invalidateQueries({ queryKey: PANTRY_KEY });
      }
    },
  });
}

export function useRemoveItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ingredientId: string) => api.delete(`/api/pantry/${ingredientId}`),
    onSuccess: (_data, ingredientId) => {
      queryClient.setQueryData<PantryResponse>(PANTRY_KEY, (pantry) => ({
        items: (pantry?.items ?? []).filter((entry) => entry.ingredient.id !== ingredientId),
      }));
    },
  });
}
