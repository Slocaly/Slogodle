export const MOBILE_BREAKPOINT = 640;
const SHORT_BREAKPOINT = 600;
// Share of the screen height the pile may fill, and how tightly logos pack in it.
const BAND_RATIO = 0.5;
const PACKING = 0.65;
// Average area of a logo at the small-screen size (see sizeElement).
const LOGO_AREA = 48 ** 2;
const MIN_COUNT = 6;

/**
 * How much the device can take, from 0.75 (weak) to 1.75 (strong).
 * `deviceMemory` is Chromium-only and `hardwareConcurrency` is coarse on iOS,
 * so a missing value counts as average.
 */
export function deviceFactor(
  cores: number | undefined = navigator.hardwareConcurrency,
  memoryGb: number | undefined = (navigator as { deviceMemory?: number }).deviceMemory,
): number {
  const cpu = cores === undefined ? 1 : Math.min(cores / 4, 1.5);
  const mem = memoryGb === undefined ? 1 : Math.min(memoryGb / 4, 1.5);
  return Math.max(0.75, Math.min(cpu, mem) * 1.15);
}

/** Most logos the pile holds on this screen. Large screens have no limit. */
export function pileLimit(width: number, height: number, factor = 1): number {
  if (width >= MOBILE_BREAKPOINT && height >= SHORT_BREAKPOINT) return Infinity;
  const fits = Math.floor(
    (width * height * BAND_RATIO * PACKING * factor) / LOGO_AREA,
  );
  return Math.max(MIN_COUNT, fits);
}

/** A random selection of at most `limit` items, in random order. */
export function pickRandom<T>(items: T[], limit: number): T[] {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, limit);
}
