// The track as a picture for the pages (#348): an SVG with the asphalt, kerbs, pit lane and boxes of the race, with the
// board's geometry (`pit_area.ts`). Phaser-free, and never redrawn once it is on the page.
import { PIT_LANE } from '../game/constants';
import { MAX_CARS } from '../game/race/limits';
import { PALETTE } from '../game/palette';
import {
  KERB_WIDTH,
  LANE_1_2,
  LANE_1_EDGE,
  LANE_2_3,
  OUTER_EDGE,
  OUTER_KERB,
  pitArea,
  type Vec
} from '../game/scenes/rendering/pit_area';
import { pitBoxViews } from '../game/scenes/rendering/pit_boxes';
import { carColor, carPaint } from '../game/systems/spawn_system';
import { trackName } from '../game/track_ids';
import { trackOfJson, type TrackData } from '../game/types/track';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** From the outer lane to the edge of the picture: the rest of the asphalt, the kerb, the wall and its shade. */
const PAD = 26.5;

/** What the picture covers, in track units. */
export function pictureFrame(track: TrackData): { x: number; y: number; w: number; h: number } {
  const xs = track.cells.map((c) => c.pos.x);
  const ys = track.cells.map((c) => c.pos.y);
  const [x, y] = [Math.min(...xs) - PAD, Math.min(...ys) - PAD];
  return { x, y, w: Math.max(...xs) + PAD - x, h: Math.max(...ys) + PAD - y };
}

