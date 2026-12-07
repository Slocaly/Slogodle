import { pileLimit } from "./pileLimit";

describe("pileLimit", () => {
  it("has no limit on large screens", () => {
    expect(pileLimit(1440, 900)).toBe(Infinity);
  });

  it("limits narrow and short screens to what fits", () => {
    expect(pileLimit(390, 844)).toBe(23);
    expect(pileLimit(900, 500)).toBe(32);
  });

  it("never goes below the minimum", () => {
    expect(pileLimit(200, 200)).toBe(6);
  });
});
