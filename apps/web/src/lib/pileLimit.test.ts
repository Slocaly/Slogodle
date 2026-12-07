import { pickRandom, pileLimit } from "./pileLimit";

describe("pileLimit", () => {
  it("has no limit on large screens", () => {
    expect(pileLimit(1440, 900)).toBe(Infinity);
  });

  it("limits narrow and short screens to what fits", () => {
    expect(pileLimit(390, 844)).toBe(31);
    expect(pileLimit(900, 500)).toBe(42);
  });

  it("never goes below the minimum", () => {
    expect(pileLimit(200, 200)).toBe(6);
  });
});

describe("pickRandom", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("picks from the whole list, not only its end", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.999);

    expect(pickRandom([1, 2, 3, 4], 2)).toStrictEqual([1, 2]);
  });

  it("keeps everything when there is no limit", () => {
    expect(pickRandom([1, 2, 3], Infinity).toSorted()).toStrictEqual([1, 2, 3]);
  });
});
