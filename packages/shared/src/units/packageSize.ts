import { baseUnitsPer, COUNT_UNIT, roundAmount, type Quantity, type Unit } from "./definitions";
import { parseUnit } from "./parse";

// Reading the size printed on a package ("38 oz", "6 x 330 ml", "1 lb 4 oz") as an
// amount. Product databases hold this as free text. What is read here is only ever
// a suggestion: the household confirms a product's size the first time it scans
// it. Anything not plainly understood comes back null, and the person types it.

/** The largest package size taken seriously; beyond it the text was misread. */
export const PACKAGE_MAX_AMOUNT = 100_000;

// Spellings seen on packages and in product databases that a person typing an
// amount would not use. The three-letter codes are the GS1 ones the USDA data uses.
const PACKAGE_UNITS: Record<string, { unit: Unit; times: number }> = {
  cl: { unit: "ml", times: 10 },
  dl: { unit: "ml", times: 100 },
  grm: { unit: "g", times: 1 },
  kgm: { unit: "kg", times: 1 },
  onz: { unit: "oz", times: 1 },
  lbr: { unit: "lb", times: 1 },
  mlt: { unit: "ml", times: 1 },
  ltr: { unit: "l", times: 1 },
  oza: { unit: "fl oz", times: 1 },
  "fl ounce": { unit: "fl oz", times: 1 },
  "fl ounces": { unit: "fl oz", times: 1 },
  pk: { unit: COUNT_UNIT, times: 1 },
  pack: { unit: COUNT_UNIT, times: 1 },
  packs: { unit: COUNT_UNIT, times: 1 },
};

const NUMBER = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
const ONE_MEASURE = new RegExp(`^${NUMBER}\\s*([a-z#. ]*)$`);
const POUNDS_AND_OUNCES = new RegExp(
  `^${NUMBER}\\s*(lbs?|pounds?)\\.?\\s*${NUMBER}\\s*(oz|ounces?)\\.?$`,
);

function measure(text: string, countLabel?: string | null): Quantity | null {
  const compound = POUNDS_AND_OUNCES.exec(text);
  if (compound) {
    const ounces =
      Number(compound[1]) * (baseUnitsPer("lb") / baseUnitsPer("oz")) + Number(compound[3]);
    return { amount: ounces, unit: "oz" };
  }

  const single = ONE_MEASURE.exec(text);
  if (!single) return null;
  const amount = Number(single[1]);
  const word = single[2]!.replaceAll(".", "").replace(/\s+/g, " ").trim();
  // A bare number says nothing about what is being measured.
  if (word === "") return null;

  const special = PACKAGE_UNITS[word];
  if (special) return { amount: amount * special.times, unit: special.unit };
  const unit = parseUnit(word, countLabel);
  return unit === null ? null : { amount, unit };
}

/**
 * Reads a printed package size. Understands one measure ("500 g", "1.5 L",
 * "12 ct"), a multipack ("6 x 330 ml", "330 ml x 6"), pounds with ounces
 * ("1 lb 4 oz"), and a decimal comma ("1,5 l"). When the size is given twice
 * ("12 oz (340 g)", "18 oz/510 g") the first is used. `countLabel` is the
 * ingredient's counting word, so "12 eggs" is understood for eggs.
 */
export function parsePackageSize(text: string, countLabel?: string | null): Quantity | null {
  let head = text.toLowerCase().replaceAll("×", "x").replace(/\s+/g, " ").trim();
  // The same size again in other units, or a note: keep what comes first.
  head = head.split(/[(/;|=]| - | – | — /)[0]!.trim();
  // "1,5" is a decimal comma; "1,000" separates thousands.
  head = head.replace(/(\d),(\d{3})(?!\d)/g, "$1$2").replace(/(\d),(\d{1,2})(?!\d)/g, "$1.$2");
  if (head === "") return null;

  let packs = 1;
  let rest = head;
  const leading = /^(\d+)\s*(?:x|pack of|pk of)\s*(.+)$/.exec(head);
  const trailing = /^(.+?)\s*x\s*(\d+)$/.exec(head);
  if (leading) {
    packs = Number(leading[1]);
    rest = leading[2]!;
  } else if (trailing) {
    packs = Number(trailing[2]);
    rest = trailing[1]!;
  }

  const one = measure(rest.trim(), countLabel);
  if (!one) return null;
  const amount = roundAmount(one.amount * packs);
  if (!Number.isFinite(amount) || amount <= 0 || amount > PACKAGE_MAX_AMOUNT) return null;
  return { amount, unit: one.unit };
}
