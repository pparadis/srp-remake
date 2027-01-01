import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import bigTrack from '../../../public/tracks/oval32_3lanes.json';
import {
  applyAction,
  canSkipTurn,
  computeTargets,
  createRace,
  createRaceContext,
  decideBotAction,
  getActiveCar,
  type RaceState
} from '../race/race_engine';
import type { RaceOption } from '../rules/race_options';
import type { TrackData } from '../types/track';
import { lockupRoll } from './bot_style';
import { detectFeel, createFeelMemory } from './feel_events';
import { movePath } from './move_path';
import { pushRisk } from './push_system';
import { feedLines } from './race_feed';
import { buildTrackIndex, cornerOvershoot, inBend, rankPosition } from './track_index';

const ctx = createRaceContext(track as unknown as TrackData);
const SEATS = [
  { isBot: false, ownerId: 'P1' },
  { isBot: false, ownerId: 'P2' }
];
const cellOf = (id: string) => ctx.cellMap.get(id)!;

// Car 1 on turn on `cellId`, car 2 out of the way.
function raceAt(cellId: string, options: RaceOption[] = ['push_limit'], seed = 0): RaceState {
  const state = createRace(ctx, SEATS, 5, seed, undefined, options);
  const car = getActiveCar(state);
  car.cellId = cellId;
  for (const other of state.cars) {
    if (other !== car) other.cellId = cellId === 'Z28_L3_00' ? 'Z27_L3_00' : 'Z28_L3_00';
  }
  return state;
}

const pushesOf = (state: RaceState) =>
  [...computeTargets(ctx, state, getActiveCar(state))].filter(([, t]) => t.push !== undefined);

const mainCells = ctx.track.cells.filter((c) => c.laneIndex !== 0).map((c) => c.id);

