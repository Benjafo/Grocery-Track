import {
  RECIPE_MAX_INGREDIENTS,
  type Recipe,
  type RecipeDraft,
  type RecipeLine,
} from "@grocery-track/shared";
import { useId, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import { Field } from "../components/Field";
import { LinePanel } from "./LinePanel";
import { RecipeLineRow } from "./RecipeLineRow";
import {
  amountForEditing,
  READING_SKIPPED_MESSAGES,
  toSaveRequest,
  withKey,
  type EditorLine,
} from "./recipeView";
import { useSaveRecipe } from "./useRecipes";

interface RecipeEditorProps {
  /** A fresh import to review, or a saved recipe to change. */
  start: RecipeDraft | Recipe;
  /** Set when changing a saved recipe. */
  recipeId?: string;
}

/**
 * Reviewing and correcting a recipe: its name, how many it serves and its
 * ingredient lines. Used for a new import, a recipe typed by hand and an edit.
 */
export function RecipeEditor({ start, recipeId }: RecipeEditorProps) {
  const navigate = useNavigate();
  const save = useSaveRecipe(recipeId);
  const notesId = useId();

  const [title, setTitle] = useState(start.title);
  const [servings, setServings] = useState(
    start.servings === null ? "" : amountForEditing(start.servings),
  );
  const [notes, setNotes] = useState("notes" in start ? (start.notes ?? "") : "");
  const [lines, setLines] = useState<EditorLine[]>(() => start.lines.map(withKey));
  /** The key of the line open in the panel, or "new" when adding one. */
  const [open, setOpen] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);

  const skipped = "readingSkipped" in start ? start.readingSkipped : null;
  const notRead = "linesNotRead" in start && !skipped ? start.linesNotRead : 0;
  const unmatched = lines.filter((line) => line.ingredient === null).length;
  const openLine = lines.find((line) => line.key === open) ?? null;
  const full = lines.length >= RECIPE_MAX_INGREDIENTS;

  function finishLine(next: RecipeLine) {
    setLines((current) =>
      openLine
        ? current.map((line) => (line.key === openLine.key ? { ...next, key: line.key } : line))
        : [...current, withKey(next)],
    );
    setOpen(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const form = toSaveRequest({
      title,
      servings,
      notes,
      sourceUrl: start.sourceUrl,
      imageUrl: start.imageUrl,
      lines,
    });
    if (!form.ok) {
      setProblem(null);
      return setFields(form.fields);
    }
    setFields({});
    setProblem(null);
    save.mutate(form.body, {
      onSuccess: (recipe) => navigate(`/recipes/${recipe.id}`, { replace: true }),
      onError: (error) => {
        const answered = error instanceof ApiError ? error.fields : {};
        setFields(answered);
        // A problem with a line has no box of its own on this screen; say it plainly.
        const other = Object.entries(answered).find(
          ([name]) => name !== "title" && name !== "servings",
        );
        setProblem(
          answered.title || answered.servings ? null : (other?.[1] ?? errorMessage(error)),
        );
      },
    });
  }

  return (
    <>
      <div className="topbar">
        <Link className="back-link" to={recipeId ? `/recipes/${recipeId}` : "/recipes"}>
          Cancel
        </Link>
      </div>
      <h1>{recipeId ? "Edit recipe" : "Check the recipe"}</h1>

      {skipped && (
        <p className="status status-degraded" role="status">
          {READING_SKIPPED_MESSAGES[skipped]}
        </p>
      )}
      {notRead > 0 && (
        <p className="status status-degraded" role="status">
          {notRead === 1 ? "1 line was" : `${notRead} lines were`} not read automatically and{" "}
          {notRead === 1 ? "is" : "are"} shown as the recipe wrote {notRead === 1 ? "it" : "them"}.
          Tap to fill in, or remove a line that is not something to buy.
        </p>
      )}

      <form onSubmit={submit} noValidate>
        <Field
          label="Name"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          error={fields.title}
          autoComplete="off"
          maxLength={200}
        />
        <Field
          label="Serves"
          value={servings}
          onChange={(event) => setServings(event.target.value)}
          error={fields.servings}
          hint="How many the recipe makes as written. Leave empty if you are not sure."
          inputMode="decimal"
          autoComplete="off"
        />

        <section className="aisle">
          <h2 className="aisle-sign">
            Ingredients
            <span className="aisle-count">{lines.length}</span>
          </h2>
          {unmatched > 0 && (
            <p className="needs-note">
              {unmatched === 1 ? "1 line needs" : `${unmatched} lines need`} an ingredient before
              the shopping list can count {unmatched === 1 ? "it" : "them"}. Tap a line to choose
              one, or remove it if it is not something to buy.
            </p>
          )}
          {lines.length > 0 && (
            <ul className="shelf">
              {lines.map((line) => (
                <RecipeLineRow key={line.key} line={line} onOpen={() => setOpen(line.key)} />
              ))}
            </ul>
          )}
          <button
            type="button"
            className="button button-secondary button-wide shelf-action"
            onClick={() => setOpen("new")}
            disabled={full}
          >
            Add an ingredient
          </button>
          {full && (
            <p className="field-hint">A recipe can have at most {RECIPE_MAX_INGREDIENTS} lines.</p>
          )}
        </section>

        <div className="field">
          <label htmlFor={notesId}>Notes</label>
          <textarea
            id={notesId}
            rows={3}
            maxLength={2000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
          <p className="field-hint">
            For your own reminders. The method stays on the recipe’s own page.
          </p>
        </div>

        {problem && (
          <p className="status status-unreachable" role="alert">
            {problem}
          </p>
        )}
        <button className="button button-wide" type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save recipe"}
        </button>
      </form>

      {open !== null && (
        <LinePanel
          // A fresh panel for each line, so nothing typed carries over.
          key={open}
          line={openLine}
          onDone={finishLine}
          onRemove={() => {
            setLines((current) => current.filter((line) => line.key !== open));
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
