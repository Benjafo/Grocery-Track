import {
  EXTRA_LABEL_MAX_CHARS,
  formatQuantity,
  type Ingredient,
  type PeriodExtra,
  type Unit,
} from "@grocery-track/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { Panel } from "../components/Panel";
import { SearchBox } from "../components/SearchBox";
import { readAmountEntry, unitChoiceLabel, unitChoices } from "../pantry/pantryView";
import { useIngredientSearch } from "../pantry/usePantry";
import { amountForEditing } from "../recipes/recipeView";
import { extraName, readIngredientExtra, readTextExtra } from "./periodView";
import { useRemoveExtra, useSaveExtra } from "./usePeriods";

interface ExtraPanelProps {
  periodId: string;
  /** The extra being changed, or null when adding one. */
  extra: PeriodExtra | null;
  /** Called with a short confirmation after a change, or with null when dismissed. */
  onClose: (confirmation: string | null) => void;
}

/**
 * The panel for something to buy that no recipe asks for. Most extras are
 * catalogue ingredients (milk, coffee), which the report can set against the
 * pantry; anything else (paper towels) is kept as a line of text.
 */
export function ExtraPanel({ periodId, extra, onClose }: ExtraPanelProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const textId = useId();
  const errorId = useId();

  const save = useSaveExtra(periodId);
  const remove = useRemoveExtra(periodId);
  const busy = save.isPending || remove.isPending;

  const [ingredient, setIngredient] = useState<Ingredient | null>(extra?.ingredient ?? null);
  /** Set when the extra is free text; the words are in `text`. */
  const [asText, setAsText] = useState(extra !== null && extra.ingredient === null);
  const [searchText, setSearchText] = useState("");
  const [text, setText] = useState(extra?.label ?? "");
  const [amountText, setAmountText] = useState(
    extra?.amount != null ? amountForEditing(extra.amount) : "",
  );
  const [unit, setUnit] = useState<Unit | null>(
    extra?.unit ?? (extra?.ingredient ? unitChoices(extra.ingredient)[0]! : null),
  );
  const [problem, setProblem] = useState<string | null>(null);

  const choosing = ingredient === null && !asText;
  const search = useIngredientSearch(choosing ? searchText : "");
  const results = search.data?.ingredients.slice(0, 6) ?? [];
  const typed = searchText.trim().replace(/\s+/g, " ");
  const choices = ingredient ? unitChoices(ingredient, extra?.unit ?? undefined) : [];

  useEffect(() => {
    (choosing ? searchRef : asText ? textRef : amountRef).current?.focus();
  }, [choosing, asText]);

  function pick(next: Ingredient) {
    setIngredient(next);
    setUnit(unitChoices(next)[0]!);
    setProblem(null);
  }

  function changeAmount(next: string) {
    setAmountText(next);
    if (!ingredient || !unit) return;
    // A unit typed with the number selects its button, so the two never disagree.
    const entry = readAmountEntry(next, unit, ingredient);
    if (entry.ok && entry.quantity.unit !== unit) setUnit(entry.quantity.unit);
  }

  function chooseUnit(next: Unit) {
    // A unit typed with the number gives way to the button just pressed.
    if (ingredient && unit && /[A-Za-z#]/.test(amountText)) {
      const entry = readAmountEntry(amountText, unit, ingredient);
      if (entry.ok) setAmountText(amountForEditing(entry.quantity.amount));
    }
    setUnit(next);
    setProblem(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (choosing) return setProblem("Choose an ingredient from the list, or add it as written.");
    const entry =
      ingredient && unit ? readIngredientExtra(ingredient, amountText, unit) : readTextExtra(text);
    if (!entry.ok) return setProblem(entry.message);
    setProblem(null);

    const { body } = entry;
    const name = ingredient?.name ?? body.label ?? "";
    const amount =
      body.amount !== null && body.unit !== null
        ? ` (${formatQuantity({ amount: body.amount, unit: body.unit }, ingredient?.countLabel)})`
        : "";
    save.mutate(
      { extraId: extra?.id, body },
      {
        onSuccess: () => onClose(`${extra ? "Saved" : "Added"} ${name}${amount}.`),
        onError: (error) => setProblem(errorMessage(error)),
      },
    );
  }

  function removeExtra() {
    if (!extra) return;
    remove.mutate(extra.id, {
      onSuccess: () => onClose(`Removed ${extraName(extra)}.`),
      onError: (error) => setProblem(errorMessage(error)),
    });
  }

  return (
    <Panel
      title={ingredient ? ingredient.name : asText ? "Something else" : "Add an extra"}
      onClose={() => onClose(null)}
      onSubmit={submit}
    >
      {choosing && (
        <div className="picker">
          <label className="visually-hidden" htmlFor={searchId}>
            What do you need?
          </label>
          <SearchBox
            id={searchId}
            ref={searchRef}
            placeholder="What do you need? Milk, coffee, foil…"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={EXTRA_LABEL_MAX_CHARS}
            value={searchText}
            onChange={(text) => {
              setSearchText(text);
              setProblem(null);
            }}
          />
          {search.isError ? (
            <p className="field-error" role="alert">
              {errorMessage(search.error)}
            </p>
          ) : typed === "" ? (
            <p className="muted small">
              Things to buy that no recipe asks for. Anything not in the list of ingredients can be
              added as you type it.
            </p>
          ) : !search.data ? (
            <p className="muted small">Searching…</p>
          ) : (
            <ul className="shelf picker-results">
              {results.map((result) => (
                <li key={result.id} className="shelf-row">
                  <button type="button" className="shelf-name" onClick={() => pick(result)}>
                    <span className="shelf-name-text">
                      {result.name}
                      {result.matchedAlias && (
                        <span className="shelf-alias">also called {result.matchedAlias}</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
              <li className="shelf-row">
                <button
                  type="button"
                  className="shelf-name"
                  onClick={() => {
                    setText(typed);
                    setAsText(true);
                    setProblem(null);
                  }}
                >
                  <span className="shelf-name-text">
                    Add “{typed}” as written
                    <span className="shelf-alias">
                      Not an ingredient: listed to buy, not checked against the pantry
                    </span>
                  </span>
                </button>
              </li>
            </ul>
          )}
        </div>
      )}

      {ingredient && unit && (
        <>
          <label className="amount-entry">
            <span className="amount-entry-label">
              How much to buy. Leave empty if any amount will do.
            </span>
            <input
              ref={amountRef}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              value={amountText}
              onChange={(event) => changeAmount(event.target.value)}
              onFocus={(event) => event.target.select()}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? errorId : undefined}
            />
          </label>
          <div className="chips" role="radiogroup" aria-label="Unit">
            {choices.map((choice) => (
              <button
                key={choice}
                type="button"
                role="radio"
                aria-checked={choice === unit}
                className="chip"
                onClick={() => chooseUnit(choice)}
              >
                {unitChoiceLabel(choice, ingredient)}
              </button>
            ))}
          </div>
        </>
      )}

      {asText && (
        <div className="field">
          <label htmlFor={textId}>What to buy</label>
          <input
            id={textId}
            ref={textRef}
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={EXTRA_LABEL_MAX_CHARS}
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? errorId : undefined}
          />
          <p className="field-hint">
            Put any amount in the words: “2 rolls of paper towels”. The app lists this to buy and
            does not check it against the pantry.
          </p>
        </div>
      )}

      {problem && (
        <p id={errorId} className="field-error" role="alert">
          {problem}
        </p>
      )}

      {!choosing && (
        <button className="button button-wide" type="submit" disabled={busy}>
          {extra ? "Save" : "Add to this period"}
        </button>
      )}

      {!choosing && (
        <div className="panel-extras">
          {extra ? (
            <span className="muted small">No longer needed?</span>
          ) : (
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => {
                setIngredient(null);
                setAsText(false);
                setAmountText("");
                setProblem(null);
              }}
            >
              Choose something else
            </button>
          )}
          {extra && (
            <button
              type="button"
              className="link-button link-button-danger"
              disabled={busy}
              onClick={removeExtra}
            >
              Remove this extra
            </button>
          )}
        </div>
      )}
    </Panel>
  );
}
