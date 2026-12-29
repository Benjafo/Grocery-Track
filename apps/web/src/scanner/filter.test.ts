import { describe, expect, it } from "vitest";
import { createScanFilter } from "./filter";

const KETCHUP_UPC_E = { value: "01346604", format: "upc_e" };
const KETCHUP_UPC_A = { value: "013000004664", format: "upc_a" };
const KETCHUP_EAN_13 = { value: "0013000004664", format: "ean_13" };
const KETCHUP_GTIN = "00013000004664";
const OTHER = { value: "4006381333931", format: "ean_13" };

describe("createScanFilter", () => {
  it("ignores values that are not valid product numbers", () => {
    const filter = createScanFilter();
    expect(filter({ value: "013000004665", format: "upc_a" }, 0)).toEqual({ kind: "invalid" });
    expect(filter({ value: "12345", format: "ean_8" }, 10)).toEqual({ kind: "invalid" });
  });

  it("accepts a code only on the third agreeing read", () => {
    const filter = createScanFilter();
    expect(filter(KETCHUP_UPC_E, 0)).toEqual({ kind: "unconfirmed", gtin: KETCHUP_GTIN });
    expect(filter(KETCHUP_UPC_E, 100)).toEqual({ kind: "unconfirmed", gtin: KETCHUP_GTIN });
    expect(filter(KETCHUP_UPC_E, 200)).toEqual({ kind: "accepted", gtin: KETCHUP_GTIN });
  });

  it("treats UPC-E, UPC-A and EAN-13 reads of one product as agreement", () => {
    const filter = createScanFilter();
    filter(KETCHUP_UPC_E, 0);
    filter(KETCHUP_UPC_A, 100);
    expect(filter(KETCHUP_EAN_13, 200)).toEqual({ kind: "accepted", gtin: KETCHUP_GTIN });
  });

  it("never accepts a one-off misread among good reads", () => {
    const filter = createScanFilter();
    filter(KETCHUP_UPC_E, 0);
    expect(filter(OTHER, 50).kind).toBe("unconfirmed");
    filter(KETCHUP_UPC_E, 100);
    expect(filter(KETCHUP_UPC_E, 200).kind).toBe("accepted");
    expect(filter(OTHER, 2000).kind).toBe("unconfirmed");
  });

  it("does not count reads that are too far apart", () => {
    const filter = createScanFilter();
    filter(KETCHUP_UPC_E, 0);
    filter(KETCHUP_UPC_E, 1000);
    // The read at 0 has aged out of the 1500 ms window, so this is only the second.
    expect(filter(KETCHUP_UPC_E, 2000).kind).toBe("unconfirmed");
  });

  it("reports a confirmed code that stays in view as a repeat, not a new scan", () => {
    const filter = createScanFilter();
    filter(KETCHUP_UPC_E, 0);
    filter(KETCHUP_UPC_E, 100);
    filter(KETCHUP_UPC_E, 200);
    expect(filter(KETCHUP_UPC_E, 300)).toEqual({ kind: "repeat", gtin: KETCHUP_GTIN });
    expect(filter(KETCHUP_UPC_E, 1000)).toEqual({ kind: "repeat", gtin: KETCHUP_GTIN });
  });

  it("accepts the same product again after it has left view and been re-confirmed", () => {
    const filter = createScanFilter();
    filter(KETCHUP_UPC_E, 0);
    filter(KETCHUP_UPC_E, 100);
    filter(KETCHUP_UPC_E, 200);
    expect(filter(KETCHUP_UPC_E, 5000).kind).toBe("unconfirmed");
    expect(filter(KETCHUP_UPC_E, 5100).kind).toBe("unconfirmed");
    expect(filter(KETCHUP_UPC_E, 5200).kind).toBe("accepted");
  });

  it("honours a custom number of required reads", () => {
    const filter = createScanFilter({ requiredReads: 2 });
    filter(OTHER, 0);
    expect(filter(OTHER, 50).kind).toBe("accepted");
  });
});
