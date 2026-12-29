import {
  recipeDraftSchema,
  recipeImportRequestSchema,
  type RecipeDraft,
  type RecipeImportRequest,
} from "@grocery-track/shared";
import { useId, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import { AppShell } from "../components/AppShell";
import { Field, fieldErrors } from "../components/Field";
import { RecipeEditor } from "../recipes/RecipeEditor";
import { useImportRecipe } from "../recipes/useRecipes";

const EMPTY_DRAFT: RecipeDraft = {
  title: "",
  sourceUrl: null,
  imageUrl: null,
  servings: null,
  lines: [],
  readingSkipped: null,
  linesNotRead: 0,
};

const linkable = (address: string) =>
  recipeImportRequestSchema.safeParse({ kind: "url", url: address }).success;

/**
 * Adding a recipe. First the import form; once a draft exists it travels in the
 * browser's history entry, so Back returns to the form and a reload keeps the draft.
 */
export function RecipeNew() {
  const location = useLocation();
  const draft = recipeDraftSchema.safeParse((location.state as { draft?: unknown } | null)?.draft);

  return (
    <AppShell>
      {draft.success ? <RecipeEditor key={location.key} start={draft.data} /> : <ImportForm />}
    </AppShell>
  );
}

function ImportForm() {
  const navigate = useNavigate();
  const importRecipe = useImportRecipe();
  const textId = useId();

  const [mode, setMode] = useState<"url" | "text">("url");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  /** The page could not be read, so the list is being pasted; the link is still kept. */
  const [pageNotRead, setPageNotRead] = useState(false);

  const review = (draft: RecipeDraft) => navigate("/recipes/new", { state: { draft } });

  function chooseMode(next: "url" | "text") {
    setMode(next);
    setFields({});
    setProblem(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const typed = url.trim();
    // People paste addresses without the "https://"; add it rather than complain.
    const address = typed === "" || /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
    const request: RecipeImportRequest =
      mode === "url" ? { kind: "url", url: address } : { kind: "text", text };

    const checked = recipeImportRequestSchema.safeParse(request);
    if (!checked.success) {
      setProblem(null);
      return setFields(fieldErrors(checked.error));
    }
    setFields({});
    setProblem(null);
    setPageNotRead(false);

    importRecipe.mutate(checked.data, {
      onSuccess: (draft) =>
        review(
          // A pasted list for a page that could not be read still links to that page.
          mode === "text" && draft.sourceUrl === null && linkable(address)
            ? { ...draft, sourceUrl: address }
            : draft,
        ),
      onError: (error) => {
        const answered = error instanceof ApiError ? error.fields : {};
        setFields(answered);
        if (Object.keys(answered).length === 0) setProblem(errorMessage(error));
        setPageNotRead(mode === "url" && error instanceof ApiError && error.status === 422);
      },
    });
  }

  const busy = importRecipe.isPending;

  return (
    <>
      <div className="topbar">
        <Link className="back-link" to="/recipes">
          Recipes
        </Link>
      </div>
      <h1>Add a recipe</h1>

      <div className="segments" role="group" aria-label="Where the recipe comes from">
        <button type="button" aria-pressed={mode === "url"} onClick={() => chooseMode("url")}>
          Web address
        </button>
        <button type="button" aria-pressed={mode === "text"} onClick={() => chooseMode("text")}>
          Pasted ingredients
        </button>
      </div>

      <form onSubmit={submit} noValidate>
        {mode === "url" ? (
          <Field
            label="Recipe’s web address"
            type="url"
            inputMode="url"
            placeholder="https://"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            error={fields.url}
            hint="The app reads the ingredient list and keeps a link to the page for the method."
          />
        ) : (
          <div className="field">
            <label htmlFor={textId}>Ingredient list</label>
            <textarea
              id={textId}
              rows={9}
              value={text}
              onChange={(event) => setText(event.target.value)}
              aria-invalid={fields.text ? true : undefined}
              placeholder={"2 cups flour\n1 tsp salt\n3 eggs"}
            />
            <p className={fields.text ? "field-error" : "field-hint"}>
              {fields.text ?? "One ingredient per line, as the recipe wrote it."}
            </p>
          </div>
        )}

        {problem && (
          <p className="status status-unreachable" role="alert">
            {problem}
          </p>
        )}

        <button className="button button-wide" type="submit" disabled={busy}>
          {busy ? "Reading…" : mode === "url" ? "Read the recipe" : "Read the ingredients"}
        </button>
        <p className="reading-note" role="status">
          {busy && "Reading the ingredients. This can take up to half a minute."}
        </p>
      </form>

      {pageNotRead && !busy && (
        <button
          type="button"
          className="button button-secondary button-wide"
          onClick={() => chooseMode("text")}
        >
          Paste the ingredient list
        </button>
      )}

      <p className="form-links">
        <button type="button" className="link-button" onClick={() => review(EMPTY_DRAFT)}>
          Or type the recipe in yourself
        </button>
      </p>
    </>
  );
}
