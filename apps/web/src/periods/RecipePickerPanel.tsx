import type { Period } from "@grocery-track/shared";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { errorMessage } from "../api/client";
import { Panel } from "../components/Panel";
import { ingredientCountText } from "../recipes/recipeView";
import { useRecipes } from "../recipes/useRecipes";
import { usePlanRecipe } from "./usePeriods";

/** Past this many recipes, a box to narrow the list is worth its space. */
const FILTER_FROM = 8;

/**
 * The panel for planning recipes: the household's recipes, each added with one
 * tap for the servings it is written for. It stays open, so a week's worth can be
 * added in one go.
 */
export function RecipePickerPanel({ period, onClose }: { period: Period; onClose: () => void }) {
  const recipes = useRecipes();
  const plan = usePlanRecipe(period.id);
  const [filter, setFilter] = useState("");

  const all = recipes.data?.recipes ?? [];
  const planned = new Set(period.recipes.map((recipe) => recipe.recipeId));
  const wanted = filter.trim().toLowerCase();
  const shown = wanted ? all.filter((recipe) => recipe.title.toLowerCase().includes(wanted)) : all;

  function submit(event: FormEvent) {
    event.preventDefault();
    onClose();
  }

  return (
    <Panel title="Add recipes" onClose={onClose} onSubmit={submit}>
      {recipes.isPending ? (
        <p className="muted">Loading your recipes…</p>
      ) : recipes.isError ? (
        <p className="field-error" role="alert">
          {errorMessage(recipes.error)}
        </p>
      ) : all.length === 0 ? (
        <p className="panel-note">
          You have no recipes yet. <Link to="/recipes/new">Add a recipe</Link> first, then plan it
          here.
        </p>
      ) : (
        <div className="picker">
          {all.length >= FILTER_FROM && (
            <>
              <label className="visually-hidden" htmlFor="recipe-filter">
                Find a recipe
              </label>
              <input
                id="recipe-filter"
                type="search"
                placeholder="Find a recipe"
                autoComplete="off"
                enterKeyHint="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
            </>
          )}
          {shown.length === 0 ? (
            <p className="muted small">No recipe matches “{filter.trim()}”.</p>
          ) : (
            <ul className="shelf picker-results picker-scroll">
              {shown.map((recipe) => {
                const added = planned.has(recipe.id);
                return (
                  <li key={recipe.id} className="shelf-row">
                    <button
                      type="button"
                      className="shelf-name"
                      disabled={added || plan.isPending}
                      onClick={() => plan.mutate({ recipeId: recipe.id })}
                    >
                      <span className="shelf-name-text">
                        {recipe.title}
                        <span className="shelf-alias">{ingredientCountText(recipe.lineCount)}</span>
                      </span>
                      {added ? (
                        <span className="mark-ok">Added</span>
                      ) : (
                        <span className="add-mark">Add</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {plan.isError && (
        <p className="field-error" role="alert">
          {errorMessage(plan.error)}
        </p>
      )}

      <button className="button button-wide" type="submit">
        Done
      </button>
    </Panel>
  );
}
