/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import track from '../../public/tracks/oval16_3lanes.json';
import { pitArea } from '../game/scenes/rendering/pit_area';
import type { TrackData } from '../game/types/track';
import { lapKeyframes, lapPoints, mountHomeTrack, pitLapPoints } from './home_track';

const TRACK = track as unknown as TrackData;
const AREA = pitArea(TRACK);
const lanePoints = (lane: number) =>
  TRACK.cells.filter((c) => c.laneIndex === lane && c.box === undefined).map((c) => c.pos);
const away = (p: { x: number; y: number }, points: Array<{ x: number; y: number }>) =>
  Math.min(...points.map((q) => Math.hypot(q.x - p.x, q.y - p.y)));
let root: HTMLElement;
const cars = () => [...root.querySelectorAll<HTMLImageElement>('img.home-car')];

beforeEach(() => {
  root = document.createElement('div');
  document.body.replaceChildren(root);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (Element.prototype as Partial<Element>).animate;
});

describe('pitLapPoints', () => {
  it('is a lap on lane 1, then one through every cell of the pit lane, with no jump', () => {
    const lap = pitLapPoints(AREA)!;
    const [first, second] = [lap.slice(0, lap.length / 2), lap.slice(lap.length / 2)];
    for (const cell of lanePoints(1)) expect(away(cell, first)).toBeLessThan(1);
    // the sampled points are a quarter of a cell apart
    for (const cell of lanePoints(0)) expect(away(cell, second)).toBeLessThan(9);
    lap.forEach((p, i) => {
      const next = lap[(i + 1) % lap.length]!;
      expect(Math.hypot(next.x - p.x, next.y - p.y)).toBeLessThan(25);
    });
  });

  it('is null without a pit lane, and the other cars still run', () => {
    const noPit = { ...TRACK, cells: TRACK.cells.filter((c) => c.laneIndex !== 0) };
    expect(pitLapPoints(pitArea(noPit))).toBeNull();
    mountHomeTrack(root, noPit);
    expect(cars()).toHaveLength(6);
  });
});

describe('lapPoints', () => {
  it.each([1, 2, 3])('passes the cells of lane %i', (lane) => {
    const lap = lapPoints(AREA, lane);
    for (const cell of lanePoints(lane)) expect(away(cell, lap)).toBeLessThan(12);
  });
});

describe('lapKeyframes', () => {
  const frames = lapKeyframes(lapPoints(AREA, 2), 0.3, { x: 0, y: 0 });
  const angle = (transform: string) => Number(/rotate\((.*)deg\)/.exec(transform)![1]);
  const place = (transform: string) => /translate\([^)]*\)/.exec(transform)![0];

  it('ends where it began, one whole turn later, with no jump on the way', () => {
    expect(place(frames.at(-1)!.transform)).toBe(place(frames[0]!.transform));
    expect(angle(frames.at(-1)!.transform) - angle(frames[0]!.transform)).toBeCloseTo(360, 0);
    for (let i = 1; i < frames.length; i += 1) {
      expect(Math.abs(angle(frames[i]!.transform) - angle(frames[i - 1]!.transform))).toBeLessThan(
        20
      );
    }
  });

  it('runs from 0 to 1 in order', () => {
    expect([frames[0]!.offset, frames.at(-1)!.offset]).toEqual([0, 1]);
    for (let i = 1; i < frames.length; i += 1) {
      expect(frames[i]!.offset).toBeGreaterThan(frames[i - 1]!.offset);
    }
  });
});

describe('mountHomeTrack', () => {
  // the browser parts jsdom has not: the animations, the observer and the "less motion" setting
  function browser() {
    const laps: Array<{
      play: () => void;
      pause: () => void;
      cancel: () => void;
      running: boolean;
    }> = [];
    Element.prototype.animate = vi.fn(() => {
      const lap = {
        running: true,
        play: () => void (lap.running = true),
        pause: () => void (lap.running = false),
        cancel: () => void (lap.running = false)
      };
      laps.push(lap);
      return lap as unknown as Animation;
    });
    const motion = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', () => motion);
    let see: (onScreen: boolean) => void = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(report: (entries: Array<{ isIntersecting: boolean }>) => void) {
          see = (isIntersecting) => report([{ isIntersecting }]);
        }
        observe() {}
      }
    );
    const less = (matches: boolean) => {
      motion.matches = matches;
      motion.dispatchEvent(new Event('change'));
    };
    return { laps, less, see: (onScreen: boolean) => see(onScreen) };
  }
  const running = (laps: Array<{ running: boolean }>) => laps.filter((lap) => lap.running).length;

  it('puts seven different cars on the track', () => {
    mountHomeTrack(root);
    expect(new Set(cars().map((car) => car.src)).size).toBe(7);
    expect(cars().every((car) => car.style.transform.startsWith('translate('))).toBe(true);
    expect(root.querySelector('svg')).not.toBeNull();
  });

  it('runs, each with its number, only while the track is on the screen and the page is visible', () => {
    const { laps, see } = browser();
    mountHomeTrack(root);
    expect(laps).toHaveLength(0);
    see(true);
    expect(running(laps)).toBe(14);
    see(false); // scrolled past, or another screen
    expect(running(laps)).toBe(0);
    see(true);
    expect(laps).toHaveLength(14);
    expect(running(laps)).toBe(14);

    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(running(laps)).toBe(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(running(laps)).toBe(14);
  });

  it('stands still for a player who asks for less motion, also when that changes', () => {
    const { laps, less, see } = browser();
    less(true);
    mountHomeTrack(root);
    see(true);
    expect(laps).toHaveLength(0);
    less(false);
    expect(running(laps)).toBe(14);
    less(true);
    expect(running(laps)).toBe(0);
  });
});
