// Records what the rules answer in src/game/rules/golden.json (#118), so a change that moves them by accident fails a test.
// A sample is a whole RaceState (positions sampled from seeded bot races, plus hand-picked ones on the cells that broke
// before), the targets the active car is offered (with prices), and the move it then played with the car's state after
// it. A race is a whole one, setups, stops and finish included. The actions are recorded, not re-decided, so a later bot
// change does not touch the file.
//
//   npx tsx tools/rules_golden.ts
//
// While RULES_ID is the same it keeps the recorded entries, adds the new ones and refuses when the rules answer a recorded
// one differently: a race played before the change would replay wrongly. After changing a rule on purpose, set RULES_ID to
// today's date and run it: everything is recorded afresh.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import oval16 from '../public/tracks/oval16_3lanes.json';
import oval32 from '../public/tracks/oval32_3lanes.json';
import {
  applyAction,
  computeTargets,
  createRace,
  createRaceContext,
  decideBotAction,
  getActiveCar,
  type RaceAction,
  type RaceContext,
  type RaceState
} from '../src/game/race/race_engine';
import { logAction, startRaceLog } from '../src/game/race/race_log';
import { editCar, placeCar, setActiveCar, type CarEdit } from '../src/game/race/sandbox';
import {
  carAfter,
  changedEntries,
  plain,
  replayGoldenRace,
  replaySample,
  targetsOf,
  type Golden,
  type GoldenRace,
  type GoldenSample
} from '../src/game/rules/golden';
import { RULES_ID } from '../src/game/rules/rules_id';
import type { TrackData } from '../src/game/types/track';

const LEVELS = ['hard', 'normal', 'easy'] as const;

function sample(
  ctx: RaceContext,
  name: string,
  state: RaceState,
  action: RaceAction
): GoldenSample {
  const before = plain(state);
  const targets = targetsOf(ctx, state);
  const carId = getActiveCar(state).carId;
  const played = plain(state);
  const r = applyAction(ctx, played, action);
  if (!r.ok) throw new Error(`${name}: ${action.type} refused (${r.reason})`);
  return { name, state: before, targets, action, after: carAfter(played, carId) };
}

function raceSamples(ctx: RaceContext): GoldenSample[] {
  const out: GoldenSample[] = [];
  for (const cars of [6, 12, 16]) {
    for (const seed of [1, 2, 3, 4]) {
      const state = createRace(
        ctx,
        Array.from({ length: cars }, (_slot, i) => ({
          isBot: true,
          ownerId: `B${i}`,
          botLevel: LEVELS[i % 3]!
        })),
        5,
        seed
      );
      for (let turn = 0; turn < 120 * cars && state.winnerCarId === null; turn += 1) {
        let action = decideBotAction(ctx, state).action;
        if (turn % 23 === 0 && action.type !== 'setup') {
          const probe = plain(state);
          if (!applyAction(ctx, probe, action).ok) action = { type: 'skip' };
          out.push(sample(ctx, `race cars=${cars} seed=${seed} turn=${turn}`, state, action));
        }
        if (!applyAction(ctx, state, action).ok) applyAction(ctx, state, { type: 'skip' });
      }
    }
  }
  return out;
}

