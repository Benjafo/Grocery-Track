import { unitText, type Ingredient, type RecipeLine, type Unit } from "@grocery-track/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { useIngredientSearch } from "../pantry/usePantry";
import {
  amountForEditing,
  canCompare,
  lineUnitChoices,
  lineUnitLabel,
  rawTextAfterEdit,
  readLineAmount,
  suggestFromRawText,
} from "./recipeView";

interface LinePanelProps {
  /** The line being changed, or null when adding one by hand. */
  line: RecipeLine | null;
  onDone: (line: RecipeLine) => void;
  onRemove: () => void;
  onClose: () => void;
}

/**
 * The panel for one ingredient line: which ingredient it is, how much the recipe
 * uses, and whether it is optional. Like the pantry's amount panel it opens from
 * the top, clear of the phone keyboard.
 */
export function LinePanel({ line, onDone, onRemove, onClose }: LinePanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const searchId = useId();
  const errorId = useId();

  // A line nothing has read yet starts from what its own text plainly says. It is
  // only a starting point in the form; nothing is kept until Done is pressed.
  const [suggestion] = useState(() =>
    line && !line.ingredient && line.amount === null ? suggestFromRawText(line.rawText) : null,
  );
  const startQuantity =
    line && line.amount !== null && line.unit !== null
      ? { amount: line.amount, unit: line.unit }
      : (suggestion?.quantity ?? null);

  const [ingredient, setIngredient] = useState<Ingredient | null>(line?.ingredient ?? null);
  const [choosing, setChoosing] = useState(ingredient === null);
  const [searchText, setSearchText] = useState(suggestion?.search ?? "");
  const [amountText, setAmountText] = useState(
    startQuantity ? amountForEditing(startQuantity.amount) : "",
  );
  const [unit, setUnit] = useState<Unit>(
    startQuantity?.unit ?? lineUnitChoices(ingredient, null)[0]!,
  );
  // Until a unit has been stated, choosing an ingredient picks its likely one.
  const [unitStated, setUnitStated] = useState(startQuantity !== null);
  const [optional, setOptional] = useState(line?.optional ?? false);
  const [problem, setProblem] = useState<string | null>(null);

  const search = useIngredientSearch(choosing ? searchText : "");
  const results = search.data?.ingredients.slice(0, 6) ?? [];
  // Ordered by the unit the line started with, so the buttons do not move when tapped.
  const choices = lineUnitChoices(ingredient, startQuantity?.unit ?? null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    (line?.ingredient ? amountRef : searchRef).current?.focus();
  }, [line]);

  function pick(next: Ingredient) {
    setIngredient(next);
    setChoosing(false);
    setProblem(null);
    if (!unitStated) setUnit(lineUnitChoices(next, null)[0]!);
    // The amount box is rendered either way, so it can take the cursor at once.
    amountRef.current?.focus();
  }

  function changeAmount(next: string) {
    setAmountText(next);
    // A unit typed with the number selects its button, so the two never disagree.
    const typed = readLineAmount(next, unit, ingredient?.countLabel ?? null);
    if (typed.ok && typed.quantity && /[A-Za-z#]/.test(next)) {
      setUnit(typed.quantity.unit);
      setUnitStated(true);
    }
  }

  function chooseUnit(next: Unit) {
    // A unit typed with the number gives way to the button just pressed.
    if (/[A-Za-z#]/.test(amountText)) {
      const typed = readLineAmount(amountText, unit, ingredient?.countLabel ?? null);
      if (typed.ok && typed.quantity) setAmountText(amountForEditing(typed.quantity.amount));
    }
    setUnit(next);
    setUnitStated(true);
    setProblem(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const entry = readLineAmount(amountText, unit, ingredient?.countLabel ?? null);
    if (!entry.ok) return setProblem(entry.message);
    if (!line && !ingredient) {
      return setProblem("Choose an ingredient from the list first.");
    }
    onDone({
      rawText: rawTextAfterEdit(line, entry.quantity, ingredient),
      ingredient,
      amount: entry.quantity?.amount ?? null,
      unit: entry.quantity?.unit ?? null,
      preparation: line?.preparation ?? null,
      optional,
    });
  }

  const hasAmount = amountText.trim() !== "";
  const notComparable = ingredient !== null && hasAmount && !canCompare(ingredient, unit);

  return (
    <dialog
      ref={dialogRef}
      className="panel"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current?.close();
      }}
    >
      <form className="panel-body" onSubmit={submit} noValidate>
        <div className="panel-head">
          <h2 id={titleId} className="panel-title">
            {ingredient
              ? ingredient.name
              : line
                ? "Which ingredient is this?"
                : "Add an ingredient"}
          </h2>
          <button type="button" className="link-button" onClick={() => dialogRef.current?.close()}>
            Cancel
          </button>
        </div>

        {line && (!ingredient || line.rawText !== ingredient.name) && (
          <p className="recipe-wording">{line.rawText}</p>
        )}

        {choosing ? (
          <div className="picker">
            <label className="visually-hidden" htmlFor={searchId}>
              Find the ingredient
            </label>
            <input
              id={searchId}
              ref={searchRef}
              type="search"
              placeholder="Find the ingredient"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
            {search.isError ? (
              <p className="field-error" role="alert">
                {errorMessage(search.error)}
              </p>
            ) : searchText.trim() === "" ? null : !search.data ? (
              <p className="muted small">Searching…</p>
            ) : results.length === 0 ? (
              <p className="muted small">
                No ingredient matches. Try a plainer name: “cheddar” instead of a brand.
              </p>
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
              </ul>
            )}
            {ingredient && (
              <button type="button" className="link-button" onClick={() => setChoosing(false)}>
                Keep {ingredient.name}
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="link-button picker-change"
            onClick={() => {
              setChoosing(true);
              setSearchText("");
            }}
          >
            Choose a different ingredient
          </button>
        )}

        <label className="amount-entry">
          <span className="amount-entry-label">
            How much the recipe uses. Leave empty for “to taste”.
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
              {lineUnitLabel(choice, ingredient)}
            </button>
          ))}
        </div>

        {notComparable && (
          <p className="field-hint">
            The app cannot compare {unitText(unit, 2, ingredient.countLabel) || "a count"} of{" "}
            {ingredient.name} with your pantry, so the shopping list will ask you to check this one
            yourself.
          </p>
        )}

        <label className="check">
          <input
            type="checkbox"
            checked={optional}
            onChange={(event) => setOptional(event.target.checked)}
          />
          Optional in this recipe
        </label>

        {problem && (
          <p id={errorId} className="field-error" role="alert">
            {problem}
          </p>
        )}

        <button className="button button-wide" type="submit">
          Done
        </button>

        {line && (
          <div className="panel-extras">
            <span className="muted small">Not something to buy?</span>
            <button type="button" className="link-button link-button-danger" onClick={onRemove}>
              Remove this line
            </button>
          </div>
        )}
      </form>
    </dialog>
  );
}
