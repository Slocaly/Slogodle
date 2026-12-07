export const MOBILE_BREAKPOINT = 640;
const SHORT_BREAKPOINT = 600;
// Share of the screen height the pile may fill, and how tightly logos pack in it.
const BAND_RATIO = 0.3;
const PACKING = 0.55;
// Average area of a logo at the small-screen size (see sizeElement).
const LOGO_AREA = 48 ** 2;
const MIN_COUNT = 6;

/** Most logos the pile holds on this screen. Large screens have no limit. */
export function pileLimit(width: number, height: number): number {
  if (width >= MOBILE_BREAKPOINT && height >= SHORT_BREAKPOINT) return Infinity;
  const fits = Math.floor((width * height * BAND_RATIO * PACKING) / LOGO_AREA);
  return Math.max(MIN_COUNT, fits);
}
