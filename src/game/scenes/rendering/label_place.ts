// Where the small labels on the board go (a push's odds, #271) so that none covers a target's price or a car. Pure.

export interface Disc {
  x: number;
  y: number;
  r: number;
}

export interface LabelWanted {
  /** The centre of the marker the label belongs to. */
  x: number;
  y: number;
  /** The way the road runs there, in radians. */
  angle: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

// Directions from the road's heading, in eighths of a turn: beside it first, then along it, then the corners.
const TURNS = [2, -2, 0, 4, 1, -1, 3, -3];
// From a marker's centre to its rim.
const RIM = 10.5;

/**
 * A place for each label, clear of `taken` (other markers and cars) and of the labels before it: next to its marker, on
 * the side facing away from `middle` first. Null where there is no room: the marker's ring and card still say it.
 */
export function placeLabels(
  labels: readonly LabelWanted[],
  taken: readonly Disc[],
  middle: Point
): Array<Point | null> {
  const placed: Array<Point & LabelWanted> = [];
  return labels.map((label) => {
    const { x, y, angle, width, height } = label;
    const out = (turn: number) => {
      const a = angle + (turn * Math.PI) / 4;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      const far = RIM + (Math.abs(ux) * width + Math.abs(uy) * height) / 2;
      return { x: x + ux * far, y: y + uy * far };
    };
    const spots = TURNS.map(out);
    // of the two sides of the road, the outer one first
    const [left, right] = [out(2), out(-2)];
    const distance = (p: Point) => Math.hypot(p.x - middle.x, p.y - middle.y);
    if (distance(right) > distance(left)) [spots[0], spots[1]] = [right, left];
    const spot = spots.find(
      (p) =>
        taken.every((d) => {
          const dx = Math.max(Math.abs(d.x - p.x) - width / 2, 0);
          const dy = Math.max(Math.abs(d.y - p.y) - height / 2, 0);
          return Math.hypot(dx, dy) >= d.r;
        }) &&
        placed.every(
          (o) =>
            Math.abs(o.x - p.x) >= (o.width + width) / 2 ||
            Math.abs(o.y - p.y) >= (o.height + height) / 2
        )
    );
    if (spot) placed.push({ ...label, ...spot });
    return spot ?? null;
  });
}
