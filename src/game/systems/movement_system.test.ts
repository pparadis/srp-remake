import { describe, expect, it } from 'vitest';
import { computeSqueezeTargets, computeValidTargets } from './movement_system';
import { buildTrackIndex, cornerOvershoot, lapAhead, rankPosition } from './track_index';
import { roundWear } from './resource_system';
import bigTrack from '../../../public/tracks/oval32_3lanes.json';
import type { TrackData } from '../types/track';
import type { CarSetup } from '../types/car';
import track from '../../../public/tracks/oval16_3lanes.json';
import { parseTrack } from '../../validation/track_schema';

function makeTrack(): TrackData {
  return {
    trackId: 'test',
    zones: 2,
    lanes: 4,
    cells: [
      {
        id: 'A0',
        zoneIndex: 1,
        laneIndex: 1,
        forwardIndex: 0,
        pos: { x: 0, y: 0 },
        next: ['B0', 'B1', 'P1']
      },
      {
        id: 'A1',
        zoneIndex: 1,
        laneIndex: 2,
        forwardIndex: 0,
        pos: { x: 0, y: 1 },
        next: ['B0', 'B1', 'B2']
      },
      {
        id: 'A2',
        zoneIndex: 1,
        laneIndex: 3,
        forwardIndex: 0,
        pos: { x: 0, y: 2 },
        next: ['B1', 'B2']
      },
      {
        id: 'B0',
        zoneIndex: 2,
        laneIndex: 1,
        forwardIndex: 1,
        pos: { x: 1, y: 0 },
        next: ['A0', 'A1']
      },
      {
        id: 'B1',
        zoneIndex: 2,
        laneIndex: 2,
        forwardIndex: 1,
        pos: { x: 1, y: 1 },
        next: ['A0', 'A1', 'A2']
      },
      {
        id: 'B2',
        zoneIndex: 2,
        laneIndex: 3,
        forwardIndex: 1,
        pos: { x: 1, y: 2 },
        next: ['A1', 'A2']
      },
      {
        id: 'P1',
        zoneIndex: 1,
        laneIndex: 0,
        forwardIndex: 0,
        pos: { x: 0, y: -1 },
        next: ['P2'],
        tags: ['PIT_ENTRY']
      },
      {
        id: 'P2',
        zoneIndex: 2,
        laneIndex: 0,
        forwardIndex: 1,
        pos: { x: 1, y: -1 },
        next: ['B0'],
        tags: ['PIT_EXIT']
      }
    ]
  };
}

