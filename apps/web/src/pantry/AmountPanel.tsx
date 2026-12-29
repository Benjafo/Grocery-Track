import {
  convertToUnit,
  conversionFactsOf,
  formatAmount,
  formatQuantity,
  type Ingredient,
  type PantryItem,
  type Unit,
} from "@grocery-track/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { readAmountEntry, unitChoiceLabel, unitChoices } from "./pantryView";
import { useRemoveItem, useSaveAmount } from "./usePantry";

interface AmountPanelProps {
  ingredient: Ingredient;
  /** The pantry row for this ingredient, if it has one. */
  existing: PantryItem | null;
  /** What the panel opens ready to do when the ingredient is already in the pantry. */
  startIn: "add" | "set";
  /** Called with a short confirmation after a change, or with null when dismissed. */
  onClose: (confirmation: string | null) => void;
}

/**
 * The panel for saying how much of one ingredient there is. It opens from the top
 * of the screen, not the bottom, so the phone keyboard never covers it.
 */
export function AmountPanel({ ingredient, existing, startIn, onClose }: AmountPanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const errorId = useId();

  const [mode, setMode] = useState<"add" | "set">(existing ? startIn : "add");
  const [unit, setUnit] = useState<Unit>(() => unitChoices(ingredient, existing?.unit)[0]!);
  const [text, setText] = useState(
    existing && startIn === "set" ? formatAmount(existing.amount) : "",
  );
  const [problem, setProblem] = useState<string | null>(null);

  const save = useSaveAmount();
  const remove = useRemoveItem();
  const busy = save.isPending || remove.isPending;
  const choices = unitChoices(ingredient, existing?.unit);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Opening a dialog focuses its first control (Cancel); the amount is what
    // gets typed, so put the cursor there and bring up the keypad.
    amountRef.current?.focus();
  }, []);

  function chooseMode(next: "add" | "set") {
    setMode(next);
    setProblem(null);
    setText(next === "set" && existing ? formatAmount(existing.amount) : "");
    if (existing) setUnit(existing.unit);
  }

  /** Switching unit while correcting the total re-expresses it: 2 lb becomes 32 oz. */
  function chooseUnit(next: Unit) {
    if (
      mode === "set" &&
      existing &&
      text === formatAmount(existing.amount) &&
      unit === existing.unit
    ) {
      const converted = convertToUnit(existing, next, conversionFactsOf(ingredient));
      if (converted.ok) setText(formatAmount(converted.amount));
    } else if (/[A-Za-z#]/.test(text)) {
      // A unit was typed with the number ("2 lb") and a different button is now
      // chosen: keep the number, drop the typed unit, so the button is what counts.
      const typed = readAmountEntry(text, unit, ingredient);
      if (typed.ok) setText(formatAmount(typed.quantity.amount));
    }
    setUnit(next);
    setProblem(null);
  }

  function changeText(next: string) {
    setText(next);
    // A unit typed with the number selects its button, so the two never disagree.
    const typed = readAmountEntry(next, unit, ingredient);
    if (typed.ok && typed.quantity.unit !== unit) setUnit(typed.quantity.unit);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const entry = readAmountEntry(text, unit, ingredient);
    if (!entry.ok) return setProblem(entry.message);
    if (mode === "add" && entry.quantity.amount === 0) {
      return setProblem("Enter an amount above zero.");
    }
    setProblem(null);
    save.mutate(
      { ingredientId: ingredient.id, mode, quantity: entry.quantity },
      {
        onSuccess: (item) => {
          const now = formatQuantity(item, ingredient.countLabel);
          const added = formatQuantity(entry.quantity, ingredient.countLabel);
          onClose(
            mode === "set"
              ? `Saved ${ingredient.name}: ${now}.`
              : existing
                ? `Added ${added} of ${ingredient.name}. You now have ${now}.`
                : `Added ${ingredient.name}: ${now}.`,
          );
        },
        onError: (error) => setProblem(errorMessage(error)),
      },
    );
  }

  function removeFromPantry() {
    remove.mutate(ingredient.id, {
      onSuccess: () => onClose(`Removed ${ingredient.name} from the pantry.`),
      onError: (error) => setProblem(errorMessage(error)),
    });
  }

  return (
    <dialog
      ref={dialogRef}
      className="panel"
      aria-labelledby={titleId}
      onClose={() => onClose(null)}
      // A tap on the dimmed area outside the panel closes it.
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current?.close();
      }}
    >
      <form className="panel-body" onSubmit={submit} noValidate>
        <div className="panel-head">
          <h2 id={titleId} className="panel-title">
            {ingredient.name}
          </h2>
          <button type="button" className="link-button" onClick={() => dialogRef.current?.close()}>
            Cancel
          </button>
        </div>

        {existing && (
          <div className="segments" role="group" aria-label="What to change">
            <button type="button" aria-pressed={mode === "set"} onClick={() => chooseMode("set")}>
              Set what you have
            </button>
            <button type="button" aria-pressed={mode === "add"} onClick={() => chooseMode("add")}>
              Add more
            </button>
          </div>
        )}

        <label className="amount-entry">
          <span className="amount-entry-label">
            {mode === "add" && existing
              ? `Adding to ${formatQuantity(existing, ingredient.countLabel)}`
              : "How much do you have?"}
          </span>
          <input
            // A text box that asks for the phone's number pad. A full keyboard can
            // also type a fraction or a unit here: "1 1/2", "2 lb".
            ref={amountRef}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            value={text}
            onChange={(event) => changeText(event.target.value)}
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

        {problem && (
          <p id={errorId} className="field-error" role="alert">
            {problem}
          </p>
        )}

        <button className="button button-wide" type="submit" disabled={busy}>
          {mode === "add" ? "Add to pantry" : "Save amount"}
        </button>

        {existing && (
          <div className="panel-extras">
            <button
              type="button"
              className="link-button"
              disabled={busy || existing.amount === 0}
              onClick={() => {
                setMode("set");
                setUnit(existing.unit);
                setText(formatAmount(existing.amount / 2));
                setProblem(null);
              }}
            >
              About half left
            </button>
            <button
              type="button"
              className="link-button link-button-danger"
              disabled={busy}
              onClick={removeFromPantry}
            >
              Remove from pantry
            </button>
          </div>
        )}
      </form>
    </dialog>
  );
}
