import {
  recipeDraftSchema,
  recipeListResponseSchema,
  recipeSchema,
  type RecipeImportRequest,
  type RecipeSaveRequest,
} from "@grocery-track/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";

export const RECIPES_KEY = ["recipes"] as const;
const recipeKey = (id: string) => ["recipes", id] as const;

/** The household's recipes. */
export function useRecipes() {
  return useQuery({
    queryKey: RECIPES_KEY,
    queryFn: () => api.get("/api/recipes", recipeListResponseSchema),
  });
}

export function useRecipe(id: string) {
  return useQuery({
    queryKey: recipeKey(id),
    queryFn: () => api.get(`/api/recipes/${id}`, recipeSchema),
  });
}

/** Reads a recipe from an address or pasted text into a draft. Saves nothing. */
export function useImportRecipe() {
  return useMutation({
    mutationFn: (request: RecipeImportRequest) =>
      api.post("/api/recipes/import", request, recipeDraftSchema),
  });
}

/** Saves a new recipe, or replaces an existing one when `id` is given. */
export function useSaveRecipe(id?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RecipeSaveRequest) =>
      id
        ? api.put(`/api/recipes/${id}`, body, recipeSchema)
        : api.post("/api/recipes", body, recipeSchema),
    onSuccess: (recipe) => {
      queryClient.setQueryData(recipeKey(recipe.id), recipe);
      void queryClient.invalidateQueries({ queryKey: RECIPES_KEY, exact: true });
    },
  });
}

export function useDeleteRecipe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/recipes/${id}`),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: recipeKey(id) });
      void queryClient.invalidateQueries({ queryKey: RECIPES_KEY, exact: true });
    },
  });
}