describe('computeValidTargets', () => {
  it('disallows pit entry from non-inner lane [pit-entry]', () => {
    const track = makeTrack();
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A1',
      new Set(),
      2,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('P1')).toBe(false);
  });

  // The fixture above has no edge from lane 2 to the entry, so only this one reaches the lane check.
  it('refuses the pit entry from lane 2 even where an edge leads to it [pit-entry]', () => {
    const track = makeTrack();
    track.cells.find((c) => c.id === 'A1')?.next.push('P1');
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A1',
      new Set(),
      2,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('P1')).toBe(false);
  });

  it('allows pit entry from inner lane', () => {
    const track = makeTrack();
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A0',
      new Set(),
      2,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('P1')).toBe(true);
  });

  it('leaves the pit lane by the exit, along lane 1 only [pit-lane]', () => {
    const track = makeTrack();
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'P1',
      new Set(),
      9,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect([...targets.keys()]).toEqual(['P2', 'B0', 'A0']);
  });

  it('[one-lane-a-move] prevents lane changes beyond adjacent lanes', () => {
    const track = makeTrack();
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A0',
      new Set(),
      1,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('B2')).toBe(false);
  });

  it('[one-lane-a-move] a long move from an edge lane never ends in the other edge lane', () => {
    const index = buildTrackIndex(parseTrack(track));
    const lanesFrom = (cellId: string) =>
      new Set(
        Array.from(
          computeValidTargets(
            index,
            cellId,
            new Set([cellId]),
            9,
            {},
            {
              tireRate: 0.5,
              fuelRate: 0.45,
              setup: { compound: 'soft', psi: { fl: 23, fr: 23, rl: 21, rr: 21 }, wing: 'medium' }
            }
          ).keys(),
          (id) => index.cellMap.get(id)?.laneIndex
        )
      );
    expect(lanesFrom('Z05_L1_00')).toEqual(new Set([1, 2]));
    expect(lanesFrom('Z05_L3_00')).toEqual(new Set([2, 3]));
  });

  it('allows lane change past same-lane block', () => {
    const track = makeTrack();
    const occupied = new Set(['B2']);
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A2',
      occupied,
      2,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('B1')).toBe(true);
  });

  it('allows passing when target lane is clear', () => {
    const track: TrackData = {
      trackId: 'test-3',
      zones: 3,
      lanes: 4,
      cells: [
        {
          id: 'A0',
          zoneIndex: 1,
          laneIndex: 1,
          forwardIndex: 0,
          pos: { x: 0, y: 0 },
          next: ['B0', 'B1']
        },
        {
          id: 'A1',
          zoneIndex: 1,
          laneIndex: 2,
          forwardIndex: 0,
          pos: { x: 0, y: 1 },
          next: ['B0', 'B1', 'B2']
        },
        {
          id: 'A2',
          zoneIndex: 1,
          laneIndex: 3,
          forwardIndex: 0,
          pos: { x: 0, y: 2 },
          next: ['B1', 'B2']
        },
        {
          id: 'B0',
          zoneIndex: 2,
          laneIndex: 1,
          forwardIndex: 1,
          pos: { x: 1, y: 0 },
          next: ['C0', 'C1']
        },
        {
          id: 'B1',
          zoneIndex: 2,
          laneIndex: 2,
          forwardIndex: 1,
          pos: { x: 1, y: 1 },
          next: ['C0', 'C1', 'C2']
        },
        {
          id: 'B2',
          zoneIndex: 2,
          laneIndex: 3,
          forwardIndex: 1,
          pos: { x: 1, y: 2 },
          next: ['C1', 'C2']
        },
        {
          id: 'C0',
          zoneIndex: 3,
          laneIndex: 1,
          forwardIndex: 2,
          pos: { x: 2, y: 0 },
          next: ['A0', 'A1']
        },
        {
          id: 'C1',
          zoneIndex: 3,
          laneIndex: 2,
          forwardIndex: 2,
          pos: { x: 2, y: 1 },
          next: ['A0', 'A1', 'A2']
        },
        {
          id: 'C2',
          zoneIndex: 3,
          laneIndex: 3,
          forwardIndex: 2,
          pos: { x: 2, y: 2 },
          next: ['A1', 'A2']
        }
      ]
    };
    const occupied = new Set(['B0']);
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A1',
      occupied,
      3,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('B1')).toBe(true);
    expect(targets.has('B2')).toBe(true);
    expect(targets.has('C1')).toBe(true);
    expect(targets.has('C2')).toBe(true);
  });

  it('blocks same-lane passing but still allows lane-change passing on real track', () => {
    const occupied = new Set(['Z11_L1_00']);
    const targets = computeValidTargets(
      buildTrackIndex(track as TrackData),
      'Z10_L1_00',
      occupied,
      3,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('Z12_L1_00')).toBe(false);
    expect(targets.has('Z12_L2_00')).toBe(true);
  });

  it('allows pit exit to lane 1 on real track [pit-lane]', () => {
    const occupied = new Set<string>();
    const targets = computeValidTargets(
      buildTrackIndex(track as TrackData),
      'PIT_21',
      occupied,
      1,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('Z14_L1_00')).toBe(true);
  });

  it('disallows sideways lane change with no forward progress [no-sideways-change]', () => {
    const occupied = new Set<string>();
    const targets = computeValidTargets(
      buildTrackIndex(track as TrackData),
      'Z01_L1_00',
      occupied,
      1,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('Z01_L2_00')).toBe(false);
    expect(targets.has('Z02_L1_00')).toBe(true);
  });

  it('only allows pit entry at distance 1 [pit-entry]', () => {
    const occupied = new Set<string>();
    const targets = computeValidTargets(
      buildTrackIndex(track as TrackData),
      'Z19_L1_00',
      occupied,
      9,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('PIT_00')).toBe(false);
    expect(targets.has('PIT_01')).toBe(false);
  });

  it('blocks farther targets in target lane when intermediate cells are occupied', () => {
    const track: TrackData = {
      trackId: 'block-test',
      zones: 3,
      lanes: 4,
      cells: [
        {
          id: 'A0',
          zoneIndex: 1,
          laneIndex: 1,
          forwardIndex: 0,
          pos: { x: 0, y: 0 },
          next: ['B0', 'B1']
        },
        {
          id: 'A1',
          zoneIndex: 1,
          laneIndex: 2,
          forwardIndex: 0,
          pos: { x: 0, y: 1 },
          next: ['B0', 'B1', 'B2']
        },
        {
          id: 'A2',
          zoneIndex: 1,
          laneIndex: 3,
          forwardIndex: 0,
          pos: { x: 0, y: 2 },
          next: ['B1', 'B2']
        },
        {
          id: 'B0',
          zoneIndex: 2,
          laneIndex: 1,
          forwardIndex: 1,
          pos: { x: 1, y: 0 },
          next: ['C0', 'C1']
        },
        {
          id: 'B1',
          zoneIndex: 2,
          laneIndex: 2,
          forwardIndex: 1,
          pos: { x: 1, y: 1 },
          next: ['C0', 'C1', 'C2']
        },
        {
          id: 'B2',
          zoneIndex: 2,
          laneIndex: 3,
          forwardIndex: 1,
          pos: { x: 1, y: 2 },
          next: ['C1', 'C2']
        },
        {
          id: 'C0',
          zoneIndex: 3,
          laneIndex: 1,
          forwardIndex: 2,
          pos: { x: 2, y: 0 },
          next: ['A0', 'A1']
        },
        {
          id: 'C1',
          zoneIndex: 3,
          laneIndex: 2,
          forwardIndex: 2,
          pos: { x: 2, y: 1 },
          next: ['A0', 'A1', 'A2']
        },
        {
          id: 'C2',
          zoneIndex: 3,
          laneIndex: 3,
          forwardIndex: 2,
          pos: { x: 2, y: 2 },
          next: ['A1', 'A2']
        }
      ]
    };
    const occupied = new Set(['B1']);
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A1',
      occupied,
      3,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('C1')).toBe(false);
    expect(targets.has('C2')).toBe(true);
  });

  it('lets a lane change pass the only car in the destination lane', () => {
    const track: TrackData = {
      trackId: 'target-lane-block-test',
      zones: 3,
      lanes: 4,
      cells: [
        {
          id: 'A0',
          zoneIndex: 1,
          laneIndex: 1,
          forwardIndex: 0,
          pos: { x: 0, y: 0 },
          next: ['B0', 'B1']
        },
        {
          id: 'A1',
          zoneIndex: 1,
          laneIndex: 2,
          forwardIndex: 0,
          pos: { x: 0, y: 1 },
          next: ['B0', 'B1', 'B2']
        },
        {
          id: 'A2',
          zoneIndex: 1,
          laneIndex: 3,
          forwardIndex: 0,
          pos: { x: 0, y: 2 },
          next: ['B1', 'B2']
        },
        {
          id: 'B0',
          zoneIndex: 2,
          laneIndex: 1,
          forwardIndex: 1,
          pos: { x: 1, y: 0 },
          next: ['C0', 'C1']
        },
        {
          id: 'B1',
          zoneIndex: 2,
          laneIndex: 2,
          forwardIndex: 1,
          pos: { x: 1, y: 1 },
          next: ['C0', 'C1', 'C2']
        },
        {
          id: 'B2',
          zoneIndex: 2,
          laneIndex: 3,
          forwardIndex: 1,
          pos: { x: 1, y: 2 },
          next: ['C1', 'C2']
        },
        {
          id: 'C0',
          zoneIndex: 3,
          laneIndex: 1,
          forwardIndex: 2,
          pos: { x: 2, y: 0 },
          next: ['A0', 'A1']
        },
        {
          id: 'C1',
          zoneIndex: 3,
          laneIndex: 2,
          forwardIndex: 2,
          pos: { x: 2, y: 1 },
          next: ['A0', 'A1', 'A2']
        },
        {
          id: 'C2',
          zoneIndex: 3,
          laneIndex: 3,
          forwardIndex: 2,
          pos: { x: 2, y: 2 },
          next: ['A1', 'A2']
        }
      ]
    };
    const occupied = new Set(['B1']);
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A0',
      occupied,
      3,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('C0')).toBe(true);
    expect(targets.has('C1')).toBe(true); // B1 is passed; there is no second car to stop at
  });

  it('does not traverse through occupied cells to reach farther targets [route-search]', () => {
    const track: TrackData = {
      trackId: 'gap-merge-test',
      zones: 5,
      lanes: 4,
      cells: [
        {
          id: 'A0',
          zoneIndex: 1,
          laneIndex: 1,
          forwardIndex: 0,
          pos: { x: 0, y: 0 },
          next: ['B0', 'B1']
        },
        {
          id: 'B0',
          zoneIndex: 2,
          laneIndex: 1,
          forwardIndex: 1,
          pos: { x: 1, y: 0 },
          next: ['C0', 'C1']
        },
        {
          id: 'C0',
          zoneIndex: 3,
          laneIndex: 1,
          forwardIndex: 2,
          pos: { x: 2, y: 0 },
          next: ['D0', 'D1']
        },
        {
          id: 'D0',
          zoneIndex: 4,
          laneIndex: 1,
          forwardIndex: 3,
          pos: { x: 3, y: 0 },
          next: ['E0', 'E1']
        },
        {
          id: 'E0',
          zoneIndex: 5,
          laneIndex: 1,
          forwardIndex: 4,
          pos: { x: 4, y: 0 },
          next: ['A0', 'A1']
        },
        {
          id: 'A1',
          zoneIndex: 1,
          laneIndex: 2,
          forwardIndex: 0,
          pos: { x: 0, y: 1 },
          next: ['B1']
        },
        {
          id: 'B1',
          zoneIndex: 2,
          laneIndex: 2,
          forwardIndex: 1,
          pos: { x: 1, y: 1 },
          next: ['C1']
        },
        {
          id: 'C1',
          zoneIndex: 3,
          laneIndex: 2,
          forwardIndex: 2,
          pos: { x: 2, y: 1 },
          next: ['D1']
        },
        {
          id: 'D1',
          zoneIndex: 4,
          laneIndex: 2,
          forwardIndex: 3,
          pos: { x: 3, y: 1 },
          next: ['E1']
        },
        {
          id: 'E1',
          zoneIndex: 5,
          laneIndex: 2,
          forwardIndex: 4,
          pos: { x: 4, y: 1 },
          next: ['A1']
        },
        {
          id: 'A2',
          zoneIndex: 1,
          laneIndex: 3,
          forwardIndex: 0,
          pos: { x: 0, y: 2 },
          next: ['B2']
        },
        {
          id: 'B2',
          zoneIndex: 2,
          laneIndex: 3,
          forwardIndex: 1,
          pos: { x: 1, y: 2 },
          next: ['C2']
        },
        {
          id: 'C2',
          zoneIndex: 3,
          laneIndex: 3,
          forwardIndex: 2,
          pos: { x: 2, y: 2 },
          next: ['D2']
        },
        {
          id: 'D2',
          zoneIndex: 4,
          laneIndex: 3,
          forwardIndex: 3,
          pos: { x: 3, y: 2 },
          next: ['E2']
        },
        { id: 'E2', zoneIndex: 5, laneIndex: 3, forwardIndex: 4, pos: { x: 4, y: 2 }, next: ['A2'] }
      ]
    };
    const occupied = new Set(['B0', 'B1', 'D1']);
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A0',
      occupied,
      4,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('C1')).toBe(false);
    expect(targets.has('E1')).toBe(false);
  });

  it('does not block progress for cars ahead in adjacent lanes', () => {
    const track: TrackData = {
      trackId: 'adjacent-block-test',
      zones: 3,
      lanes: 4,
      cells: [
        {
          id: 'A0',
          zoneIndex: 1,
          laneIndex: 1,
          forwardIndex: 0,
          pos: { x: 0, y: 0 },
          next: ['B0', 'B1']
        },
        {
          id: 'A1',
          zoneIndex: 1,
          laneIndex: 2,
          forwardIndex: 0,
          pos: { x: 0, y: 1 },
          next: ['B0', 'B1', 'B2']
        },
        {
          id: 'A2',
          zoneIndex: 1,
          laneIndex: 3,
          forwardIndex: 0,
          pos: { x: 0, y: 2 },
          next: ['B1', 'B2']
        },
        {
          id: 'B0',
          zoneIndex: 2,
          laneIndex: 1,
          forwardIndex: 1,
          pos: { x: 1, y: 0 },
          next: ['C0', 'C1']
        },
        {
          id: 'B1',
          zoneIndex: 2,
          laneIndex: 2,
          forwardIndex: 1,
          pos: { x: 1, y: 1 },
          next: ['C0', 'C1', 'C2']
        },
        {
          id: 'B2',
          zoneIndex: 2,
          laneIndex: 3,
          forwardIndex: 1,
          pos: { x: 1, y: 2 },
          next: ['C1', 'C2']
        },
        {
          id: 'C0',
          zoneIndex: 3,
          laneIndex: 1,
          forwardIndex: 2,
          pos: { x: 2, y: 0 },
          next: ['A0', 'A1']
        },
        {
          id: 'C1',
          zoneIndex: 3,
          laneIndex: 2,
          forwardIndex: 2,
          pos: { x: 2, y: 1 },
          next: ['A0', 'A1', 'A2']
        },
        {
          id: 'C2',
          zoneIndex: 3,
          laneIndex: 3,
          forwardIndex: 2,
          pos: { x: 2, y: 2 },
          next: ['A1', 'A2']
        }
      ]
    };
    const occupied = new Set(['B2']);
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A1',
      occupied,
      2,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('C1')).toBe(true);
  });

  it('reduces lane-change reach when move spend surcharge applies', () => {
    const track: TrackData = {
      trackId: 'lane-change-spend-test',
      zones: 3,
      lanes: 4,
      cells: [
        {
          id: 'A0',
          zoneIndex: 1,
          laneIndex: 1,
          forwardIndex: 0,
          pos: { x: 0, y: 0 },
          next: ['B0', 'B1']
        },
        {
          id: 'A1',
          zoneIndex: 1,
          laneIndex: 2,
          forwardIndex: 0,
          pos: { x: 0, y: 1 },
          next: ['B0', 'B1', 'B2']
        },
        {
          id: 'A2',
          zoneIndex: 1,
          laneIndex: 3,
          forwardIndex: 0,
          pos: { x: 0, y: 2 },
          next: ['B1', 'B2']
        },
        {
          id: 'B0',
          zoneIndex: 2,
          laneIndex: 1,
          forwardIndex: 1,
          pos: { x: 1, y: 0 },
          next: ['C0', 'C1']
        },
        {
          id: 'B1',
          zoneIndex: 2,
          laneIndex: 2,
          forwardIndex: 1,
          pos: { x: 1, y: 1 },
          next: ['C0', 'C1', 'C2']
        },
        {
          id: 'B2',
          zoneIndex: 2,
          laneIndex: 3,
          forwardIndex: 1,
          pos: { x: 1, y: 2 },
          next: ['C1', 'C2']
        },
        {
          id: 'C0',
          zoneIndex: 3,
          laneIndex: 1,
          forwardIndex: 2,
          pos: { x: 2, y: 0 },
          next: ['A0', 'A1']
        },
        {
          id: 'C1',
          zoneIndex: 3,
          laneIndex: 2,
          forwardIndex: 2,
          pos: { x: 2, y: 1 },
          next: ['A0', 'A1', 'A2']
        },
        {
          id: 'C2',
          zoneIndex: 3,
          laneIndex: 3,
          forwardIndex: 2,
          pos: { x: 2, y: 2 },
          next: ['A1', 'A2']
        }
      ]
    };
    const targets = computeValidTargets(
      buildTrackIndex(track),
      'A1',
      new Set(),
      2,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    expect(targets.has('C1')).toBe(true);
    expect(targets.has('C2')).toBe(false);
  });

  it('keeps move spend at 2 for Z01_L1_00 -> Z02_L2_00', () => {
    const targets = computeValidTargets(
      buildTrackIndex(track as TrackData),
      'Z01_L1_00',
      new Set(['Z01_L1_00', 'Z01_L3_00']),
      9,
      {},
      {
        tireRate: 0.5,
        fuelRate: 0.45,
        setup: {
          compound: 'soft',
          psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
          wing: 'medium' as const
        }
      }
    );
    const target = targets.get('Z02_L2_00');
    expect(target?.distance).toBe(2);
    expect(target?.moveSpend).toBe(2);
  });
});