// Positions on the cells where forwardIndex and the lane's cells / lap position disagree (#113, #114).
const HAND: { name: string; start: string; cars: string[]; move: string; edit?: CarEdit }[] = [
  {
    name: 'draft lane 3 bend: right behind on a repeated forwardIndex',
    start: 'Z11_L3_00',
    cars: ['Z13_L3_00'],
    move: 'Z12_L3_00'
  },
  {
    name: 'draft lane 2: right behind',
    start: 'Z11_L2_00',
    cars: ['Z13_L2_00'],
    move: 'Z12_L2_00'
  },
  { name: 'draft lane 3: two behind', start: 'Z09_L3_00', cars: ['Z13_L3_00'], move: 'Z11_L3_00' },
  {
    name: 'draft lane 3 across the line',
    start: 'Z30_L3_00',
    cars: ['Z01_L3_00'],
    move: 'Z32_L3_00'
  },
  {
    name: 'squeeze from lane 2, a row of three ahead',
    start: 'Z06_L2_00',
    cars: ['Z07_L1_00', 'Z07_L2_00', 'Z07_L3_00'],
    move: 'Z08_L2_00'
  },
  {
    name: 'push past a car two cells ahead, next to a normal move (#331)',
    start: 'Z30_L3_00',
    cars: ['Z32_L3_00', 'Z29_L2_00', 'Z30_L2_00'],
    move: 'Z03_L3_00'
  },
  {
    name: 'push past two cars in the tow, for more tire than is left (#331)',
    start: 'Z05_L1_00',
    cars: ['Z06_L1_00', 'Z07_L1_00', 'Z06_L2_00'],
    move: 'Z10_L1_00',
    edit: { draftTurns: 2, tire: 10 }
  },
  {
    name: 'push out of a blocked pit exit (#331)',
    start: 'PIT_21',
    cars: ['Z14_L1_00'],
    move: 'Z15_L1_00'
  },
  { name: 'lane change onto lane 3 on the bend', start: 'Z05_L2_00', cars: [], move: 'Z08_L3_00' },
  { name: 'lane change off lane 3 on the bend', start: 'Z11_L3_00', cars: [], move: 'Z14_L2_00' },
  {
    name: 'blocker in lane 3 on the bend',
    start: 'Z10_L2_00',
    cars: ['Z13_L3_00'],
    move: 'Z11_L2_00'
  },
  {
    name: 'pass and return round a lane-2 car',
    start: 'Z04_L2_00',
    cars: ['Z05_L2_00'],
    move: 'Z07_L2_00'
  },
  {
    name: 'slingshot run 2 on lane 3',
    start: 'Z09_L3_00',
    cars: [],
    move: 'Z12_L2_00',
    edit: { draftTurns: 2 }
  },
  {
    name: 'slingshot with a step to the side, 5 points left, a car 6 cells ahead (#345)',
    start: 'Z02_L2_00',
    cars: ['Z08_L2_00'],
    move: 'Z08_L1_00',
    edit: { draftTurns: 2, budgetLeft: 5 }
  },
  {
    name: 'slingshot on worn tires: no cell (#345)',
    start: 'Z02_L2_00',
    cars: ['Z08_L2_00'],
    move: 'Z08_L3_00',
    edit: { draftTurns: 2, tire: 20 }
  },
  {
    name: 'pack of four in the next lane, passed by the free lane (#102)',
    start: 'Z16_L2_00',
    cars: ['Z18_L1_00', 'Z19_L1_00', 'Z20_L1_00', 'Z21_L1_00'],
    move: 'Z22_L1_00'
  },
  {
    name: 'round two cars of the start lane (#102)',
    start: 'Z20_L1_00',
    cars: ['Z23_L1_00', 'Z25_L1_00'],
    move: 'Z26_L1_00'
  },
  {
    name: 'round two cars on the lane-3 bend (#102)',
    start: 'Z12_L3_00',
    cars: ['Z13_L3_00', 'Z15_L3_00'],
    move: 'Z17_L3_00'
  },
  {
    name: 'a wall across every lane: nothing beyond it (#102)',
    start: 'Z20_L1_00',
    cars: ['Z22_L1_00', 'Z23_L2_00', 'Z24_L3_00'],
    move: 'Z21_L1_00'
  },
  {
    name: 'no move through the pit lane past a car (#329)',
    start: 'Z20_L1_00',
    cars: ['Z13_L1_00'],
    move: 'Z14_L1_00'
  },
  {
    name: 'a skip when the pit entry is the only move (#338)',
    start: 'Z20_L1_00',
    cars: ['Z21_L1_00', 'Z22_L2_00'],
    move: 'Z21_L1_00',
    edit: { budgetLeft: 3 }
  },
  {
    name: 'the pit lane up to the own box, no further (#332)',
    start: 'PIT_00',
    cars: [],
    move: 'PIT_04'
  },
  { name: 'a queue in the pit lane (#332)', start: 'PIT_00', cars: ['PIT_03'], move: 'PIT_02' },
  {
    name: 'a car on the cell ahead in the pit lane (#332)',
    start: 'PIT_01',
    cars: ['PIT_02'],
    move: 'PIT_02'
  },
  {
    name: 'joining the track from the pit lane (#332)',
    start: 'PIT_20',
    cars: [],
    move: 'Z16_L1_00'
  }
];

function handSamples(ctx: RaceContext): GoldenSample[] {
  return HAND.map((h) => {
    const cells = [h.start, ...h.cars];
    const state = createRace(
      ctx,
      cells.map((_cell, i) => ({ isBot: false, ownerId: `P${i + 1}` })),
      5
    );
    cells.forEach((cell, i) => {
      const refused = placeCar(ctx, state, i + 1, cell);
      if (refused) throw new Error(`${h.name}: ${refused}`);
    });
    if (h.edit && editCar(ctx, state, 1, h.edit)) throw new Error(`${h.name}: edit refused`);
    if (!setActiveCar(state, 1)) throw new Error(`${h.name}: car 1 not in play order`);
    // a move that is not offered is recorded as a skip probe: the targets still pin the rule
    const offered = computeTargets(ctx, state, getActiveCar(state)).has(h.move);
    const action: RaceAction = offered ? { type: 'move', targetCellId: h.move } : { type: 'skip' };
    if (!offered) {
      const probe = plain(state);
      if (!applyAction(ctx, probe, action).ok) {
        return {
          name: h.name,
          state: plain(state),
          targets: targetsOf(ctx, state),
          action,
          after: null
        };
      }
    }
    return sample(ctx, h.name, state, action);
  });
}

