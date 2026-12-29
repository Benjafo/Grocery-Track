import {
  formatAmount,
  formatQuantity,
  productLabel,
  usableUnits,
  type CartAddRequest,
  type CartItem,
  type CookedResponse,
  type FinishTripResponse,
  type Ingredient,
  type LineNotUsed,
  type NeedRow,
  type NeedsReport,
  type OtherItem,
  type PeriodStatus,
  type ProductLookup,
  type Quantity,
  type Unit,
} from "@grocery-track/shared";
import { unitChoices } from "../pantry/pantryView";
import { layoutReport, sourcesText, type ReportAisle } from "../periods/reportView";
import { amountForEditing } from "../recipes/recipeView";

// How the shopping screen is laid out and worded. The figures (to buy, in the
// cart, remaining) come from `needs` in @grocery-track/shared, already worked
// out; nothing here adds, subtracts or converts an amount.

export interface TripLayout {
  /** Still to get, by store section in the order a shop is walked. */
  left: ReportAisle[];
  /** Free-text extras, ticked or not, in the order they were listed. */
  other: OtherItem[];
  /** Rows the app cannot give a number for. The person judges these in the shop. */
  check: NeedRow[];
  /** How many things are still to get: rows left, and extras not yet ticked. */
  leftCount: number;
}

/** Sorts the report into the sections of the shopping screen. */
export function layoutTrip(report: NeedsReport): TripLayout {
  const layout = layoutReport(report);
  const left = layout.toBuy
    .map((aisle) => ({ ...aisle, rows: aisle.rows.filter((row) => row.outstanding) }))
    .filter((aisle) => aisle.rows.length > 0);
  return {
    left,
    other: report.otherItems,
    check: layout.check,
    leftCount:
      left.reduce((total, aisle) => total + aisle.rows.length, 0) +
      report.otherItems.filter((item) => !item.inCart).length,
  };
}

const things = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

// ---- A cart row as it is shown before the server has confirmed it ----
//
// A change to the cart is shown at once and sent afterwards (see outbox.ts), so
// the row on screen is made here first, from what the phone already knows. It is
// replaced by the server's own copy as soon as that arrives.

/** A change to the cart: what is sent, and the row shown meanwhile. */
export interface CartChange {
  body: CartAddRequest;
  item: CartItem;
}

/** Who is adding, and when: the same for every kind of row. */
export interface AddedBy {
  /** The row's id, made on the phone. */
  id: string;
  /** The display name of the person shopping. */
  who: string | null;
  /** Now, as an ISO time. */
  at: string;
}

const rowBase = (by: AddedBy) => ({
  id: by.id,
  ingredient: null,
  extraId: null,
  label: null,
  product: null,
  gtin: null,
  packages: 1,
  amount: null,
  unit: null,
  addedBy: by.who,
  addedAt: by.at,
});

/**
 * One package of a barcode the household has confirmed. The amount is the
 * package size as confirmed, which is what the server will work out too. Null
 * when the lookup is not a confirmed one with an ingredient and a size.
 */
export function scanChange(lookup: ProductLookup, by: AddedBy): CartChange | null {
  if (!lookup.confirmed || !lookup.ingredient || !lookup.package) return null;
  return {
    body: { kind: "scan", id: by.id, gtin: lookup.gtin, packages: 1 },
    item: {
      ...rowBase(by),
      ingredient: lookup.ingredient,
      product: lookup.product ? productLabel(lookup.product) : null,
      gtin: lookup.gtin,
      ...lookup.package,
    },
  };
}

/** An ingredient with a typed amount, optionally under a store's own label. */
export function ingredientChange(
  ingredient: Ingredient,
  quantity: Quantity,
  gtin: string | null,
  by: AddedBy,
): CartChange {
  return {
    body: { kind: "ingredient", id: by.id, ingredientId: ingredient.id, ...quantity, gtin },
    item: { ...rowBase(by), ingredient, gtin, ...quantity },
  };
}

/** A tick against a free-text extra. */
export function extraChange(other: OtherItem, by: AddedBy): CartChange {
  return {
    body: { kind: "extra", id: by.id, extraId: other.extraId },
    item: { ...rowBase(by), extraId: other.extraId, label: other.label },
  };
}

// ---- The connection, in words ----