describe('computeSqueezeTargets: straight through the car ahead [squeeze]', () => {
  const index = buildTrackIndex(track as unknown as TrackData);
  const costs = {
    tireRate: 0.5,
    fuelRate: 0.45,
    setup: {
      compound: 'soft' as const,
      psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
      wing: 'medium' as const
    }
  };
  const start = 'Z05_L2_00';
  const squeeze = (cars: string[], max = 9, drafted = false) =>
    computeSqueezeTargets(index, start, new Set([start, ...cars]), max, costs, drafted);
  // the same cell with nobody in the way: what the drive alone costs
  const free = (id: string, drafted = false) =>
    computeValidTargets(index, start, new Set([start]), 9, { drafted }, costs).get(id)!;

  it('offers the free cells beyond, at their normal points and 7% tire per car passed', () => {
    const t = squeeze(['Z06_L2_00', 'Z08_L2_00']);
    expect([...t.keys()].slice(0, 2)).toEqual(['Z07_L2_00', 'Z09_L2_00']);
    for (const [id, cars] of [
      ['Z07_L2_00', 1],
      ['Z09_L2_00', 2]
    ] as const) {
      const clear = free(id);
      expect(t.get(id)).toEqual({
        ...clear,
        tireCost: expect.closeTo(clear.tireCost + 7 * cars, 5),
        squeezePassed: cars
      });
    }
  });

  it('stays in the own lane: a car in the next lane is neither pushed nor counted', () => {
    const t = squeeze(['Z06_L1_00', 'Z06_L2_00', 'Z06_L3_00', 'Z07_L3_00']);
    expect(t.size).toBeGreaterThan(0);
    for (const [id, info] of t) {
      expect(index.cellMap.get(id)!.laneIndex).toBe(2);
      expect(info.squeezePassed).toBe(1);
    }
    expect(squeeze(['Z06_L1_00', 'Z06_L3_00']).size).toBe(0);
  });

  it('is limited by the points left, and never lands on a car', () => {
    expect(squeeze(['Z06_L2_00'], 1).size).toBe(0);
    expect([...squeeze(['Z06_L2_00'], 2).keys()]).toEqual(['Z07_L2_00']);
    expect([...squeeze(['Z06_L2_00', 'Z07_L2_00'], 3).keys()]).toEqual(['Z08_L2_00']);
  });

  it('the tow saves on the drive, not on the 7% [drafting]', () => {
    const towed = squeeze(['Z06_L2_00'], 9, true).get('Z10_L2_00')!;
    const drive = free('Z10_L2_00', true);
    expect(drive.tireCost).toBeLessThan(free('Z10_L2_00').tireCost);
    expect(towed).toMatchObject({ drafted: true, fuelCost: drive.fuelCost });
    expect(towed.tireCost).toBeCloseTo(drive.tireCost + 7, 5);
  });

  it('works across the start line and round the outside bend', () => {
    const from = (id: string, car: string) => [
      ...computeSqueezeTargets(index, id, new Set([id, car]), 3, costs).keys()
    ];
    expect(from('Z31_L3_00', 'Z32_L3_00')).toEqual(['Z01_L3_00', 'Z02_L3_00']);
    expect(from('Z12_L3_00', 'Z13_L3_00')).toEqual(['Z14_L3_00', 'Z15_L3_00']);
  });
});

