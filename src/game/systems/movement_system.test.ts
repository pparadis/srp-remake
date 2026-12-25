import { describe, expect, it } from 'vitest';
import { computeSqueezeTargets, computeValidTargets } from './movement_system';
import { buildTrackIndex } from './track_index';
import type { TrackData } from '../types/track';
import track from '../../../public/tracks/oval16_3lanes.json';
import oval32Json from '../../../public/tracks/oval32_3lanes.json';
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

  it('limits pit lane movement to 1 step [pit-lane]', () => {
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
    expect(targets.has('P2')).toBe(true);
    expect(targets.size).toBe(1);
  });

  it('prevents lane changes beyond adjacent lanes', () => {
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
      'Z06_L0_00',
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
    expect(targets.has('Z07_L1_00')).toBe(true);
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

  it('allows selecting any PIT_BOX when adjacent to pit boxes [pit-lane]', () => {
    const occupied = new Set<string>();
    const targets = computeValidTargets(
      buildTrackIndex(track as TrackData),
      'Z01_L0_00',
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
    expect(targets.has('Z02_L0_00')).toBe(true);
    expect(targets.has('Z03_L0_00')).toBe(true);
  });

  it('only allows pit entry at distance 1 [pit-entry]', () => {
    const occupied = new Set<string>();
    const targets = computeValidTargets(
      buildTrackIndex(track as TrackData),
      'Z26_L1_00',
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
    expect(targets.has('Z28_L0_00')).toBe(false);
    expect(targets.has('Z01_L0_00')).toBe(false);
  });

  it('disallows pit box targets after service [no-second-stop]', () => {
    const occupied = new Set<string>();
    occupied.add('Z02_L0_00');
    const targets = computeValidTargets(
      buildTrackIndex(track as TrackData),
      'Z02_L0_00',
      occupied,
      1,
      { allowPitExitSkip: true, disallowPitBoxTargets: true },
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
    expect(targets.has('Z03_L0_00')).toBe(false);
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

  it('applies lane cost factors for tire and fuel [lane-factors]', () => {
    const track: TrackData = {
      trackId: 'cost-test',
      zones: 2,
      lanes: 4,
      cells: [
        {
          id: 'A0',
          zoneIndex: 1,
          laneIndex: 1,
          forwardIndex: 0,
          pos: { x: 0, y: 0 },
          next: ['B0']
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
          id: 'A2',
          zoneIndex: 1,
          laneIndex: 3,
          forwardIndex: 0,
          pos: { x: 0, y: 2 },
          next: ['B2']
        },
        {
          id: 'B0',
          zoneIndex: 2,
          laneIndex: 1,
          forwardIndex: 1,
          pos: { x: 1, y: 0 },
          next: ['A0']
        },
        {
          id: 'B1',
          zoneIndex: 2,
          laneIndex: 2,
          forwardIndex: 1,
          pos: { x: 1, y: 1 },
          next: ['A1']
        },
        { id: 'B2', zoneIndex: 2, laneIndex: 3, forwardIndex: 1, pos: { x: 1, y: 2 }, next: ['A2'] }
      ]
    };
    const costs = {
      tireRate: 100,
      fuelRate: 100,
      setup: {
        compound: 'soft' as const,
        psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
        wing: 'medium' as const
      }
    };
    const targets0 = computeValidTargets(buildTrackIndex(track), 'A0', new Set(), 1, {}, costs);
    const targets1 = computeValidTargets(buildTrackIndex(track), 'A1', new Set(), 1, {}, costs);
    const targets2 = computeValidTargets(buildTrackIndex(track), 'A2', new Set(), 1, {}, costs);
    const inner = targets0.get('B0');
    const middle = targets1.get('B1');
    const outer = targets2.get('B2');
    expect(Boolean(inner && middle && outer)).toBe(true);
    if (!inner || !middle || !outer) return;
    expect(inner.tireCost).toBeGreaterThan(middle.tireCost);
    expect(middle.tireCost).toBeGreaterThan(outer.tireCost);
    expect(inner.fuelCost).toBeLessThan(middle.fuelCost);
    expect(middle.fuelCost).toBeLessThan(outer.fuelCost);
  });
});

describe('computeSqueezeTargets (boxed in) [squeeze]', () => {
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
  const startCell = 'Z05_L2_00';
  // Blocker ahead in the own lane plus both neighbouring-lane cells ahead.
  const boxed = new Set([startCell, 'Z06_L2_00', 'Z06_L1_00', 'Z06_L3_00']);
  const normal = (occ: Set<string>, max = 9) =>
    computeValidTargets(index, startCell, occ, max, {}, costs);
  const squeeze = (occ: Set<string>, max = 9) =>
    computeSqueezeTargets(index, startCell, occ, max, costs);

  it('has no normal targets but offers squeezes with the surcharge', () => {
    expect(normal(boxed).size).toBe(0);
    const t = squeeze(boxed);
    expect(t.size).toBeGreaterThan(0);
    // Same lane, 2 ahead: passes 1 car (2 + 2). Lane 1, 2 ahead: passes the own-lane and lane-1 blockers.
    expect(t.get('Z07_L2_00')).toMatchObject({ distance: 2, moveSpend: 4, squeezePassed: 1 });
    expect(t.get('Z07_L1_00')).toMatchObject({ distance: 3, moveSpend: 3 + 4, squeezePassed: 2 });
    // Beyond the blockers nobody is passed twice by the same lane (counted once).
    expect(t.get('Z08_L2_00')).toMatchObject({ moveSpend: 3 + 2, squeezePassed: 1 });
  });

  it('counts the cars passed in another lane by lap position, not forwardIndex (#113)', () => {
    // Z07_L3 has forwardIndex 5, like the start Z06_L2: by forwardIndex it was level, so never passed
    const occ = new Set(['Z06_L2_00', 'Z07_L1_00', 'Z07_L2_00', 'Z07_L3_00']);
    const t = computeSqueezeTargets(index, 'Z06_L2_00', occ, 9, costs);
    expect(t.get('Z08_L3_00')).toMatchObject({ squeezePassed: 2 });
    expect(t.get('Z09_L3_00')).toMatchObject({ squeezePassed: 2 });
    expect(t.get('Z08_L2_00')).toMatchObject({ squeezePassed: 1 });
  });

  it('is limited by the remaining budget', () => {
    expect(squeeze(boxed, 4).has('Z07_L2_00')).toBe(true);
    expect(squeeze(boxed, 4).has('Z07_L1_00')).toBe(false);
    expect(squeeze(boxed, 4).has('Z08_L2_00')).toBe(false);
    expect(squeeze(boxed, 3).size).toBe(0);
  });

  it('is not needed when a normal target exists (only partly blocked)', () => {
    const partly = new Set([startCell, 'Z06_L2_00', 'Z06_L1_00']);
    expect(normal(partly).size).toBeGreaterThan(0);
  });

  it('never lands on a car, in the pit lane, backwards or sideways, and always passes a car', () => {
    const t = squeeze(boxed);
    const start = index.cellMap.get(startCell)!;
    for (const [id, info] of t) {
      const cell = index.cellMap.get(id)!;
      expect(boxed.has(id)).toBe(false);
      expect(cell.laneIndex).not.toBe(0);
      expect(Math.abs(cell.laneIndex - start.laneIndex)).toBeLessThanOrEqual(1);
      expect(
        (cell.forwardIndex - start.forwardIndex + index.spineLen) % index.spineLen
      ).toBeGreaterThan(0);
      expect(info.squeezePassed).toBeGreaterThanOrEqual(1);
      expect(info.moveSpend).toBeLessThanOrEqual(9);
    }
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
  const exitCell = 'Z06_L0_00';
  const normal = (from: string, occ: Set<string>, max = 9) =>
    computeValidTargets(index, from, occ, max, {}, costs);
  const squeeze = (from: string, occ: Set<string>, max = 9) =>
    computeSqueezeTargets(index, from, occ, max, costs);

  it('is boxed in with Z07_L1_00 taken and squeezes onto lane 1 with the surcharge', () => {
    const occ = new Set([exitCell, 'Z07_L1_00']);
    expect(normal(exitCell, occ).size).toBe(0);
    const t = squeeze(exitCell, occ);
    expect([...t.keys()].sort()).toEqual(['Z08_L1_00', 'Z09_L1_00']);
    expect(t.get('Z08_L1_00')).toMatchObject({
      distance: 2,
      moveSpend: 4,
      squeezePassed: 1,
      isPitTrigger: false
    });
    expect(t.get('Z09_L1_00')).toMatchObject({ distance: 3, moveSpend: 5, squeezePassed: 1 });
  });

  it('counts every car on the path and never lands on one', () => {
    const occ = new Set([exitCell, 'Z07_L1_00', 'Z08_L1_00']);
    const t = squeeze(exitCell, occ);
    expect([...t.keys()]).toEqual(['Z09_L1_00']);
    expect(t.get('Z09_L1_00')).toMatchObject({ distance: 3, moveSpend: 7, squeezePassed: 2 });
    expect(squeeze(exitCell, occ, 6).size).toBe(0);
  });

  it('never offers pit cells, other lanes or cells beyond 3 away', () => {
    const t = squeeze(exitCell, new Set([exitCell, 'Z07_L1_00', 'Z09_L1_00']));
    expect([...t.keys()]).toEqual(['Z08_L1_00']);
    for (const id of t.keys()) expect(index.cellMap.get(id)!.laneIndex).toBe(1);
  });

  it('offers nothing from other pit cells and nothing when the exit is free', () => {
    expect(squeeze('Z05_L0_00', new Set(['Z05_L0_00', exitCell])).size).toBe(0);
    expect(squeeze('Z02_L0_00', new Set(['Z02_L0_00', 'Z03_L0_00'])).size).toBe(0);
    const free = new Set([exitCell]);
    expect([...normal(exitCell, free).keys()]).toEqual(['Z07_L1_00']);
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
  // `drafted`: the car ended its last move tucked in behind a car (the engine's draftTurns >= 1); `ready`: twice in a row.
  // Where the other cars stand now does not matter: the leader has moved on by the time the car's turn comes.
  const targets = (
    start: string,
    others: string[],
    tow: { drafted?: boolean; ready?: boolean } = {}
  ) =>
    computeValidTargets(
      idx,
      start,
      new Set([start, ...others]),
      9,
      { drafted: tow.drafted ?? false, slingshotReady: tow.ready ?? false },
      costs
    );

  it('wears less on a move that starts in the tow: fuel x0.8, tire x0.9', () => {
    const plain = targets('Z05_L1_00', []).get('Z06_L1_00')!;
    const drafted = targets('Z05_L1_00', [], { drafted: true }).get('Z06_L1_00')!;
    // 20 a cell, lane 1 (tires x1.05, fuel x0.98), a 1-point move (tires x0.9, fuel x0.85), kept to 0.1
    expect(plain).toMatchObject({ tireCost: 18.9, fuelCost: 16.7 });
    expect(plain.drafted).toBeUndefined();
    expect(drafted).toMatchObject({ tireCost: 17, fuelCost: 13.3, drafted: true });
  });

  it('does not look at the cars now: a car right behind another is not discounted unless it ended its move there', () => {
    expect(targets('Z05_L1_00', ['Z07_L1_00']).get('Z06_L1_00')).toMatchObject({
      tireCost: 18.9,
      fuelCost: 16.7
    });
    expect(targets('Z05_L1_00', ['Z20_L3_00'], { drafted: true }).get('Z06_L1_00')).toMatchObject({
      tireCost: 17,
      fuelCost: 13.3,
      drafted: true
    });
  });

  it('prices wear by the move points spent: a 9 burns more per cell than an 8, a 7 less (v3)', () => {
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
    const pit = targets('Z28_L0_00', [], { drafted: true });
    expect(pit.size).toBeGreaterThan(0);
    for (const t of pit.values()) expect(t.drafted).toBeUndefined();
  });

  it('the slingshot waives the lane-change surcharge of a car tucked in twice in a row', () => {
    // 3 cells and a lane change: 3 cells + 1 surcharge
    const notReady = targets('Z05_L1_00', [], { drafted: true }).get('Z08_L2_00')!;
    const ready = targets('Z05_L1_00', [], { drafted: true, ready: true }).get('Z08_L2_00')!;
    expect(notReady).toMatchObject({ moveSpend: 4 });
    expect(notReady.slingshot).toBeUndefined();
    expect(ready).toMatchObject({ moveSpend: 3, distance: 3, slingshot: true });
  });

  it('flags a slingshot that only the waiver puts in reach', () => {
    // Z08_L2_00 costs 3 with the slingshot, 4 without: in reach only thanks to the tow when 3 moves are left
    const tight = computeValidTargets(
      idx,
      'Z05_L1_00',
      new Set(['Z05_L1_00']),
      3,
      { drafted: true, slingshotReady: true },
      costs
    );
    expect(tight.get('Z08_L2_00')).toMatchObject({
      moveSpend: 3,
      slingshot: true,
      slingshotOnly: true
    });
    expect(
      targets('Z05_L1_00', [], { drafted: true, ready: true }).get('Z08_L2_00')!.slingshotOnly
    ).toBeUndefined();
    const notReady = computeValidTargets(
      idx,
      'Z05_L1_00',
      new Set(['Z05_L1_00']),
      3,
      { drafted: true },
      costs
    );
    expect(notReady.has('Z08_L2_00')).toBe(false);
  });

  it('there is no slingshot without the tow, however ready the counter is', () => {
    const t = targets('Z05_L1_00', [], { ready: true }).get('Z08_L2_00')!;
    expect(t.moveSpend).toBe(4);
    expect(t.slingshot).toBeUndefined();
  });

  it('the slingshot does not touch a same-lane move', () => {
    const t = targets('Z05_L1_00', [], { drafted: true, ready: true }).get('Z06_L1_00')!;
    expect(t.moveSpend).toBe(1);
    expect(t.slingshot).toBeUndefined();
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

describe('pit lane passing (#249) [pit-lane-passing]', () => {
  const pitCosts = {
    tireRate: 0.5,
    fuelRate: 0.45,
    setup: {
      compound: 'soft' as const,
      psi: { fl: 23, fr: 23, rl: 21, rr: 21 },
      wing: 'medium' as const
    }
  };
  const oval32 = parseTrack(oval32Json);
  const index = buildTrackIndex(oval32);
  // The jam of #249: car 4 in box Z02, car 8 on the line Z01, car 2 on the entry Z56.
  const jam = new Set(['Z56_L0_00', 'Z01_L0_00', 'Z02_L0_00']);
  const from = (cell: string, passing: boolean, max = 4) =>
    computeValidTargets(index, cell, jam, max, { pitLanePassing: passing }, pitCosts);

  it('is stuck without passing', () => {
    expect(from('Z01_L0_00', false).size).toBe(0);
  });

  it('jumps past an occupied box to a free one', () => {
    expect([...from('Z01_L0_00', true).keys()]).toEqual(['Z03_L0_00']);
  });

  it('takes the first free cell past the cars in front: the walk wears, the pit lane costs 1', () => {
    const targets = from('Z56_L0_00', true);
    expect([...targets.keys()]).toEqual(['Z03_L0_00']);
    expect(targets.get('Z03_L0_00')).toMatchObject({ distance: 3, moveSpend: 1 });
  });
});
