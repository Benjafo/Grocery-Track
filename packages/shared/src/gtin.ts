// Product numbers (GTINs). The same product can be printed or reported as an
// 8-digit UPC-E, a 12-digit UPC-A or a 13-digit EAN-13; everything in the app
// stores and compares the 14-digit form produced by `normalizeGtin`.

const DIGITS_ONLY = /^\d+$/;

/** Check digit for a GTIN body, i.e. the digits without the final check digit. */
export function gtinCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    // Weights alternate 3, 1, 3, ... starting from the rightmost body digit.
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** True when `code` is all digits and its last digit is the correct check digit. */
export function hasValidCheckDigit(code: string): boolean {
  if (code.length < 2 || !DIGITS_ONLY.test(code)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/**
 * Expands a UPC-E code (the short barcode on small packages) to its 12-digit UPC-A.
 * Accepts 8 digits (number system + 6 + check digit), 7 (number system + 6) or 6.
 * Returns null if the input is not a valid UPC-E.
 */
export function expandUpcE(code: string): string | null {
  if (!DIGITS_ONLY.test(code)) return null;

  let numberSystem: string;
  let six: string;
  let printedCheck: string | null = null;
  if (code.length === 8) {
    numberSystem = code[0]!;
    six = code.slice(1, 7);
    printedCheck = code[7]!;
  } else if (code.length === 7) {
    numberSystem = code[0]!;
    six = code.slice(1);
  } else if (code.length === 6) {
    numberSystem = "0";
    six = code;
  } else {
    return null;
  }
  if (numberSystem !== "0" && numberSystem !== "1") return null;

  const [d1, d2, d3, d4, d5, d6] = six as unknown as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  let middle: string;
  if (d6 === "0" || d6 === "1" || d6 === "2") middle = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === "3") middle = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === "4") middle = `${d1}${d2}${d3}${d4}00000${d5}`;
  else middle = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;

  const body = numberSystem + middle;
  const check = String(gtinCheckDigit(body));
  if (printedCheck !== null && printedCheck !== check) return null;
  return body + check;
}

/**
 * Converts a scanned barcode value to a 14-digit GTIN, or null if it is not a
 * valid product number. `format` is the symbology the scanner reported; it is
 * needed to tell an 8-digit UPC-E from an 8-digit EAN-8.
 */
export function normalizeGtin(value: string, format?: string): string | null {
  const digits = value.trim();
  if (!DIGITS_ONLY.test(digits)) return null;

  let code = digits;
  if (format === "upc_e") {
    const expanded = expandUpcE(digits);
    if (expanded === null) return null;
    code = expanded;
  } else if (![8, 12, 13, 14].includes(code.length)) {
    return null;
  }

  if (!hasValidCheckDigit(code)) return null;
  return code.padStart(14, "0");
}

/**
 * True for numbers reserved for use inside one store or company: variable-weight
 * deli, meat and produce labels, and in-store coupons. They identify nothing
 * outside the store that printed them, so they must not be looked up or cached.
 */
export function isStoreInternalCode(gtin14: string): boolean {
  if (gtin14.length !== 14 || gtin14[0] !== "0") return false;
  const prefix = Number(gtin14.slice(1, 4));
  return (
    (prefix >= 20 && prefix <= 29) ||
    (prefix >= 40 && prefix <= 49) ||
    (prefix >= 200 && prefix <= 299)
  );
}