describe('computeSqueezeTargets (pit exit blocked) [pit-exit-squeeze]', () => {
  const index = buildTrackIndex(track as unknown as TrackData);
  const costs = {
    tireRate: 0.5,
    fuelRate: 0.45,
    setup: {
      compound: 'soft' as const,
      psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
      wing: 'medium' as const
    }
  };
  const exitCell = 'PIT_21';
  const normal = (from: string, occ: Set<string>, max = 9) =>
    computeValidTargets(index, from, occ, max, {}, costs);
  const squeeze = (from: string, occ: Set<string>, max = 9) =>
    computeSqueezeTargets(index, from, occ, max, costs);

  it('with Z14_L1_00 taken it pushes out onto lane 1, at the points of a clear exit and 7% tire', () => {
    const occ = new Set([exitCell, 'Z14_L1_00']);
    expect(normal(exitCell, occ).size).toBe(0);
    const t = squeeze(exitCell, occ);
    expect([...t.keys()].sort()).toEqual(['Z15_L1_00', 'Z16_L1_00']);
    expect(t.get('Z15_L1_00')).toMatchObject({
      distance: 2,
      moveSpend: 3,
      squeezePassed: 1,
      isPitTrigger: false
    });
    expect(t.get('Z16_L1_00')).toMatchObject({ distance: 3, moveSpend: 6, squeezePassed: 1 });
    const clear = normal(exitCell, new Set([exitCell])).get('Z16_L1_00')!;
    expect(t.get('Z16_L1_00')!.tireCost).toBeCloseTo(clear.tireCost + 7, 5);
  });

  it('counts every car on the path and never lands on one', () => {
    const occ = new Set([exitCell, 'Z14_L1_00', 'Z15_L1_00']);
    const t = squeeze(exitCell, occ);
    expect([...t.keys()]).toEqual(['Z16_L1_00']);
    expect(t.get('Z16_L1_00')).toMatchObject({ distance: 3, moveSpend: 6, squeezePassed: 2 });
    expect(squeeze(exitCell, occ, 5).size).toBe(0);
  });

  it('never offers pit cells, other lanes or cells beyond 3 away', () => {
    const t = squeeze(exitCell, new Set([exitCell, 'Z14_L1_00', 'Z16_L1_00']));
    expect([...t.keys()]).toEqual(['Z15_L1_00']);
    for (const id of t.keys()) expect(index.cellMap.get(id)!.laneIndex).toBe(1);
  });

  it('offers nothing from other pit cells and nothing when the exit is free', () => {
    expect(squeeze('PIT_20', new Set(['PIT_20', exitCell])).size).toBe(0);
    expect(squeeze('BOX_06', new Set(['BOX_06', 'PIT_11'])).size).toBe(0);
    const free = new Set([exitCell]);
    expect([...normal(exitCell, free).keys()]).toEqual(['Z14_L1_00', 'Z15_L1_00', 'Z16_L1_00']);
    expect(squeeze(exitCell, free).size).toBe(0);
  });
});