/** "3 changes": what is waiting to be sent, counted. */
const changes = (count: number) => things(count, "change");

/**
 * The strip shown while the server cannot be reached. Null when it can: there
 * is nothing to say.
 */
export function connectionText(reachable: boolean, waiting: number): string | null {
  if (reachable) return null;
  if (waiting === 0) return "No connection. What you see may be out of date.";
  return (
    `No connection. ${changes(waiting)} ${waiting === 1 ? "is" : "are"} saved on this phone ` +
    `and will be sent when it is back.`
  );
}

/** Why the trip cannot be finished just now, or null when it can. */
export function finishBlocker(reachable: boolean, waiting: number): string | null {
  if (!reachable) return "Finishing the trip needs a connection.";
  if (waiting > 0) return `Sending ${changes(waiting)} first…`;
  return null;
}

/** A barcode scanned with no connection, named as well as the phone can. */
export function unresolvedTitle(gtin: string, lookup: ProductLookup | null): string {
  return lookup ? lookupTitle(lookup) : `Barcode ending ${gtin.slice(-4)}`;
}

/** "4 left to get, 3 in the cart", with what needs checking when there is any. */
export function tripSummary(report: NeedsReport, cartCount: number): string {
  const trip = layoutTrip(report);
  const planned = report.rows.length + report.otherItems.length;
  const left =
    trip.leftCount > 0
      ? `${trip.leftCount} left to get`
      : planned > 0
        ? "Nothing left to get"
        : "Nothing is planned for this period";
  return [
    left,
    trip.check.length > 0 ? `${trip.check.length} to check` : null,
    `${cartCount} in the cart`,
  ]
    .filter((part) => part !== null)
    .join(", ");
}

/**
 * The amount on a row's shelf label while shopping: what is still to get. Null
 * when the row is needed in no stated amount, which the screen shows as "Some".
 */
export function leftToGet(row: NeedRow): Quantity | null {
  return row.remaining;
}

const inCartSome = (row: NeedRow) => row.inCart !== null && row.inCart.amount > 0;

/** The line under an ingredient's name on the shopping list. */
export function tripRowDetail(row: NeedRow): string {
  const say = (quantity: Quantity) => formatQuantity(quantity, row.ingredient.countLabel);
  if (row.status === "check_manually") {
    return row.inCart && inCartSome(row)
      ? `${say(row.inCart)} in the cart. The app cannot say whether that is enough.`
      : row.inCart
        ? "The app cannot work out how much to buy. See what to buy for the amounts."
        : "Something in the cart for this could not be read. Check it by hand.";
  }
  if (row.inCart && inCartSome(row) && row.toBuy) {
    return `${say(row.inCart)} in the cart, of ${say(row.toBuy)} to buy`;
  }
  return sourcesText(row);
}

/**
 * What the amount box starts with: the suggestion, when it is in a unit this
 * ingredient can be measured in, and otherwise empty in the likely unit.
 */
export function amountStart(
  ingredient: Ingredient,
  suggestion: Quantity | null,
): { text: string; unit: Unit } {
  if (suggestion && suggestion.amount > 0 && usableUnits(ingredient).includes(suggestion.unit)) {
    return { text: amountForEditing(suggestion.amount), unit: suggestion.unit };
  }
  return { text: "", unit: unitChoices(ingredient)[0]! };
}

/** The title of the panel shown for a barcode the household has not confirmed. */
export function lookupTitle(lookup: ProductLookup): string {
  const label = lookup.product ? productLabel(lookup.product) : null;
  return label ?? (lookup.outcome === "store_code" ? "Weighed in the store" : "New barcode");
}

/** What the panel says about a barcode before asking what it is. */
export function lookupNote(lookup: ProductLookup): string {
  switch (lookup.outcome) {
    case "store_code":
      return (
        "This label was printed by the store for something weighed there. Its number is " +
        "different every time, so choose what it is and enter the amount on the label."
      );
    case "not_found":
      return (
        "No product database knows this barcode. Say what it is once, and the next scan " +
        "of it goes straight into the cart."
      );
    case "unavailable":
      return (
        "The product databases could not be reached just now. You can still say what this " +
        "is, and the next scan of it goes straight into the cart."
      );
    case "found":
      return lookup.ingredient
        ? "Check the ingredient and the package size. The app asks once: the next scan of " +
            "this goes straight into the cart."
        : "Choose which ingredient this is. The app asks once: the next scan of this goes " +
            "straight into the cart.";
  }
}

