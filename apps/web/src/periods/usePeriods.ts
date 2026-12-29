import {
  periodListResponseSchema,
  periodNeedsResponseSchema,
  periodSchema,
  type Period,
  type PeriodExtraSaveRequest,
  type PeriodSaveRequest,
} from "@grocery-track/shared";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../api/client";

export const PERIODS_KEY = ["periods"] as const;
export const periodKey = (id: string) => ["periods", id] as const;
const needsKey = (id: string) => ["periods", id, "needs"] as const;

/** How often a shopping screen asks again, so two people shopping stay in step. */
export const LIVE_REFETCH_MS = 5000;

/** The household's shopping periods, latest first. */
export function usePeriods() {
  return useQuery({
    queryKey: PERIODS_KEY,
    queryFn: () => api.get("/api/periods", periodListResponseSchema),
  });
}

export function usePeriod(id: string) {
  return useQuery({
    queryKey: periodKey(id),
    queryFn: () => api.get(`/api/periods/${id}`, periodSchema),
  });
}

/**
 * The needs report. It depends on the pantry, the recipes and the cart as well as
 * the plan, so it is fetched afresh every time it is opened. With `live`, it is
 * also fetched every few seconds while the screen is in front.
 */
export function usePeriodNeeds(id: string, options: { live?: boolean } = {}) {
  return useQuery({
    queryKey: needsKey(id),
    queryFn: () => api.get(`/api/periods/${id}/needs`, periodNeedsResponseSchema),
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: options.live ? LIVE_REFETCH_MS : false,
  });
}

/** After a change to a plan: the list's counts and the report are out of date. */
function planChanged(queryClient: QueryClient, id: string, period?: Period) {
  if (period) queryClient.setQueryData(periodKey(id), period);
  else void queryClient.invalidateQueries({ queryKey: periodKey(id), exact: true });
  void queryClient.invalidateQueries({ queryKey: PERIODS_KEY, exact: true });
  void queryClient.invalidateQueries({ queryKey: needsKey(id) });
}

/** Creates a period, or changes the name and days of an existing one when `id` is given. */
export function useSavePeriod(id?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PeriodSaveRequest) =>
      id
        ? api.put(`/api/periods/${id}`, body, periodSchema)
        : api.post("/api/periods", body, periodSchema),
    onSuccess: (period) => planChanged(queryClient, period.id, period),
  });
}

export function useDeletePeriod() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/periods/${id}`),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: periodKey(id) });
      void queryClient.invalidateQueries({ queryKey: PERIODS_KEY, exact: true });
    },
  });
}

/** Plans a recipe for the period, or changes its servings. No servings: as written. */
export function usePlanRecipe(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: { recipeId: string; servings?: number }) =>
      api.put(
        `/api/periods/${periodId}/recipes/${change.recipeId}`,
        change.servings === undefined ? {} : { servings: change.servings },
        periodSchema,
      ),
    onSuccess: (period) => planChanged(queryClient, periodId, period),
  });
}

const STEP_KEY = ["periods", "step-servings"] as const;

/**
 * One tap of plus or minus on a planned recipe's servings. The row changes at
 * once, and the server's answer replaces it once the last tap in a burst has landed.
 */
export function useStepServings(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: STEP_KEY,
    mutationFn: (step: { recipeId: string; servings: number }) =>
      api.put(
        `/api/periods/${periodId}/recipes/${step.recipeId}`,
        { servings: step.servings },
        periodSchema,
      ),
    onMutate: async (step) => {
      await queryClient.cancelQueries({ queryKey: periodKey(periodId), exact: true });
      queryClient.setQueryData<Period>(periodKey(periodId), (period) =>
        period
          ? {
              ...period,
              recipes: period.recipes.map((recipe) =>
                recipe.recipeId === step.recipeId ? { ...recipe, servings: step.servings } : recipe,
              ),
            }
          : period,
      );
    },
    onSettled: () => {
      // While more taps are in flight, an older answer would make the number jump back.
      if (queryClient.isMutating({ mutationKey: STEP_KEY }) === 1)
        planChanged(queryClient, periodId);
    },
  });
}

export function useUnplanRecipe(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recipeId: string) => api.delete(`/api/periods/${periodId}/recipes/${recipeId}`),
    onSuccess: (_data, recipeId) => {
      queryClient.setQueryData<Period>(periodKey(periodId), (period) =>
        period
          ? { ...period, recipes: period.recipes.filter((recipe) => recipe.recipeId !== recipeId) }
          : period,
      );
      planChanged(queryClient, periodId);
    },
  });
}

/** Adds an extra, or changes one when `extraId` is given. */
export function useSaveExtra(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: { extraId?: string; body: PeriodExtraSaveRequest }) =>
      change.extraId
        ? api.put(`/api/periods/${periodId}/extras/${change.extraId}`, change.body, periodSchema)
        : api.post(`/api/periods/${periodId}/extras`, change.body, periodSchema),
    onSuccess: (period) => planChanged(queryClient, periodId, period),
  });
}

export function useRemoveExtra(periodId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (extraId: string) => api.delete(`/api/periods/${periodId}/extras/${extraId}`),
    onSuccess: (_data, extraId) => {
      queryClient.setQueryData<Period>(periodKey(periodId), (period) =>
        period
          ? { ...period, extras: period.extras.filter((extra) => extra.id !== extraId) }
          : period,
      );
      planChanged(queryClient, periodId);
    },
  });
}