describe('wing wear [wing]', () => {
  const wearAt = (wing: 'low' | 'medium' | 'high', tireRate: number, fuelRate: number) => {
    const costs = {
      tireRate,
      fuelRate,
      setup: { compound: 'hard' as const, psi: { fl: 32, fr: 32, rl: 32, rr: 32 }, wing }
    };
    // Z01_L1 -> 9 cells ahead on lane 1, straight.
    const targets = computeValidTargets(
      buildTrackIndex(track as unknown as TrackData),
      'Z01_L1_00',
      new Set(),
      9,
      {},
      costs
    );
    const lane1 = new Set(
      (track as unknown as TrackData).cells.filter((c) => c.laneIndex === 1).map((c) => c.id)
    );
    const far = [...targets].find(([id, t]) => t.distance === 9 && lane1.has(id))![1];
    return { tire: far.tireCost, fuel: far.fuelCost };
  };

  it('charges Low wing more tire than Medium, and High wing less', () => {
    // 9 cells at 10 per cell: the rounding of 0.35-a-cell wear cannot hide the factors.
    const low = wearAt('low', 10, 10);
    const medium = wearAt('medium', 10, 10);
    const high = wearAt('high', 10, 10);
    expect(low.tire).toBeGreaterThan(medium.tire);
    expect(high.tire).toBeLessThan(medium.tire);
    expect(low.fuel).toBeGreaterThan(medium.fuel);
    expect(high.fuel).toBeLessThan(medium.fuel);
  });
});

