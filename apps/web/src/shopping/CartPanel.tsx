import type { CartItem, Ingredient, ProductLookup, Quantity, Unit } from "@grocery-track/shared";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { IngredientPicker } from "../components/IngredientPicker";
import { Panel } from "../components/Panel";
import { readAmountEntry, unitChoiceLabel, unitChoices } from "../pantry/pantryView";
import { amountForEditing } from "../recipes/recipeView";
import { amountStart, lookupNote, lookupTitle } from "./shoppingView";
import { useAddToCart, useConfirmProduct } from "./useShopping";

/** What the panel is adding. */
export type CartTarget =
  /** Something picked from the list, or searched for: an ingredient and an amount. */
  | { kind: "manual"; ingredient: Ingredient | null; suggested: Quantity | null }
  /** A scanned barcode this household has not confirmed yet. */
  | { kind: "barcode"; lookup: ProductLookup };

interface CartPanelProps {
  periodId: string;
  target: CartTarget;
  /** Called with the row that was added, or with null when dismissed. */
  onClose: (added: CartItem | null) => void;
}

/**
 * The panel for putting something in the cart with a typed amount. It serves
 * three cases with one form: adding without a barcode (loose produce), a
 * barcode's first scan (which ingredient it is and how much a package holds,
 * remembered from then on), and a label the store printed for something weighed.
 */
export function CartPanel({ periodId, target, onClose }: CartPanelProps) {
  const amountRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const add = useAddToCart(periodId);
  const confirm = useConfirmProduct();
  const busy = add.isPending || confirm.isPending;

  const lookup = target.kind === "barcode" ? target.lookup : null;
  /** A store's own label is added once, by amount; nothing about it is remembered. */
  const remembered = lookup !== null && lookup.outcome !== "store_code";
  const suggested = target.kind === "manual" ? target.suggested : (lookup?.package ?? null);
  const firstIngredient =
    target.kind === "manual" ? target.ingredient : (lookup?.ingredient ?? null);

  const [ingredient, setIngredient] = useState<Ingredient | null>(firstIngredient);
  const [amountText, setAmountText] = useState(() =>
    firstIngredient ? amountStart(firstIngredient, suggested).text : "",
  );
  const [unit, setUnit] = useState<Unit | null>(() =>
    firstIngredient ? amountStart(firstIngredient, suggested).unit : null,
  );
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    // The picker focuses its own box; once an ingredient is chosen, the amount is next.
    if (ingredient) amountRef.current?.focus();
  }, [ingredient]);

  function pick(next: Ingredient) {
    // The suggested size came with the first ingredient; it carries over only if
    // it is in a unit the new one can be measured in.
    const start = amountStart(next, suggested);
    setIngredient(next);
    setAmountText(start.text);
    setUnit(start.unit);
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ingredient || !unit) return setProblem("Choose an ingredient from the list.");
    const entry = readAmountEntry(amountText, unit, ingredient);
    if (!entry.ok) return setProblem(entry.message);
    if (entry.quantity.amount === 0) return setProblem("Enter an amount above zero.");
    setProblem(null);

    const id = crypto.randomUUID();
    try {
      if (lookup && remembered) {
        await confirm.mutateAsync({
          gtin: lookup.gtin,
          body: { ingredientId: ingredient.id, ...entry.quantity },
        });
      }
      const cart = await add.mutateAsync(
        lookup && remembered
          ? { kind: "scan", id, gtin: lookup.gtin }
          : {
              kind: "ingredient",
              id,
              ingredientId: ingredient.id,
              ...entry.quantity,
              gtin: lookup?.gtin ?? null,
            },
      );
      onClose(cart.items.find((item) => item.id === id) ?? null);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  }

  const choices = ingredient ? unitChoices(ingredient, unit ?? undefined) : [];
  const title = lookup ? lookupTitle(lookup) : (ingredient?.name ?? "Add to the cart");
  const amountLabel = !lookup
    ? "How much are you getting?"
    : remembered
      ? "How much is in one package?"
      : "How much does the label say?";

  return (
    <Panel title={title} onClose={() => onClose(null)} onSubmit={(event) => void submit(event)}>
      {lookup && <p className="panel-note">{lookupNote(lookup)}</p>}

      {ingredient === null ? (
        <IngredientPicker
          prompt={lookup ? "Which ingredient is this?" : "What are you getting? Bananas, milk…"}
          hint={
            lookup
              ? "Search for the ingredient your recipes would call this."
              : "For loose produce and anything without a barcode."
          }
          onPick={pick}
        />
      ) : (
        <>
          <p className="picked">
            <span className="picked-name">
              {lookup && <span className="picked-label">Counts as </span>}
              {ingredient.name}
            </span>
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => {
                setIngredient(null);
                setProblem(null);
              }}
            >
              Change
            </button>
          </p>
          <label className="amount-entry">
            <span className="amount-entry-label">{amountLabel}</span>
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

      {problem && (
        <p id={errorId} className="field-error" role="alert">
          {problem}
        </p>
      )}

      {ingredient && (
        <button className="button button-wide" type="submit" disabled={busy}>
          {remembered ? "Remember and add to the cart" : "Add to the cart"}
        </button>
      )}
    </Panel>
  );
}
