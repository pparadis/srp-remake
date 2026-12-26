import { describe, expect, it } from 'vitest';
import small from '../../../public/tracks/oval16_3lanes.json';
import big from '../../../public/tracks/oval32_3lanes.json';
import { parseTrack } from '../../validation/track_schema';
import type { TrackData } from '../types/track';
import { laneTireFactors, laneWearPerProgress } from './lane_trade_off';
import { computeValidTargets, laneTireFactor } from './movement_system';
import { moveFactor } from './resource_system';
import { buildTrackIndex } from './track_index';

const smallIndex = buildTrackIndex(small as unknown as TrackData);
const bigIndex = buildTrackIndex(parseTrack(big));

describe('the lane table (#268) [lane-trade-off]', () => {
  it('reads the lane lengths of both ovals', () => {
    expect([1, 2, 3].map((l) => smallIndex.laneLength.get(l))).toEqual([28, 30, 32]);
    expect([1, 2, 3].map((l) => bigIndex.laneLength.get(l))).toEqual([56, 58, 60]);
  });

  it('prices tire per cell by lane: the inside 1.05, the outside easier by its extra distance', () => {
    const s = laneTireFactors(smallIndex);
    expect([s.inner, s.middle, s.outer]).toEqual([
      expect.closeTo(1.05, 3),
      expect.closeTo(0.924, 3),
      expect.closeTo(0.814, 3)
    ]);
    const b = laneTireFactors(bigIndex);
    expect([b.inner, b.middle, b.outer]).toEqual([
      expect.closeTo(1.05, 3),
      expect.closeTo(0.985, 3),
      expect.closeTo(0.924, 3)
    ]);
  });

  it('a lap outside wears less tire than a lap inside, for more cells and more fuel', () => {
    const lap = laneWearPerProgress(smallIndex);
    expect(lap.tire.outer / lap.tire.inner).toBeCloseTo(0.886, 3); // 11.4% less tire for 14.3% more cells
    expect(lap.fuel.outer).toBeCloseTo(32 / 28, 5);
    expect(lap.fuel.inner).toBe(1);
  });

  it('a lane has its factor, the pit lane none', () => {
    expect(laneTireFactor(3, smallIndex)).toBeCloseTo(0.814, 3);
    expect(laneTireFactor(0, smallIndex)).toBe(1);
  });
});

describe('a move is priced by its target lane [lane-trade-off]', () => {
  const start = smallIndex.track.cells.find((c) => c.laneIndex === 2 && c.forwardIndex === 3)!;
  const costs = {
    tireRate: 10,
    fuelRate: 10,
    setup: {
      compound: 'hard' as const,
      psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
      wing: 'medium' as const
    }
  };

  it('costs the outside lane 0.775 of the inside one, and fuel the same', () => {
    // The same walk and the same price, ending in lane 1 or in lane 3.
    const targets = computeValidTargets(smallIndex, start.id, new Set(), 8, {}, costs);
    const all = [...targets].map(([id, info]) => ({
      ...info,
      lane: smallIndex.cellMap.get(id)!.laneIndex
    }));
    const inner = all.find((t) => t.lane === 1 && t.distance === 6)!;
    const outer = all.find(
      (t) => t.lane === 3 && t.distance === 6 && t.moveSpend === inner.moveSpend
    )!;
    const size = moveFactor(inner.moveSpend!).tire; // 6 cells and a lane change: a 7, the conservative size
    expect(inner.tireCost).toBeCloseTo(6 * 10 * size * 1.05, 0);
    expect(outer.tireCost).toBeCloseTo(6 * 10 * size * 0.81375, 0);
    expect(outer.fuelCost).toBe(inner.fuelCost);
  });
});