describe('drafting costs and the slingshot [drafting] [slingshot]', () => {
  const idx = buildTrackIndex(track as unknown as TrackData);
  const costs = {
    tireRate: 20,
    fuelRate: 20,
    setup: {
      compound: 'hard' as const,
      psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
      wing: 'medium' as const
    }
  };
  // `drafted`: the car ended its last move tucked in behind a car (the engine's draftTurns >= 1); `ready`: twice in a row;
  // `slowed`: worn or empty tires, or an empty tank, lower its cap.
  // Where the other cars stand now does not matter: the leader has moved on by the time the car's turn comes.
  const targets = (
    start: string,
    others: string[],
    tow: { drafted?: boolean; ready?: boolean; slowed?: boolean } = {},
    points = 9
  ) =>
    computeValidTargets(
      idx,
      start,
      new Set([start, ...others]),
      points,
      {
        drafted: tow.drafted ?? false,
        slingshotReady: tow.ready ?? false,
        slingshotCell: !tow.slowed
      },
      costs
    );
  const open = { drafted: true, ready: true };

  it('wears less on a move that starts in the tow: fuel x0.8, tire x0.9', () => {
    const plain = targets('Z05_L1_00', []).get('Z06_L1_00')!;
    const drafted = targets('Z05_L1_00', [], { drafted: true }).get('Z06_L1_00')!;
    // 20 a cell, a straight one, a 1-point move (tires x0.9, fuel x0.85), kept to 0.1
    expect(plain).toMatchObject({ tireCost: 18, fuelCost: 17 });
    expect(plain.drafted).toBeUndefined();
    expect(drafted).toMatchObject({ tireCost: 16.2, fuelCost: 13.6, drafted: true });
  });

  it('does not look at the cars now: a car right behind another is not discounted unless it ended its move there', () => {
    expect(targets('Z05_L1_00', ['Z07_L1_00']).get('Z06_L1_00')).toMatchObject({
      tireCost: 18,
      fuelCost: 17
    });
    expect(targets('Z05_L1_00', ['Z20_L3_00'], { drafted: true }).get('Z06_L1_00')).toMatchObject({
      tireCost: 16.2,
      fuelCost: 13.6,
      drafted: true
    });
  });

  it('prices wear by the move points spent: a 9 burns more per cell than an 8, a 7 less', () => {
    const perCell = (cell: string) => {
      const t = targets('Z05_L1_00', []).get(cell)!;
      return { size: t.moveSpend, fuel: t.fuelCost / t.distance, tire: t.tireCost / t.distance };
    };
    const seven = perCell('Z12_L1_00');
    const eight = perCell('Z13_L1_00');
    const nine = perCell('Z14_L1_00');
    expect([seven.size, eight.size, nine.size]).toEqual([7, 8, 9]);
    expect(seven.fuel).toBeLessThan(eight.fuel);
    expect(eight.fuel).toBeLessThan(nine.fuel);
    expect(seven.tire).toBeLessThan(eight.tire);
    expect(eight.tire).toBeLessThan(nine.tire);
  });

  it('never discounts in the pit lane', () => {
    const pit = targets('PIT_00', [], { drafted: true });
    expect(pit.size).toBeGreaterThan(0);
    for (const t of pit.values()) expect(t.drafted).toBeUndefined();
  });

  it('a slingshot into the next lane saves the lane change and one cell (#345)', () => {
    // 3 cells and a lane change: 3 cells + 1 surcharge
    const notReady = targets('Z05_L1_00', [], { drafted: true }).get('Z08_L2_00')!;
    const ready = targets('Z05_L1_00', [], open).get('Z08_L2_00')!;
    expect(notReady).toMatchObject({ moveSpend: 4 });
    expect(notReady.slingshot).toBeUndefined();
    expect(ready).toMatchObject({
      moveSpend: 2,
      distance: 3,
      slingshot: true,
      slingshotCell: true
    });
  });

  it('a slingshot that starts with a step to the side costs the same: a point less than straight on (#345)', () => {
    // Z20_L3 is on a straight, where the way into lane 2 starts with a step to the side: 4 cells ahead (Z24_L3 is
    // level with Z23_L2) is 5 cells
    const straight = targets('Z20_L3_00', [], open).get('Z24_L3_00')!;
    const plain = targets('Z20_L3_00', [], { drafted: true }).get('Z23_L2_00')!;
    const sling = targets('Z20_L3_00', [], open).get('Z23_L2_00')!;
    expect(straight.moveSpend).toBe(4);
    expect(plain).toMatchObject({ moveSpend: 5, distance: 5 });
    expect(sling).toMatchObject({ moveSpend: 3, distance: 5, slingshot: true });
  });

  it('a slingshot goes one cell further than straight on, and wears the cells it drives (#345)', () => {
    const reach = targets('Z02_L2_00', [], open, 5);
    expect(reach.get('Z07_L2_00')).toMatchObject({ distance: 5, moveSpend: 5 });
    expect(reach.has('Z08_L2_00')).toBe(false);
    // 20 fuel a cell, 6 cells at the rate of a 5-point move (x0.85) in the tow (x0.8)
    expect(reach.get('Z08_L3_00')).toMatchObject({
      distance: 6,
      moveSpend: 5,
      slingshotOnly: true,
      fuelCost: 81.6
    });
    expect(reach.has('Z09_L3_00')).toBe(false);
  });

  it('a car slowed by its tires or tank gets no cell: the slingshot only waives a surcharge (#345)', () => {
    const slowed = { ...open, slowed: true };
    const waived = targets('Z05_L1_00', [], slowed, 3).get('Z08_L2_00')!;
    expect(waived).toMatchObject({ moveSpend: 3, slingshot: true, slingshotOnly: true });
    expect(waived.slingshotCell).toBeUndefined();
    // a step to the side has no surcharge: full price, and the slingshot is not used
    const side = targets('Z20_L3_00', [], slowed).get('Z23_L2_00')!;
    expect(side.moveSpend).toBe(5);
    expect(side.slingshot).toBeUndefined();
  });

  it('flags a slingshot that the full price puts out of reach', () => {
    // Z08_L2_00 costs 2 with the slingshot, 4 without
    expect(targets('Z05_L1_00', [], open, 3).get('Z08_L2_00')).toMatchObject({
      moveSpend: 2,
      slingshot: true,
      slingshotOnly: true
    });
    expect(targets('Z05_L1_00', [], open).get('Z08_L2_00')!.slingshotOnly).toBeUndefined();
    expect(targets('Z05_L1_00', [], { drafted: true }, 3).has('Z08_L2_00')).toBe(false);
  });

  it('there is no slingshot without the tow, however ready the counter is', () => {
    const ready = targets('Z05_L1_00', [], { ready: true });
    expect(ready).toEqual(targets('Z05_L1_00', []));
    expect(ready.get('Z08_L2_00')).toMatchObject({ moveSpend: 4 });
  });

  it('the slingshot gives no cell in the own lane: straight on is untouched, out and back only 1 point cheaper', () => {
    const t = targets('Z05_L1_00', [], open).get('Z06_L1_00')!;
    expect(t.moveSpend).toBe(1);
    expect(t.slingshot).toBeUndefined();
    const round = (tow: Parameters<typeof targets>[2]) =>
      targets('Z05_L1_00', ['Z06_L1_00'], tow).get('Z09_L1_00')!;
    expect(round({ drafted: true })).toMatchObject({ laneChanges: 2 });
    expect(round(open)).toMatchObject({
      laneChanges: 2,
      slingshot: true,
      moveSpend: round({ drafted: true }).moveSpend! - 1
    });
    expect(round(open).slingshotCell).toBeUndefined();
  });
});