// A race to its finish. Car 1 is a player who sets up on the grid (soft tires and little fuel, so it has to stop) and is
// then played by the bot code.
function wholeRace(
  track: unknown,
  cars: number,
  raceLaps: number,
  seed: number,
  grid?: number[]
): GoldenRace {
  const data = track as TrackData;
  const name = `whole race on ${data.trackId}: ${cars} cars, ${raceLaps} laps, seed ${seed}${grid ? ', given grid' : ''}`;
  const ctx = createRaceContext(data);
  const seats = Array.from({ length: cars }, (_seat, i) =>
    i === 0
      ? { isBot: false, ownerId: 'P1' }
      : { isBot: true, ownerId: `B${i}`, botLevel: LEVELS[i % 3]! }
  );
  const state = createRace(ctx, seats, raceLaps, seed, grid);
  const log = startRaceLog(seats, raceLaps, seed, grid);
  let setUp = false;
  while (state.winnerCarId === null) {
    if (log.actions.length > 100 * cars) throw new Error(`${name}: no winner`);
    const car = getActiveCar(state);
    let action: RaceAction = decideBotAction(ctx, state).action;
    if (car.carId === 1 && !setUp) {
      setUp = true;
      action = { type: 'setup', setup: { ...car.setup, compound: 'soft', fuelLoad: 40 } };
    }
    const result = applyAction(ctx, state, action);
    if (!result.ok) throw new Error(`${name}: ${action.type} refused (${result.reason})`);
    logAction(log, action);
  }
  for (const type of ['setup', 'pit', 'move'] as const) {
    if (!log.actions.some((a) => a.type === type)) throw new Error(`${name}: no ${type} action`);
  }
  return { name, trackId: data.trackId, log: plain(log), ...replayGoldenRace(ctx, log) };
}

function buildGolden(): Golden {
  const data = oval16 as unknown as TrackData;
  const ctx = createRaceContext(data);
  return {
    rulesId: RULES_ID,
    trackId: data.trackId,
    samples: [...handSamples(ctx), ...raceSamples(ctx)],
    races: [
      wholeRace(oval16, 6, 8, 1),
      wholeRace(oval16, 11, 12, 2, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]),
      wholeRace(oval32, 6, 5, 3)
    ]
  };
}

const FILE = 'src/game/rules/golden.json';
const golden = buildGolden();
if (existsSync(FILE)) {
  const recorded = JSON.parse(readFileSync(FILE, 'utf8')) as Golden;
  if (recorded.rulesId === RULES_ID) {
    // The recorded actions are played again, not decided again: bots that play differently are no change of the rules.
    const small = createRaceContext(oval16 as unknown as TrackData);
    const big = createRaceContext(oval32 as unknown as TrackData);
    const changed = changedEntries(recorded, {
      ...recorded,
      samples: recorded.samples.map((s) => ({ ...s, ...replaySample(small, s) })),
      races: recorded.races.map((r) => {
        try {
          return {
            ...r,
            ...replayGoldenRace(r.trackId === big.track.trackId ? big : small, r.log)
          };
        } catch {
          return { ...r, turns: [] }; // the rules refuse one of its actions now
        }
      })
    });
    if (changed.length > 0) {
      throw new Error(
        `The rules answer differently in ${changed.length} recorded entries (first: ${changed[0]}), but RULES_ID is still ${RULES_ID}. ` +
          'If that was not meant, undo it; if it was, set RULES_ID (src/game/rules/rules_id.ts) to the date of the change.'
      );
    }
    const isNew = (entry: { name: string }) =>
      ![...recorded.samples, ...recorded.races].some((r) => r.name === entry.name);
    golden.samples = [...recorded.samples, ...golden.samples.filter(isNew)];
    golden.races = [...recorded.races, ...golden.races.filter(isNew)];
  }
}
writeFileSync(FILE, JSON.stringify(golden) + '\n');
console.log(`${golden.samples.length} samples, ${golden.races.length} races -> ${FILE}`);
