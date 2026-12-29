import { formatAmount, type PeriodRecipe } from "@grocery-track/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { errorMessage } from "../api/client";
import { Panel } from "../components/Panel";
import { amountForEditing } from "../recipes/recipeView";
import { readServings } from "./periodView";
import { usePlanRecipe, useUnplanRecipe } from "./usePeriods";

interface ServingsPanelProps {
  periodId: string;
  recipe: PeriodRecipe;
  /** Called with a short confirmation after a change, or with null when dismissed. */
  onClose: (confirmation: string | null) => void;
}

/** The panel for one planned recipe: how many servings to cook, or take it out. */
export function ServingsPanel({ periodId, recipe, onClose }: ServingsPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const plan = usePlanRecipe(periodId);
  const unplan = useUnplanRecipe(periodId);
  const busy = plan.isPending || unplan.isPending;

  const scalable = recipe.recipeServings !== null;
  const [text, setText] = useState(
    scalable ? amountForEditing(recipe.servings ?? recipe.recipeServings ?? 1) : "",
  );
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!scalable) return onClose(null);
    const entry = readServings(text);
    if (!entry.ok) return setProblem(entry.message);
    setProblem(null);
    plan.mutate(
      { recipeId: recipe.recipeId, servings: entry.servings },
      {
        onSuccess: () => onClose(`${recipe.title} is planned for ${formatAmount(entry.servings)}.`),
        onError: (error) => setProblem(errorMessage(error)),
      },
    );
  }

  function remove() {
    unplan.mutate(recipe.recipeId, {
      onSuccess: () => onClose(`Took ${recipe.title} out of this period.`),
      onError: (error) => setProblem(errorMessage(error)),
    });
  }

  return (
    <Panel title={recipe.title} onClose={() => onClose(null)} onSubmit={submit}>
      {scalable ? (
        <label className="amount-entry">
          <span className="amount-entry-label">
            How many servings to cook. As written, the recipe serves{" "}
            {formatAmount(recipe.recipeServings ?? 1)}.
          </span>
          <input
            ref={inputRef}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onFocus={(event) => event.target.select()}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? errorId : undefined}
          />
        </label>
      ) : (
        <p className="panel-note">
          This recipe does not say how many it serves, so its ingredients are counted as written. To
          cook more or less of it,{" "}
          <Link to={`/recipes/${recipe.recipeId}/edit`}>say how many it serves</Link> first.
        </p>
      )}

      {problem && (
        <p id={errorId} className="field-error" role="alert">
          {problem}
        </p>
      )}

      {scalable && (
        <button className="button button-wide" type="submit" disabled={busy}>
          Save servings
        </button>
      )}

      <div className="panel-extras">
        <Link className="link-button" to={`/recipes/${recipe.recipeId}`}>
          Open the recipe
        </Link>
        <button
          type="button"
          className="link-button link-button-danger"
          disabled={busy}
          onClick={remove}
        >
          Take out of this period
        </button>
      </div>
    </Panel>
  );
}