describe('no same-zone lane change (#108) [no-sideways-change]', () => {
  const index = buildTrackIndex(track as unknown as TrackData);
  const costs = {
    tireRate: 0.5,
    fuelRate: 0.45,
    setup: {
      compound: 'soft' as const,
      psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
      wing: 'medium' as const
    }
  };
  // In the bend the inner lane's forwardIndex is one higher in the same zone (Z12_L2 10, Z12_L1 11): by index a
  // diagonal, on the board a pure sideways move.
  const startCell = 'Z12_L2_00';

  it('the track still has the edge and the higher forwardIndex that used to make it a target', () => {
    expect(index.cellMap.get(startCell)!.next).toContain('Z12_L1_00');
    expect(index.cellMap.get('Z12_L1_00')!.forwardIndex).toBeGreaterThan(
      index.cellMap.get(startCell)!.forwardIndex
    );
  });

  it("never offers a cell in the start's zone on another lane", () => {
    const t = computeValidTargets(index, startCell, new Set([startCell]), 9, {}, costs);
    expect(t.has('Z12_L1_00')).toBe(false);
    expect(t.has('Z12_L3_00')).toBe(false);
    expect(t.has('Z13_L2_00')).toBe(true);
    for (const id of t.keys()) {
      const c = index.cellMap.get(id)!;
      expect(c.laneIndex === 2 || c.zoneIndex !== 12).toBe(true);
    }
  });

  it('a squeeze does not offer it either', () => {
    const wall = new Set([startCell, 'Z13_L1_00', 'Z13_L2_00', 'Z13_L3_00']);
    expect(computeValidTargets(index, startCell, wall, 9, {}, costs).size).toBe(0);
    const t = computeSqueezeTargets(index, startCell, wall, 9, costs);
    expect(t.size).toBeGreaterThan(0);
    for (const id of t.keys()) expect(index.cellMap.get(id)!.zoneIndex).not.toBe(12);
  });
});

