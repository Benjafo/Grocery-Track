import { formatAmount } from "@grocery-track/shared";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import { AppShell } from "../components/AppShell";
import { RecipeEditor } from "../recipes/RecipeEditor";
import { RecipeLineRow } from "../recipes/RecipeLineRow";
import { sourceHost, webLink } from "../recipes/recipeView";
import { useDeleteRecipe, useRecipe } from "../recipes/useRecipes";

/** One saved recipe: its ingredients, and a link to the page that has the method. */
export function RecipeDetail({ editing = false }: { editing?: boolean }) {
  const { id = "" } = useParams();
  const recipe = useRecipe(id);

  return (
    <AppShell>
      {recipe.isPending ? (
        <p className="muted">Loading the recipe…</p>
      ) : recipe.isError ? (
        <>
          <p className="status status-unreachable" role="alert">
            {recipe.error instanceof ApiError && recipe.error.status === 404
              ? "That recipe does not exist. It may have been deleted."
              : errorMessage(recipe.error)}
          </p>
          <Link className="button button-secondary" to="/recipes">
            Back to recipes
          </Link>
        </>
      ) : editing ? (
        <RecipeEditor key={recipe.data.id} start={recipe.data} recipeId={recipe.data.id} />
      ) : (
        <RecipeView id={recipe.data.id} />
      )}
    </AppShell>
  );
}

function RecipeView({ id }: { id: string }) {
  const navigate = useNavigate();
  const { data: recipe } = useRecipe(id);
  const remove = useDeleteRecipe();
  const [confirming, setConfirming] = useState(false);
  if (!recipe) return null;

  const link = webLink(recipe.sourceUrl);
  const unmatched = recipe.lines.filter((line) => line.ingredient === null).length;

  return (
    <>
      <div className="topbar">
        <Link className="back-link" to="/recipes">
          Recipes
        </Link>
        <Link className="button button-secondary button-small" to={`/recipes/${id}/edit`}>
          Edit
        </Link>
      </div>
      <h1>{recipe.title}</h1>
      {recipe.servings !== null && <p className="muted">Serves {formatAmount(recipe.servings)}</p>}

      {link && (
        <a
          className="button button-secondary button-wide"
          href={link}
          target="_blank"
          rel="noopener noreferrer"
        >
          Read the method on {sourceHost(link)}
        </a>
      )}
      {recipe.notes && <p className="recipe-notes">{recipe.notes}</p>}

      <section className="aisle">
        <h2 className="aisle-sign">
          Ingredients
          <span className="aisle-count">{recipe.lines.length}</span>
        </h2>
        {unmatched > 0 && (
          <p className="needs-note">
            {unmatched === 1 ? "1 line has" : `${unmatched} lines have`} no ingredient chosen, so
            the shopping list cannot count {unmatched === 1 ? "it" : "them"}.{" "}
            <Link to={`/recipes/${id}/edit`}>Fill in</Link>
          </p>
        )}
        {recipe.lines.length === 0 ? (
          <p className="muted">
            No ingredients yet. <Link to={`/recipes/${id}/edit`}>Add some</Link>
          </p>
        ) : (
          <ul className="shelf">
            {recipe.lines.map((line, index) => (
              <RecipeLineRow key={index} line={line} />
            ))}
          </ul>
        )}
      </section>

      <div className="danger-zone">
        {remove.isError && (
          <p className="status status-unreachable" role="alert">
            {errorMessage(remove.error)}
          </p>
        )}
        {confirming ? (
          <>
            <p>Delete “{recipe.title}”? This cannot be undone.</p>
            <div className="choice-row">
              <button
                type="button"
                className="button button-danger"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(id, { onSuccess: () => navigate("/recipes", { replace: true }) })
                }
              >
                Delete recipe
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={remove.isPending}
                onClick={() => setConfirming(false)}
              >
                Keep it
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            className="link-button link-button-danger"
            onClick={() => setConfirming(true)}
          >
            Delete this recipe
          </button>
        )}
      </div>
    </>
  );
}
