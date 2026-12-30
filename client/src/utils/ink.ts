/** A drawn name: strokes joined by ";", points by a space, each "x,y" on a pad of 300 by 120. The server checks the same shape. */
export const PAD_WIDTH = 300;
export const PAD_HEIGHT = 120;
export const INK_MAX = 6000; // Matches the server
const STEP = 3; // Points closer than this add size, not shape

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n)));

export const parseInk = (ink: string): number[][][] =>
  ink ? ink.split(';').map((stroke) => stroke.split(' ').map((point) => point.split(',').map(Number))) : [];

export function addPoint(ink: string, x: number, y: number, start: boolean): string {
  const point = [clamp(x, PAD_WIDTH), clamp(y, PAD_HEIGHT)];
  let next: string;
  if (start || !ink) next = `${ink}${ink && ';'}${point}`;
  else {
    const last = ink.slice(Math.max(ink.lastIndexOf(' '), ink.lastIndexOf(';')) + 1).split(',').map(Number);
    if (Math.hypot(point[0] - last[0], point[1] - last[1]) < STEP) return ink;
    next = `${ink} ${point}`;
  }
  return next.length > INK_MAX ? ink : next;
}

/** A viewBox around the ink, so a small signature still fills its podium. A lone dot is not blown up to fill it. */
export function inkBox(ink: string): string {
  const points = parseInk(ink).flat();
  const span = (axis: 0 | 1, least: number) => {
    const values = points.map((p) => p[axis]);
    const from = Math.min(...values);
    const size = Math.max(...values) - from + 10;
    const width = Math.max(size, least);
    return [from - 5 - (width - size) / 2, width];
  };
  const [x, width] = span(0, 90);
  const [y, height] = span(1, 36);
  return [x, y, width, height].join(' ');
}
