import { formatQuantity, type RecipeLine } from "@grocery-track/shared";
import { AmountTag } from "../components/AmountTag";

/**
 * One ingredient line on a shelf. With `onOpen` the row is a button that opens the
 * line for editing; without it the row is only read.
 */
export function RecipeLineRow({ line, onOpen }: { line: RecipeLine; onOpen?: () => void }) {
  const { ingredient, rawText } = line;
  const quantity =
    line.amount !== null && line.unit !== null ? { amount: line.amount, unit: line.unit } : null;
  const sayOptional = line.optional && !/optional/i.test(rawText);

  const content = (
    <>
      <span className="shelf-name-text">
        {ingredient ? ingredient.name : rawText}
        {ingredient && rawText !== ingredient.name && (
          <span className="shelf-alias">{rawText}</span>
        )}
        {sayOptional && <span className="shelf-alias">Optional</span>}
      </span>
      {quantity && <AmountTag {...quantity} countLabel={ingredient?.countLabel ?? null} />}
      {!ingredient && <span className="flag">{onOpen ? "Fill in" : "Not matched"}</span>}
    </>
  );

  if (!onOpen) {
    return (
      <li className="shelf-row">
        <div className="shelf-name shelf-name-static">{content}</div>
      </li>
    );
  }

  const described = ingredient
    ? `${ingredient.name}${quantity ? `, ${formatQuantity(quantity, ingredient.countLabel)}` : ""}. Change`
    : `${rawText}. Needs an ingredient. Fill in`;
  return (
    <li className="shelf-row">
      <button type="button" className="shelf-name" onClick={onOpen} aria-label={described}>
        {content}
      </button>
    </li>
  );
}
