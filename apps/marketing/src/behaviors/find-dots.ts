/** The farthest pixel a dot owns from its center, and the square around it. */
export const radius = 2;
export const side = 2 * radius + 1;
const noInk = 255;

/**
 * The dots of a drawing. Where they touch they cannot be told apart, so every
 * pixel of ink gets one owner, the fullest pixels first: that is the center
 * of a dot that stands alone. With all dots at home, the result is the
 * drawing, pixel for pixel.
 */
export function findDots(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const ink = new Uint8Array(width * height);
  for (let i = 0; i < ink.length; i++) ink[i] = pixels[i * 4 + 3]!;
  // Sort the pixels by how full they and their neighbors are.
  const fullness = new Uint8Array(ink.length);
  const starts = new Uint32Array(noInk + 2);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!ink[i]) continue;
      const around =
        (x > 0 ? ink[i - 1]! : 0) +
        (x < width - 1 ? ink[i + 1]! : 0) +
        (ink[i - width] ?? 0) +
        (ink[i + width] ?? 0);
      fullness[i] = Math.max(1, (ink[i] * 4 + around) >> 3);
      starts[noInk - fullness[i] + 1]!++;
    }
  for (let i = 1; i < starts.length; i++) starts[i]! += starts[i - 1]!;
  const order = new Uint32Array(starts[noInk]!);
  for (let i = 0; i < ink.length; i++)
    if (fullness[i]) order[starts[noInk - fullness[i]!]!++] = i;

  /** For each pixel, where it is in its owner's square. */
  const owners = new Uint8Array(ink.length).fill(noInk);
  const homes = new Uint16Array(order.length * 2);
  let count = 0;
  for (const i of order) {
    if (owners[i] !== noInk) continue;
    const x = i % width;
    const y = (i - x) / width;
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const at = i + dy * width + dx;
        if (
          dx * dx + dy * dy <= 5 &&
          x + dx >= 0 &&
          x + dx < width &&
          ink[at] &&
          owners[at] === noInk
        )
          owners[at] = (dy + radius) * side + dx + radius;
      }
    homes[count * 2] = x;
    homes[count * 2 + 1] = y;
    count++;
  }
  return { owners, homes: homes.subarray(0, count * 2), count };
}
