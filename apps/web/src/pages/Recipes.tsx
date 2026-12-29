import { Link } from "react-router";
import { errorMessage } from "../api/client";
import { AppShell } from "../components/AppShell";
import { ingredientCountText } from "../recipes/recipeView";
import { useRecipes } from "../recipes/useRecipes";

/** The household's saved recipes. */
export function Recipes() {
  const recipes = useRecipes();
  const list = recipes.data?.recipes ?? [];

  return (
    <AppShell>
      <header className="masthead">
        <h1>Recipes</h1>
        {recipes.data && (
          <p className="masthead-count">
            {list.length} {list.length === 1 ? "recipe" : "recipes"}
          </p>
        )}
      </header>

      <Link className="button button-wide" to="/recipes/new">
        Add a recipe
      </Link>

      {recipes.isPending ? (
        <p className="muted">Loading your recipes…</p>
      ) : recipes.isError ? (
        <p className="status status-unreachable" role="alert">
          {errorMessage(recipes.error)}
        </p>
      ) : list.length === 0 ? (
        <div className="empty">
          <p className="empty-title">No recipes yet</p>
          <p>
            Add one from its web address, or paste its ingredient list. The app keeps the
            ingredients and a link back to the page; the method stays where you found it.
          </p>
        </div>
      ) : (
        <ul className="shelf shelf-spaced">
          {list.map((recipe) => (
            <li key={recipe.id} className="shelf-row">
              <Link className="shelf-name" to={`/recipes/${recipe.id}`}>
                <span className="shelf-name-text">
                  {recipe.title}
                  <span className="shelf-alias">{ingredientCountText(recipe.lineCount)}</span>
                </span>
                {recipe.unmatchedCount > 0 && (
                  <span className="flag">{recipe.unmatchedCount} to fill in</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
