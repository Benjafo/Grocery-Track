import { describe, expect, it } from "vitest";
import {
  expandUpcE,
  gtinCheckDigit,
  hasValidCheckDigit,
  isStoreInternalCode,
  normalizeGtin,
} from "./gtin";

describe("gtinCheckDigit", () => {
  it("computes the UPC-A check digit", () => {
    expect(gtinCheckDigit("03600029145")).toBe(2);
  });

  it("computes the EAN-13 check digit", () => {
    expect(gtinCheckDigit("400638133393")).toBe(1);
  });

  it("returns 0 when the weighted sum is already a multiple of ten", () => {
    expect(gtinCheckDigit("00000000000")).toBe(0);
  });
});

describe("hasValidCheckDigit", () => {
  it("accepts correct codes", () => {
    expect(hasValidCheckDigit("036000291452")).toBe(true);
    expect(hasValidCheckDigit("4006381333931")).toBe(true);
  });

  it("rejects a code with one digit changed", () => {
    expect(hasValidCheckDigit("036000291453")).toBe(false);
    expect(hasValidCheckDigit("4006381333831")).toBe(false);
  });

  it("rejects non-digits and too-short input", () => {
    expect(hasValidCheckDigit("03600029145X")).toBe(false);
    expect(hasValidCheckDigit("7")).toBe(false);
    expect(hasValidCheckDigit("")).toBe(false);
  });
});

describe("expandUpcE", () => {
  it("expands the code printed on a Heinz ketchup bottle (last digit 0)", () => {
    expect(expandUpcE("01346604")).toBe("013000004664");
  });

  it("expands the standard reference example (last digit 1)", () => {
    expect(expandUpcE("04252614")).toBe("042100005264");
  });

  it("handles each expansion rule", () => {
    expect(expandUpcE("123452")).toBe("012200003453"); // last digit 2
    expect(expandUpcE("123453")).toBe("012300000451"); // last digit 3
    expect(expandUpcE("123454")).toBe("012340000053"); // last digit 4
    expect(expandUpcE("123455")).toBe("012345000058"); // last digit 5-9
  });

  it("accepts 7 digits (number system plus six) and computes the check digit", () => {
    expect(expandUpcE("0134660")).toBe("013000004664");
  });

  it("rejects a wrong printed check digit", () => {
    expect(expandUpcE("01346605")).toBeNull();
  });

  it("rejects number systems other than 0 and 1, bad lengths and non-digits", () => {
    expect(expandUpcE("21346604")).toBeNull();
    expect(expandUpcE("12345")).toBeNull();
    expect(expandUpcE("0134660A")).toBeNull();
  });
});

describe("normalizeGtin", () => {
  it("maps every representation of one product to the same 14 digits", () => {
    const expected = "00013000004664";
    expect(normalizeGtin("01346604", "upc_e")).toBe(expected);
    expect(normalizeGtin("013000004664", "upc_a")).toBe(expected);
    expect(normalizeGtin("0013000004664", "ean_13")).toBe(expected);
    expect(normalizeGtin("00013000004664")).toBe(expected);
  });

  it("pads an EAN-8 without treating it as UPC-E", () => {
    expect(normalizeGtin("96385074", "ean_8")).toBe("00000096385074");
  });

  it("rejects a bad check digit", () => {
    expect(normalizeGtin("013000004665", "upc_a")).toBeNull();
    expect(normalizeGtin("01346605", "upc_e")).toBeNull();
  });

  it("rejects lengths that are not product numbers", () => {
    expect(normalizeGtin("1234567", "ean_8")).toBeNull();
    expect(normalizeGtin("0405003677979700")).toBeNull();
  });

  it("rejects non-digit input and ignores surrounding whitespace", () => {
    expect(normalizeGtin("ABC")).toBeNull();
    expect(normalizeGtin(" 4006381333931 ", "ean_13")).toBe("04006381333931");
  });
});

describe("isStoreInternalCode", () => {
  it("flags variable-weight UPC-A codes (number system 2)", () => {
    expect(isStoreInternalCode(normalizeGtin("212345678992", "upc_a")!)).toBe(true);
  });

  it("flags EAN-13 codes with prefix 20-29", () => {
    expect(isStoreInternalCode(normalizeGtin("2012345678903", "ean_13")!)).toBe(true);
  });

  it("does not flag ordinary products", () => {
    expect(isStoreInternalCode("00013000004664")).toBe(false);
    expect(isStoreInternalCode("04006381333931")).toBe(false);
  });
});