/** What to call a cart row. */
export function cartItemName(item: CartItem): string {
  return item.ingredient?.name ?? item.label ?? "Item";
}

export function cartItemQuantity(item: CartItem): Quantity | null {
  return item.amount !== null && item.unit !== null
    ? { amount: item.amount, unit: item.unit }
    : null;
}

/** The line under a cart row's name: the product scanned, how many, and who added it. */
export function cartItemDetail(item: CartItem, showWho: boolean): string {
  return [
    item.product,
    item.packages > 1 ? `${item.packages} packages` : null,
    showWho && item.addedBy ? `added by ${item.addedBy}` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

/** Whether more than one person has put things in this cart. */
export function severalShoppers(items: CartItem[]): boolean {
  return new Set(items.map((item) => item.addedBy)).size > 1;
}

/** "In the cart: eggs, 12 eggs." for the line that confirms an add. */
export function addedText(item: CartItem): string {
  const quantity = cartItemQuantity(item);
  const name = cartItemName(item);
  return quantity
    ? `In the cart: ${name}, ${formatQuantity(quantity, item.ingredient?.countLabel)}.`
    : `Ticked off: ${name}.`;
}

/**
 * The button that finishes a trip. Only ingredients go to the pantry; a ticked
 * free-text extra is in the cart but is nothing the pantry holds.
 */
export function finishButtonText(items: CartItem[]): string {
  const stocking = items.filter((item) => item.ingredient !== null).length;
  return stocking > 0 ? `Add ${things(stocking, "item")} to the pantry` : "Finish the trip";
}

/** What marking a recipe cooked will do, said before it is done. */
export function cookAskText(servings: number | null): string {
  const scale = servings === null ? "as written" : `for ${formatAmount(servings)}`;
  return `This takes what the recipe uses, ${scale}, out of your pantry. It cannot be undone here.`;
}

/** What finishing a trip did, in a sentence or two. */
export function finishText(result: FinishTripResponse): string {
  const moved =
    result.stocked.length > 0
      ? `Added ${things(result.stocked.length, "ingredient")} to your pantry.`
      : "Nothing was added to your pantry.";
  const left =
    result.notStocked.length > 0
      ? ` ${things(result.notStocked.length, "item")} could not be converted and ${
          result.notStocked.length === 1 ? "is" : "are"
        } still in the cart: add ${result.notStocked.length === 1 ? "it" : "them"} to your pantry by hand.`
      : "";
  return `${moved}${left}`;
}

const NOT_USED_WORDS: Record<LineNotUsed["reason"], string> = {
  unmatched: "no ingredient is chosen for it",
  no_amount: "it states no amount",
  optional: "it is optional",
  unknown_servings: "the recipe does not say how many it serves",
  cannot_convert: "its amount cannot be compared with your pantry",
  not_in_pantry: "it is not in your pantry",
};

/** "2 tbsp butter: it is not in your pantry". */
export function notUsedText(line: LineNotUsed): string {
  return `${line.rawText}: ${NOT_USED_WORDS[line.reason]}`;
}

/** What marking a recipe cooked did. */
export function cookedText(result: CookedResponse): string {
  if (result.alreadyCooked) return "This recipe was already marked as cooked.";
  const ranOut = result.used.filter((item) => item.ranOut).map((item) => item.ingredient.name);
  const taken =
    result.used.length > 0
      ? `Took ${things(result.used.length, "ingredient")} out of your pantry.`
      : "Nothing was taken out of your pantry.";
  const short =
    ranOut.length > 0
      ? ` Your pantry had less than the recipe uses of ${listOf(ranOut)}, now at zero.`
      : "";
  return `${taken}${short}`;
}

function listOf(names: string[]): string {
  return names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The word for where a period stands, for the list of periods. Empty while planning. */
export const STATUS_WORDS: Record<PeriodStatus, string> = {
  planning: "",
  shopping: "Shopping now",
  done: "Shopped",
};

/** The words on the button that opens the shopping screen. */
export const SHOP_BUTTON: Record<PeriodStatus, string> = {
  planning: "Start shopping",
  shopping: "Continue shopping",
  done: "Shop again",
};
