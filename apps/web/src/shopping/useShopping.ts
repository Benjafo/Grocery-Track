import {
  cartAddRequestSchema,
  cartResponseSchema,
  cookedResponseSchema,
  finishTripResponseSchema,
  productLookupSchema,
  type CartResponse,
  type ProductLookup,
  type ProductOverrideRequest,
} from "@grocery-track/shared";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { api, ApiError } from "../api/client";
import { PANTRY_KEY } from "../pantry/usePantry";
import { LIVE_REFETCH_MS, periodKey, PERIODS_KEY } from "../periods/usePeriods";

const cartKey = (periodId: string) => ["periods", periodId, "cart"] as const;
const productKey = (gtin: string) => ["products", gtin] as const;

/** What a cart request looks like before the schema fills in its defaults. */
export type CartAdd = z.input<typeof cartAddRequestSchema>;

/**
 * What is in the cart on this trip. Asked again every few seconds, so what
 * someone else in the household adds shows up without a reload.
 */
export function useCart(periodId: string) {
  return useQuery({
    queryKey: cartKey(periodId),
    queryFn: () => api.get(`/api/periods/${periodId}/cart`, cartResponseSchema),
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: LIVE_REFETCH_MS,
  });
}

/** After the cart changes: the report, the period's status and the list are out of date. */
function tripChanged(queryClient: QueryClient, periodId: string) {
  // The plan, the report and the cart all sit under the period's key.
  void queryClient.invalidateQueries({ queryKey: periodKey(periodId) });
  void queryClient.invalidateQueries({ queryKey: PERIODS_KEY, exact: true });
}

/**
 * Puts something in the cart. The row's id is made here, once per add, so trying
 * again after a dropped connection cannot add it twice.
 */
export function useAddToCart(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CartAdd) =>
      api.post(`/api/periods/${periodId}/cart`, body, cartResponseSchema),
    // Only when the server was not reached at all; its own answers are final.
    retry: (failures, error) => failures < 2 && error instanceof ApiError && error.status === 0,
    onSuccess: (cart) => {
      queryClient.setQueryData<CartResponse>(cartKey(periodId), cart);
      tripChanged(queryClient, periodId);
    },
  });
}

export function useRemoveFromCart(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => api.delete(`/api/periods/${periodId}/cart/${itemId}`),
    onSuccess: (_data, itemId) => {
      queryClient.setQueryData<CartResponse>(cartKey(periodId), (cart) =>
        cart ? { items: cart.items.filter((item) => item.id !== itemId) } : cart,
      );
      tripChanged(queryClient, periodId);
    },
  });
}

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

/**
 * Returns a function that says what a scanned barcode is. A barcode this
 * household has confirmed is answered from memory, so scanning it again is
 * instant; anything else is asked afresh, since someone else may have confirmed
 * it meanwhile. Either way the server decides what goes in the cart.
 */
export function useProductLookup() {
  const queryClient = useQueryClient();
  return async (gtin: string): Promise<ProductLookup> => {
    const known = queryClient.getQueryData<ProductLookup>(productKey(gtin));
    if (known?.confirmed) return known;
    const lookup = await api.get(`/api/products/${gtin}`, productLookupSchema);
    if (lookup.confirmed) queryClient.setQueryData(productKey(gtin), lookup);
    return lookup;
  };
}

/** Records this household's answer for a barcode. */
export function useConfirmProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: { gtin: string; body: ProductOverrideRequest }) =>
      api.put(`/api/products/${change.gtin}/override`, change.body, productLookupSchema),
    onSuccess: (lookup) => queryClient.setQueryData(productKey(lookup.gtin), lookup),
  });
}
