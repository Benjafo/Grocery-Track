import { formatAmount, unitText, type Unit } from "@grocery-track/shared";

/** An amount, shown the way a shelf-edge label shows a price. */
export function AmountTag({
  amount,
  unit,
  countLabel,
}: {
  amount: number;
  unit: Unit;
  countLabel: string | null;
}) {
  const word = unitText(unit, amount, countLabel);
  return (
    <span className="tag">
      <span className="tag-number">{formatAmount(amount)}</span>
      {word && <span className="tag-unit">{word}</span>}
    </span>
  );
}