describe('[corners] a move that runs through a whole corner (#267)', () => {
  const index = buildTrackIndex(parseTrack(track));
  const setup: CarSetup = {
    compound: 'medium',
    psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
    wing: 'medium'
  };
  const costs = { tireRate: 0.5, fuelRate: 0.5, setup, corners: true };
  const targetsFrom = (id: string, wing = setup.wing) =>
    computeValidTargets(index, id, new Set(), 9, {}, { ...costs, setup: { ...setup, wing } });

  it('finds the two corners of the small oval, and none on the big one', () => {
    expect(index.corners).toEqual([
      { from: 7, to: 11 },
      { from: 21, to: 25 }
    ]);
    expect(buildTrackIndex(parseTrack(bigTrack)).corners).toEqual([]);
  });

  it('charges the overshoot, 6 cells of wear each, and nothing to a move that ends in the corner', () => {
    const near = targetsFrom('Z05_L1_00');
    expect(near.get('Z12_L1_00')?.cornerTire).toBeUndefined();
    expect(near.get('Z13_L1_00')).toMatchObject({ cornerTire: 3, tireCost: 13.2 });
    const far = targetsFrom('Z07_L1_00');
    expect(far.get('Z12_L1_00')?.cornerTire).toBeUndefined();
    expect(far.get('Z15_L1_00')?.cornerTire).toBe(9);
  });

  it('is scaled by the wing', () => {
    expect(targetsFrom('Z07_L1_00', 'high').get('Z15_L1_00')?.cornerTire).toBe(7.2);
  });

  it('charges nothing to a move that starts in the corner', () => {
    for (const target of targetsFrom('Z08_L1_00').values()) {
      expect(target.cornerTire).toBeUndefined();
    }
  });

  it('measures lane 3 by lap position', () => {
    for (const [id, info] of targetsFrom('Z05_L3_00')) {
      const cell = index.cellMap.get(id)!;
      const past = rankPosition(index, cell) - 11;
      expect(info.cornerTire ?? 0).toBe(past >= 0.5 ? roundWear(past * 3) : 0);
    }
  });

  it('charges nothing with the option off', () => {
    const off = computeValidTargets(
      index,
      'Z05_L1_00',
      new Set(),
      9,
      {},
      { ...costs, corners: false }
    );
    expect(off.get('Z13_L1_00')?.cornerTire).toBeUndefined();
    expect(off.get('Z13_L1_00')?.tireCost).toBe(10.2);
  });

  it('charges a squeeze too', () => {
    const squeeze = computeSqueezeTargets(index, 'Z07_L1_00', new Set(['Z08_L1_00']), 9, costs);
    expect(squeeze.get('Z14_L1_00')?.cornerTire).toBe(6);
  });

  // the outer lanes' cells at the ends of both bends stand a tenth outside them: drawn in the band, so in the corner
  it.each([
    ['Z08_L2_00', 'Z13_L2_00', 'Z14_L1_00'],
    ['Z08_L3_00', 'Z14_L3_00', 'Z14_L1_00'],
    ['Z23_L2_00', 'Z28_L2_00', 'Z28_L1_00'],
    ['Z24_L3_00', 'Z30_L3_00', 'Z28_L1_00']
  ])('counts %s and %s as in the corner, to start from and to land on', (entry, exit, beyond) => {
    const cell = (id: string) => index.cellMap.get(id)!;
    const back = `Z${String(Number(exit.slice(1, 3)) - 7).padStart(2, '0')}${exit.slice(3)}`;
    expect(cornerOvershoot(index, cell(back), cell(exit))).toBe(0);
    expect(lapAhead(index, cell(entry), cell(beyond))).toBeGreaterThan(0);
    expect(cornerOvershoot(index, cell(entry), cell(beyond))).toBe(0);
  });

  it('lets a move land on every cell drawn in the band, and start there, for free', () => {
    const main = index.track.cells.filter((c) => c.laneIndex !== 0);
    // the band: half a cell before the first cell of a corner to half a cell after its last
    const drawn = main.filter((c) =>
      index.corners.some(({ from, to }) => {
        const pos = rankPosition(index, c);
        return pos > from - 0.5 && pos < to + 0.5;
      })
    );
    expect(drawn.length).toBeGreaterThanOrEqual(30);
    const near = (a: (typeof main)[number], b: (typeof main)[number]) => {
      const ahead = lapAhead(index, a, b);
      return ahead > 0 && ahead <= 9;
    };
    for (const inBand of drawn) {
      for (const other of main) {
        if (near(other, inBand)) expect(cornerOvershoot(index, other, inBand)).toBe(0);
        if (near(inBand, other)) expect(cornerOvershoot(index, inBand, other)).toBe(0);
      }
    }
  });

  it('charges nothing into or out of the pit lane', () => {
    const cell = (id: string) => index.cellMap.get(id)!;
    const pit = index.track.cells.find((c) => c.laneIndex === 0)!;
    expect(cornerOvershoot(index, pit, cell('Z13_L1_00'))).toBe(0);
    expect(cornerOvershoot(index, cell('Z05_L1_00'), pit)).toBe(0);
  });
});
