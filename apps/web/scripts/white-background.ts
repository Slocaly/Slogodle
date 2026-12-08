import sharp from "sharp";

const SIZE = 256;
// Off-white backgrounds count too.
const WHITE_MIN = 250;

/**
 * True when the rendered SVG has an opaque white pixel in all four corners.
 * Rendering catches any way of drawing the background (path, rect, CSS), and
 * leaves alone the white that is part of a logo's artwork.
 */
export async function hasWhiteBackground(svg: string): Promise<boolean> {
  const { data, info } = await sharp(Buffer.from(svg))
    .resize(SIZE, SIZE, { fit: "inside" })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // One pixel in from the edges, to skip anti-aliasing.
  const xs = [1, info.width - 2];
  const ys = [1, info.height - 2];
  return ys.every((y) =>
    xs.every((x) => {
      const start = (y * info.width + x) * info.channels;
      const [r, g, b, a] = data.subarray(start, start + 4);
      return Math.min(r, g, b) >= WHITE_MIN && a >= WHITE_MIN;
    }),
  );
}