describe('[push] going over the move limit (#271)', () => {
  it('the odds are 10 and 25%, and 10 more for each full 10% of tire under 50', () => {
    const at = (tire: number) => [pushRisk(1, tire), pushRisk(2, tire)];
    expect(at(100)).toEqual([10, 25]);
    expect(at(41)).toEqual([10, 25]);
    expect(at(40)).toEqual([20, 35]);
    expect(at(15)).toEqual([40, 55]);
    expect(at(1)).toEqual([50, 65]);
  });

  it('a target in a bend adds 15 to the odds, on top of the worn tire', () => {
    expect([pushRisk(1, 100, true), pushRisk(2, 100, true)]).toEqual([25, 40]);
    expect(pushRisk(2, 15, true)).toBe(70);
    const seen = new Set<boolean>();
    for (const id of mainCells) {
      const state = raceAt(id);
      for (const [target, info] of pushesOf(state)) {
        const bend = inBend(ctx.trackIndex, rankPosition(ctx.trackIndex, cellOf(target)));
        seen.add(bend);
        expect(info.pushRisk).toBe(pushRisk(info.push!, getActiveCar(state).tire, bend));
        expect(info.pushBend === true).toBe(bend);
      }
    }
    expect(seen.size).toBe(2);
  });

  // The zones of each lane's first and last cell of each bend, as the board draws them: the cells where a straight meets
  // the curve (x 300 and 820 on the small oval, 388 and 1428 on the big one) are outside.
  it.each([
    {
      size: 'small',
      data: track,
      // lane 1, 2, 3: an outer lane has more cells, so its bends are longer and start later
      lanes: [
        [
          [8, 12],
          [22, 26]
        ],
        [
          [8, 13],
          [23, 28]
        ],
        [
          [8, 14],
          [24, 30]
        ]
      ]
    },
    {
      size: 'big',
      data: bigTrack,
      lanes: [
        [
          [16, 26],
          [44, 54]
        ],
        [
          [16, 27],
          [45, 56]
        ],
        [
          [16, 28],
          [46, 58]
        ]
      ]
    }
  ])('the ends of each bend, in each lane of the $size oval', ({ data, lanes }) => {
    const index = buildTrackIndex(data as unknown as TrackData);
    lanes.forEach((bends, i) => {
      const cells = index.track.cells.filter((c) => c.laneIndex === i + 1);
      const inside = cells.filter((c) => inBend(index, rankPosition(index, c)));
      const straight = cells.filter((c) => !inBend(index, rankPosition(index, c)));
      // on the straights the lane stays on one y
      expect(new Set(straight.map((c) => c.pos.y)).size).toBe(2);
      const zones = inside.map((c) => c.zoneIndex).sort((a, b) => a - b);
      const runs = zones
        .filter((z) => !zones.includes(z - 1))
        .map((z) => {
          let end = z;
          while (zones.includes(end + 1)) end += 1;
          return [z, end];
        });
      expect(runs).toEqual(bends);
    });
  });

  it('only main-lane cells 1 or 2 points over the cap, never to or from the pit lane, none with the option off', () => {
    let seen = 0;
    for (const id of ctx.track.cells.map((c) => c.id)) {
      const state = raceAt(id);
      const car = getActiveCar(state);
      const pushes = pushesOf(state);
      if (cellOf(id).laneIndex === 0) expect(pushes).toEqual([]);
      for (const [target, info] of pushes) {
        seen += 1;
        expect(cellOf(target).laneIndex).not.toBe(0);
        const cap = info.moveSpend! - info.push!;
        expect([1, 2]).toContain(info.push);
        expect(computeTargets(ctx, raceAt(id, []), car).has(target)).toBe(false);
        expect(cap).toBeGreaterThan(0);
      }
      expect(pushesOf(raceAt(id, []))).toEqual([]);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('is not offered with no tire or no fuel, nor past what the cycle has left', () => {
    for (const edit of [{ tire: 0 }, { fuel: 0 }]) {
      const state = raceAt(mainCells[0]!);
      Object.assign(getActiveCar(state), edit);
      expect(pushesOf(state)).toEqual([]);
    }
    const state = raceAt(mainCells[0]!);
    getActiveCar(state).moveCycle.spent = [9, 9, 9, 9, 0];
    getActiveCar(state).moveCycle.index = 4;
    expect(pushesOf(state)).toEqual([]);
  });

  it('a clean push lands on its cell; a lock-up stops 3 cells short, pays in full and loses the tow [push]', () => {
    const from = 'Z01_L1_00';
    // in the tow, so a lock-up has something to lose
    const inTow = () => {
      const state = raceAt(from);
      getActiveCar(state).draftTurns = 1;
      return state;
    };
    const [target, info] = pushesOf(inTow())[0]!;

    const clean = inTow();
    const car = getActiveCar(clean);
    expect(applyAction(ctx, clean, { type: 'move', targetCellId: target, roll: 99 }).ok).toBe(true);
    expect(car).toMatchObject({ cellId: target, pushes: 1 });
    expect(car.tire).toBeCloseTo(100 - info.tireCost, 5);
    expect(car.lockups).toBeUndefined();

    const locked = inTow();
    const victim = getActiveCar(locked);
    const result = applyAction(ctx, locked, { type: 'move', targetCellId: target, roll: 0 });
    const path = movePath(ctx.trackIndex, from, target);
    expect(victim.cellId).toBe(path.at(-4));
    expect(cellOf(victim.cellId).laneIndex).not.toBe(0);
    expect(result).toMatchObject({ ok: true, moveSpend: info.moveSpend });
    expect(victim).toMatchObject({ pushes: 1, lockups: 1, draftTurns: 0 });
    expect(victim.tire).toBeCloseTo(100 - info.tireCost - 3, 5);
    expect(victim.moveCycle.spent[0]).toBe(info.moveSpend);
  });

  it('solo, the seed and the count of pushes decide it; a roll on the action wins over them', () => {
    const from = 'Z01_L1_00';
    const seeds = Array.from({ length: 60 }, (_slot, i) => i + 1);
    const outcomes = seeds.map((seed) => {
      const state = raceAt(from, ['push_limit'], seed);
      const car = getActiveCar(state);
      const [target, info] = pushesOf(state)[0]!;
      applyAction(ctx, state, { type: 'move', targetCellId: target });
      expect(car.lockups === 1).toBe(lockupRoll(seed, car.carId, 0) < info.pushRisk!);
      return car.lockups === 1;
    });
    expect(new Set(outcomes)).toEqual(new Set([true, false]));
  });

  it('is never forced: a car with only a push may skip', () => {
    const state = raceAt('Z01_L1_00');
    const only = new Map(pushesOf(state).slice(0, 1));
    expect(canSkipTurn(ctx, getActiveCar(state), only)).toBe(true);
  });

  it('with the corner option, a lock-up pays for the corner only where it still ran through it [corners]', () => {
    let short = 0;
    for (const from of mainCells) {
      const options: RaceOption[] = ['corners', 'push_limit'];
      for (const [target, info] of pushesOf(raceAt(from, options))) {
        if (!info.cornerTire) continue;
        const state = raceAt(from, options);
        const car = getActiveCar(state);
        applyAction(ctx, state, { type: 'move', targetCellId: target, roll: 0 });
        if (cornerOvershoot(ctx.trackIndex, cellOf(from), cellOf(car.cellId)) > 0) continue;
        short += 1;
        expect(car.tire).toBeCloseTo(100 - (info.tireCost - info.cornerTire) - 3, 0);
      }
    }
    expect(short).toBeGreaterThan(0);
  });

  it('the autopilot never pushes', () => {
    for (const from of mainCells) {
      const state = raceAt(from);
      const { action, targets } = decideBotAction(ctx, state, 'autopilot');
      if (action.type === 'move') expect(targets.get(action.targetCellId)?.push).toBeUndefined();
    }
  });

  it('a lock-up is said in the feed, and felt by the car it happens to', () => {
    const state = raceAt('Z01_L1_00');
    const [target] = pushesOf(state)[0]!;
    const before = structuredClone(state);
    applyAction(ctx, state, { type: 'move', targetCellId: target, roll: 0 });
    const lines = feedLines(ctx, before, state, (c) => `Car ${c.carId}`);
    const id = before.turn.order[0]!;
    expect(lines.map((l) => l.text)).toContain(`Car ${id} locked up pushing: 3 cells short`);
    const view = (s: RaceState) => ({
      myCarId: id,
      raceLaps: 5,
      finished: false,
      canControl: false,
      cars: s.cars.map((c) => ({ ...c, lapCount: c.lapCount ?? 0 }))
    });
    const memory = createFeelMemory();
    detectFeel(memory, view(before));
    expect(detectFeel(memory, view(state))).toContainEqual({ type: 'lockup' });
  });
});