function svgEl(name: string, attrs: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function pathOf(points: readonly Vec[], closed = false): string {
  const at = (n: number) => Number(n.toFixed(1));
  return `M${points.map((p) => `${at(p.x)} ${at(p.y)}`).join('L')}${closed ? 'Z' : ''}`;
}

/** A car's number in the paint of that car, as on the board. */
export function carNumber(carId: number, at: Vec): SVGElement {
  const number = svgEl('text', {
    x: at.x,
    y: at.y + 5.5,
    class: `track-number is-${carPaint(carId - 1).digits}`
  });
  number.textContent = String(carId);
  return number;
}

/** Two pictures can be in the page: each has its own id for the grass. */
let pictures = 0;

export function trackPicture(track: TrackData): SVGSVGElement {
  const frame = pictureFrame(track);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `${frame.x} ${frame.y} ${frame.w} ${frame.h}`);
  svg.setAttribute('aria-hidden', 'true');
  const stroke = (
    d: string,
    color: string,
    width: number,
    more: Record<string, string | number> = {}
  ) =>
    svg.append(
      svgEl('path', {
        d,
        fill: 'none',
        stroke: color,
        'stroke-width': width,
        'stroke-linejoin': 'round',
        ...more
      })
    );
  const area = pitArea(track);
  const line = (from: number, to: number, inset: Parameters<typeof area.line>[2]) =>
    pathOf(area.line(from, to, inset));
  const round = (inset: Parameters<typeof area.line>[2]) => `${line(0, area.length, inset)}Z`;

  // the wall round the outside in the shade it throws, then the asphalt, the infield and the kerbs
  stroke(round(OUTER_EDGE - 5.75), PALETTE.navy, 11.5, { opacity: 0.35 });
  stroke(round(OUTER_EDGE - 8), PALETTE.wall, 3);
  svg.append(svgEl('path', { d: round(OUTER_EDGE), fill: PALETTE.asphalt }));
  const pattern = svgEl('pattern', {
    id: `mown-${(pictures += 1)}`,
    width: 130,
    height: 10,
    patternUnits: 'userSpaceOnUse'
  });
  pattern.append(
    svgEl('rect', { width: 130, height: 10, fill: PALETTE.grass }),
    svgEl('rect', { width: 65, height: 10, fill: PALETTE['grass-mown'] })
  );
  svg.append(pattern, svgEl('path', { d: round(area.edge), fill: `url(#${pattern.id})` }));
  // red and white in turn, 4 stripes a cell: one path for each colour
  for (const inset of [OUTER_KERB, (u: number) => area.edge(u) + KERB_WIDTH / 2 - 1]) {
    for (const [side, color] of [PALETTE.red, PALETTE.wall].entries()) {
      const stripes = Array.from({ length: 2 * area.length }, (_s, i) => {
        const from = (2 * i + side) / 4;
        return line(from, from + 1 / 4, inset);
      });
      stroke(stripes.join(''), color, KERB_WIDTH);
    }
  }

  if (area.lane) {
    const { leave, from, to, join } = area.lane;
    stroke(line(from, to, LANE_1_EDGE), PALETTE.wall, 3);
    // dashed where cars come in and go out
    const dashes = [
      [leave, from],
      [to, join]
    ].flatMap(([a = 0, b = 0]) =>
      [0.125, 0.625].map((k) => line(a + (b - a) * k, a + (b - a) * (k + 0.25), LANE_1_EDGE))
    );
    stroke(dashes.join(''), PALETTE.wall, 2, { opacity: 0.75 });
  }
  for (const box of pitBoxViews(track, MAX_CARS, null)) {
    svg.append(
      svgEl('path', {
        d: pathOf([...box.walls, ...box.mouth], true),
        fill: carColor(box.carId - 1),
        opacity: 0.35
      })
    );
    stroke(pathOf(box.walls), PALETTE.wall, 1.5, { opacity: 0.8 });
    svg.append(carNumber(box.carId, box.label));
  }
  // the dashed lines between the lanes: two dashes a cell
  for (const inset of [LANE_1_2, LANE_2_3]) {
    const dashes = Array.from({ length: 2 * area.length }, (_d, i) =>
      line(i / 2 + 0.125, i / 2 + 0.375, inset)
    );
    stroke(dashes.join(''), PALETTE.wall, 2, { opacity: 0.75 });
  }

  // the start line: two rows of squares across the lanes
  const start = track.cells.find((c) => c.tags?.includes('START_FINISH'));
  const row = track.cells.filter(
    (c) => c.zoneIndex === start?.zoneIndex && c.laneIndex !== PIT_LANE
  );
  const ends = [row[0]?.pos, row.at(-1)?.pos] as const;
  if (ends[0] && ends[1]) {
    const [a, b] = ends;
    const size = Math.hypot(b.x - a.x, b.y - a.y);
    const t = { x: (b.x - a.x) / size, y: (b.y - a.y) / size };
    const across = (side: number) =>
      pathOf([
        { x: a.x - 12 * t.x - side * t.y, y: a.y - 12 * t.y + side * t.x },
        { x: b.x + 12 * t.x - side * t.y, y: b.y + 12 * t.y + side * t.x }
      ]);
    stroke(across(0), PALETTE.navy, 12);
    stroke(across(-3), PALETTE.wall, 6, { 'stroke-dasharray': '6 6' });
    stroke(across(3), PALETTE.wall, 6, { 'stroke-dasharray': '6 6', 'stroke-dashoffset': 6 });
  }
  return svg;
}

/** The picture of `trackId` in `root` (the race setup): fetched, and nothing at all when it cannot be. */
export async function showTrackPicture(root: HTMLElement, trackId: string): Promise<void> {
  if (root.dataset.track === trackId) return;
  root.dataset.track = trackId;
  root.setAttribute('aria-label', `The track: ${trackName(trackId)}`);
  let picture: SVGSVGElement | null = null;
  try {
    const url = `${import.meta.env.BASE_URL}tracks/${encodeURIComponent(trackId)}.json`;
    picture = trackPicture(trackOfJson(await (await fetch(url)).json()));
  } catch {
    // no picture; the race itself says what is wrong with the track
  }
  // another track may have been picked while this one was on its way
  if (root.dataset.track !== trackId) return;
  root.replaceChildren(...(picture ? [picture] : []));
  if (!picture) delete root.dataset.track;
}
