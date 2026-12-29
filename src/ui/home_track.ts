// The home page's track (#348): the picture of the real one with cars lapping on it. Each car is an <img> moved by a
// CSS transform animation, which the browser's compositor plays on its own: no script per frame, and the track under the
// cars is not painted again (SVG's own animation repainted all of it every frame).
import track from '../../public/tracks/oval16_3lanes.json';
import { INNER_MAIN_LANE, MIDDLE_MAIN_LANE, OUTER_MAIN_LANE, PIT_LANE } from '../game/constants';
import { must } from '../game/must';
import {
  LANE_1_EDGE,
  PIT_LANE_EDGE,
  pitArea,
  type PitArea,
  type Vec
} from '../game/scenes/rendering/pit_area';
import { carSprite } from '../game/systems/spawn_system';
import { trackOfJson, type TrackData } from '../game/types/track';
import { carNumber, pictureFrame, trackPicture } from './track_picture';

/** A car in track units: as the pictures' (71 x 131), a little larger than on the board. */
const CAR = { w: 20, h: 36.9 };

/** The cars, spread out so that the part of the track on the page is never empty: the one of the pit lane drives through it every other lap. `at`: how far round its path it starts. */
const FIELD = [
  { sprite: 0, lane: PIT_LANE, at: 0.93, seconds: 34 },
  { sprite: 1, lane: MIDDLE_MAIN_LANE, at: 0.79, seconds: 18.5 },
  { sprite: 3, lane: MIDDLE_MAIN_LANE, at: 0.12, seconds: 18.5 },
  { sprite: 8, lane: MIDDLE_MAIN_LANE, at: 0.45, seconds: 18.5 },
  { sprite: 2, lane: OUTER_MAIN_LANE, at: 0.61, seconds: 20 },
  { sprite: 5, lane: OUTER_MAIN_LANE, at: 0.94, seconds: 20 },
  { sprite: 7, lane: OUTER_MAIN_LANE, at: 0.27, seconds: 20 }
] as const;

/** From the lane-1 line to the middle of the pit lane. */
const PIT_INSET = (LANE_1_EDGE + PIT_LANE_EDGE) / 2;

/** A closed path along the track without its last point, which is the first again; every fourth point is smooth enough. */
function closedPath(line: Vec[]): Vec[] {
  return line.filter((_p, i) => i % 4 === 0 && i < line.length - 1);
}

/** A lap in a main lane, down the middle of it. */
export function lapPoints(area: PitArea, lane: number): Vec[] {
  return closedPath(area.line(0, area.length, (INNER_MAIN_LANE - lane) * 24));
}

/**
 * Two laps as one closed path, from where the pit exit joins lane 1: round on lane 1, then round again through the pit
 * lane. Null when the track has no pit lane.
 */
export function pitLapPoints(area: PitArea): Vec[] | null {
  if (!area.lane) return null;
  const { leave, from, to, join } = area.lane;
  const ease = (t: number) => t * t * (3 - 2 * t);
  const inset = (u: number): number => {
    const second = u - 2 * area.length;
    if (second < leave || second > join) return 0;
    if (second < from) return PIT_INSET * ease((second - leave) / (from - leave));
    return second <= to ? PIT_INSET : PIT_INSET * ease((join - second) / (join - to));
  };
  return closedPath(area.line(join, join + 2 * area.length, inset));
}

/**
 * One lap of a smooth closed path as the keyframes of a car at an even speed, beginning `at` of the way round. Lengths are in
 * percent of the car's own size, so the picture can have any size.
 */
export function lapKeyframes(
  points: Vec[],
  at: number,
  origin: Vec
): Array<{ offset: number; transform: string }> {
  const n = points.length;
  const first = Math.floor(at * n);
  const point = (i: number) => must(points[(first + i + n) % n], 'point of the lap');
  const lengths = points.map((_p, i) => {
    const [a, b] = [point(i), point(i + 1)];
    return Math.hypot(b.x - a.x, b.y - a.y);
  });
  const total = lengths.reduce((sum, size) => sum + size, 0);
  let done = 0;
  let turned: number | null = null;
  return Array.from({ length: n + 1 }, (_k, i) => {
    const [p, before, after] = [point(i), point(i - 1), point(i + 1)];
    const heading = Math.atan2(after.y - before.y, after.x - before.x);
    // never the long way round when the angle passes 180 degrees
    turned =
      turned === null
        ? heading
        : turned + Math.atan2(Math.sin(heading - turned), Math.cos(heading - turned));
    const x = ((p.x - origin.x - CAR.w / 2) / CAR.w) * 100;
    const y = ((p.y - origin.y - CAR.h / 2) / CAR.h) * 100;
    // the cars of the pictures point up
    const angle = (turned * 180) / Math.PI + 90;
    const transform = `translate(${x.toFixed(1)}%, ${y.toFixed(1)}%) rotate(${angle.toFixed(1)}deg)`;
    const offset = i === n ? 1 : done / total;
    done += lengths[i] ?? 0;
    return { offset, transform };
  });
}

/** Draws the track in `root` and sets the cars going; they stand still for a player who asks for less motion. */
export function mountHomeTrack(root: HTMLElement, data: TrackData = trackOfJson(track)): void {
  const frame = pictureFrame(data);
  root.style.aspectRatio = `${frame.w} / ${frame.h}`;
  const area = pitArea(data);
  const cars = FIELD.flatMap(({ sprite, lane, at, seconds }) => {
    const path = lane === PIT_LANE ? pitLapPoints(area) : lapPoints(area, lane);
    if (!path?.length) return [];
    const frames = lapKeyframes(path, at, frame);
    const img = document.createElement('img');
    img.alt = '';
    img.src = `${import.meta.env.BASE_URL}assets/kenney/${carSprite(sprite)}.png`;
    // the number stays upright while the car turns, as on the board
    const number = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    number.setAttribute('viewBox', `0 0 ${CAR.w} ${CAR.h}`);
    number.append(carNumber(sprite + 1, { x: CAR.w / 2, y: CAR.h / 2 }));
    const upright = frames.map(({ offset, transform }) => ({
      offset,
      transform: transform.replace(/ rotate.*/, '')
    }));
    return [
      { node: img, frames, seconds },
      { node: number, frames: upright, seconds }
    ].map((part) => {
      part.node.setAttribute('class', 'home-car');
      part.node.style.width = `${(CAR.w / frame.w) * 100}%`;
      part.node.style.height = `${(CAR.h / frame.h) * 100}%`;
      part.node.style.transform = must(part.frames[0], 'start of the lap').transform;
      return part;
    });
  });
  root.replaceChildren(trackPicture(data), ...cars.map((car) => car.node));

  const lessMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let onScreen = false;
  let laps: Animation[] = [];
  const update = () => {
    if (lessMotion?.matches) {
      for (const lap of laps) lap.cancel();
      laps = [];
    } else if (onScreen && !document.hidden) {
      if (laps.length === 0) {
        laps = cars.map(({ node, frames, seconds }) =>
          node.animate(frames, { duration: seconds * 1000, iterations: Infinity })
        );
      }
      for (const lap of laps) lap.play();
    } else {
      for (const lap of laps) lap.pause();
    }
  };
  lessMotion?.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  // Off while the page is scrolled past the track or shows another screen (not in jsdom, where the cars stand still)
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)?.isIntersecting ?? false;
      update();
    }).observe(root);
  }
}
