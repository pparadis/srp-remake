import { describe, expect, it } from 'vitest';
import small from '../../../public/tracks/oval16_3lanes.json';
import big from '../../../public/tracks/oval32_3lanes.json';
import { parseTrack } from '../../validation/track_schema';
import type { TrackData } from '../types/track';
import { laneWearPerProgress } from './bend_wear';
import { computeSqueezeTargets, computeValidTargets, routeCells } from './movement_system';
import { roundWear } from './resource_system';
import { buildTrackIndex, type TrackIndex } from './track_index';

const smallIndex = buildTrackIndex(small as unknown as TrackData);
const bigIndex = buildTrackIndex(parseTrack(big));
const factorsOf = (index: TrackIndex, lane: number) =>
  index.track.cells
    .filter((c) => c.laneIndex === lane)
    .map((c) => index.bendFactor.get(c.id) ?? NaN);
const costs = {
  tireRate: 0.4,
  fuelRate: 0.4,
  setup: {
    compound: 'medium' as const,
    psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
    wing: 'medium' as const
  }
};

describe('what a bend costs in tire (#297) [bend-wear]', () => {
  it('a straight cell costs 1 in every lane, on both tracks', () => {
    for (const index of [smallIndex, bigIndex]) {
      for (const lane of [1, 2, 3]) expect(Math.min(...factorsOf(index, lane))).toBe(1);
    }
  });

  it('the tighter the bend the more, by one formula: the inside most, the small oval more than the big one', () => {
    const tightest = [smallIndex, bigIndex].map((index) =>
      [1, 2, 3].map((lane) => Math.max(...factorsOf(index, lane)))
    );
    expect(tightest[0]).toEqual([3.27, 2.81, 2.39].map((x) => expect.closeTo(x, 1)));
    expect(tightest[1]).toEqual([1.6, 1.53, 1.46].map((x) => expect.closeTo(x, 1)));
  });

  it('a square bend of 90 degrees a cell costs 1 + (90 / 20)²', () => {
    const corners = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1]
    ];
    const square = buildTrackIndex({
      trackId: 'square',
      zones: 4,
      lanes: 1,
      cells: corners.map(([x = 0, y = 0], i) => ({
        id: `C${i}`,
        zoneIndex: i + 1,
        laneIndex: 1,
        forwardIndex: i,
        pos: { x, y },
        next: [`C${(i + 1) % 4}`]
      }))
    });
    expect([...square.bendFactor.values()]).toEqual([21.25, 21.25, 21.25, 21.25]);
  });

  it('a lap outside costs about the tire of a lap inside, and the fuel of its extra cells', () => {
    const lap = laneWearPerProgress(smallIndex);
    expect(lap.tire.outer / lap.tire.inner).toBeCloseTo(0.965, 2);
    expect(lap.fuel.outer).toBeCloseTo(32 / 28, 5);
    expect(lap.fuel.inner).toBe(1);
    const bigLap = laneWearPerProgress(bigIndex);
    expect(bigLap.tire.outer / bigLap.tire.inner).toBeCloseTo(1.03, 2);
  });
});

describe('a move is priced by the cells it drives through [bend-wear]', () => {
  const at = (lane: number, fwd: number) =>
    smallIndex.track.cells.find((c) => c.laneIndex === lane && c.forwardIndex === fwd)!;
  const wearOf = (from: string, to: string, occupied = new Set<string>()) =>
    routeCells(smallIndex, from, to, occupied, 9)!
      .slice(1)
      .reduce((sum, id) => sum + smallIndex.bendFactor.get(id)!, 0);

  it('8 cells on the straight and 8 into the bend: the same fuel, more tire, and the bend part is told', () => {
    const go = (from: number) =>
      computeValidTargets(smallIndex, at(1, from).id, new Set(), 8, {}, costs).get(
        at(1, (from + 8) % 28).id
      )!;
    const bend = go(4); // cells 5 to 12: the whole first bend
    // it ends a cell past the corner, which costs 2 cells more (#267)
    expect(bend).toMatchObject({
      distance: 8,
      fuelCost: 3.2,
      tireCost: 9,
      bendTire: 5,
      cornerTire: 0.8
    });
    expect(go(26)).toMatchObject({ distance: 8, fuelCost: 3.2, tireCost: 3.4 });
    const straight = computeValidTargets(smallIndex, at(1, 0).id, new Set(), 5, {}, costs).get(
      at(1, 5).id
    )!;
    expect(straight.tireCost).toBe(roundWear(5 * 0.4 * 0.9));
    expect(straight).not.toHaveProperty('bendTire');
  });

  it('every target on the track charges exactly the route that is drawn', () => {
    for (const from of [at(1, 4), at(2, 6), at(3, 8), at(2, 20)]) {
      const targets = computeValidTargets(
        smallIndex,
        from.id,
        new Set(),
        9,
        {},
        { ...costs, tireRate: 100 }
      );
      for (const [id, info] of targets) {
        if (smallIndex.cellMap.get(id)!.laneIndex === 0) continue;
        const size = info.moveSpend! < 8 ? 0.9 : info.moveSpend === 8 ? 1 : 1.1;
        // without what running through a corner costs (#267)
        expect(info.tireCost - (info.cornerTire ?? 0), `${from.id} to ${id}`).toBeCloseTo(
          wearOf(from.id, id) * 100 * size,
          0
        );
      }
    }
  });

  it('of two routes at one price the easier on the tires wins [route-search]', () => {
    // Every way to spend the points of the offered route, by hand: none may wear less.
    const { cellMap } = smallIndex;
    for (const from of smallIndex.track.cells.filter((c) => c.laneIndex > 0)) {
      const best = new Map<string, { price: number; units: number }>();
      const walk = (id: string, steps: number, changes: number, units: number) => {
        const cell = cellMap.get(id)!;
        const price = steps + changes;
        const known = best.get(id);
        if (
          steps > 0 &&
          (!known || price < known.price || (price === known.price && units < known.units))
        ) {
          best.set(id, { price, units });
        }
        for (const nextId of cell.next) {
          const next = cellMap.get(nextId)!;
          if (next.laneIndex === 0) continue;
          const gain = (smallIndex.lapPos.get(nextId)! - smallIndex.lapPos.get(id)! + 28.0001) % 28;
          const change = next.laneIndex !== cell.laneIndex && gain >= 0.45 ? 1 : 0;
          if (steps + 1 + changes + change > 6) continue;
          walk(nextId, steps + 1, changes + change, units + smallIndex.bendFactor.get(nextId)!);
        }
      };
      walk(from.id, 0, 0, 0);
      const targets = computeValidTargets(
        smallIndex,
        from.id,
        new Set(),
        6,
        {},
        { ...costs, tireRate: 100 }
      );
      for (const [id, info] of targets) {
        if (cellMap.get(id)!.laneIndex === 0) continue;
        expect(info.moveSpend, `${from.id} to ${id}`).toBe(best.get(id)!.price);
        expect(info.tireCost - (info.cornerTire ?? 0), `${from.id} to ${id}`).toBeCloseTo(
          best.get(id)!.units * 90,
          0
        );
      }
    }
  });

  it('a push past a car in a bend pays the bend and the car', () => {
    const from = at(1, 6);
    const push = computeSqueezeTargets(
      smallIndex,
      from.id,
      new Set([from.id, at(1, 8).id]),
      8,
      costs
    ).get(at(1, 9).id)!;
    const units = [7, 8, 9].reduce((sum, f) => sum + smallIndex.bendFactor.get(at(1, f).id)!, 0);
    expect(push.tireCost).toBeCloseTo(units * 0.4 * 0.9 + 7, 1);
  });
});
