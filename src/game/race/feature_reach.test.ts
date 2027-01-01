import type { RaceOption } from '../rules/race_options';
import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import bigOval from '../../../public/tracks/oval32_3lanes.json';
import { parseTrack } from '../../validation/track_schema';
import { must } from '../must';
import type { Car } from '../types/car';
import type { TrackData } from '../types/track';
import { lapAhead, rankPosition } from '../systems/track_index';
import { playBenchRace, runBench } from './bot_bench';
import { MAX_CARS } from './limits';
import {
  applyAction,
  canSkipTurn,
  computeTargets,
  createRace,
  createRaceContext,
  decideBotAction,
  getActiveCar,
  type RaceContext,
  type RaceState
} from './race_engine';

// Reachability: a rule that is never exercised in play passes every test that builds its own position, and the player
// never sees it (drafting did exactly that, issue #98: 0 of 498 turns began in a draft). So these play whole races with
// bots only, nobody placing cars, and count how often each rule with an effect the player can see comes up.
//
// The bands are wide on purpose: they fail when a rule becomes unreachable or runs all the time, not on balance noise.
// The numbers are printed so a drift inside the band is still visible in the test output.
const ctx = createRaceContext(track as unknown as TrackData);
// The bigger oval (#175): the same rules must come up there too, on twice the cells a lap.
const bigCtx = createRaceContext(parseTrack(bigOval));
const LEVELS = ['hard', 'normal', 'easy'] as const;

interface Reach {
  races: number;
  moves: number;
  /** the car started the move in a tow (it ended its last move 1-2 cells behind a car) */
  inTow: number;
  /** the car ended the move 1-2 cells behind a car */
  endedTucked: number;
  slingshots: number;
  slingshotOnly: number; // ... that end where only the slingshot reaches
  squeezes: number;
  /** ... played although the car had a normal move on the track (#331) */
  squeezesByChoice: number;
  /** turns a player could skip with a move left: only pushes past a car, or the pit entry (#331, #338) */
  pitOrSkips: number;
  /** a same-lane pass round a blocker, or a zig-zag: a route with 2 or more lane changes */
  multiLaneChange: number;
  laneChanges: number;
  /** the move passes 2 or more cars: they stand between the start and the target, in the start or the target lane (#102) */
  passesTwoOrMore: number;
  pitStops: number;
  /** turns on the track where an open pit entry changes the targets on the track: a move through the pit lane (#329) */
  pitDriveThroughs: number;
  /** moves that ran through a whole corner (#267) */
  ranThrough: number;
  /** moves that pushed over the cap, and those that locked up (#271) */
  pushes: number;
  lockups: number;
}

/** The active car's targets on the track with their prices, with the pit entry as it is or taken by one more car. */
function trackTargets(ctx: RaceContext, state: RaceState, car: Car, entryTaken = false): string {
  const entry = must(
    ctx.track.cells.find((c) => c.tags?.includes('PIT_ENTRY')),
    'pit entry'
  );
  const cars = entryTaken ? [...state.cars, { ...car, carId: 99, cellId: entry.id }] : state.cars;
  return [...computeTargets(ctx, { ...state, cars }, car)]
    .filter(([id]) => must(ctx.cellMap.get(id), 'target cell').laneIndex !== 0)
    .map(([id, info]) => `${id}:${info.moveSpend}`)
    .sort()
    .join();
}

function play(
  ctx: RaceContext,
  carCounts: number[],
  seeds: number[],
  laps: number,
  options?: RaceOption[]
): Reach {
  const reach: Reach = {
    races: 0,
    moves: 0,
    inTow: 0,
    endedTucked: 0,
    slingshots: 0,
    slingshotOnly: 0,
    ranThrough: 0,
    pushes: 0,
    lockups: 0,
    squeezes: 0,
    squeezesByChoice: 0,
    pitOrSkips: 0,
    multiLaneChange: 0,
    laneChanges: 0,
    passesTwoOrMore: 0,
    pitStops: 0,
    pitDriveThroughs: 0
  };
  for (const cars of carCounts) {
    for (const seed of seeds) {
      const state = createRace(
        ctx,
        Array.from({ length: cars }, (_slot, i) => ({
          isBot: true,
          ownerId: `B${i}`,
          botLevel: LEVELS[i % LEVELS.length]!
        })),
        laps,
        seed,
        undefined,
        options
      );
      reach.races += 1;
      for (let turn = 0; turn < 120 * cars && state.winnerCarId === null; turn += 1) {
        const car = getActiveCar(state);
        const action = decideBotAction(ctx, state).action;
        const info =
          action.type === 'move'
            ? computeTargets(ctx, state, car).get(action.targetCellId)
            : undefined;
        const from = ctx.cellMap.get(car.cellId)!;
        if (
          from.laneIndex !== 0 &&
          trackTargets(ctx, state, car) !== trackTargets(ctx, state, car, true)
        ) {
          reach.pitDriveThroughs += 1;
        }
        const targets = computeTargets(ctx, state, car);
        const maySkip = canSkipTurn(ctx, car, targets);
        if (targets.size > 0 && maySkip) reach.pitOrSkips += 1;
        const towBefore = (car.draftTurns ?? 0) >= 1;
        const result = applyAction(ctx, state, action);
        if (!result.ok) {
          applyAction(ctx, state, { type: 'skip' });
          continue;
        }
        if (action.type === 'pit') reach.pitStops += 1;
        if (action.type !== 'move' || !info) continue;
        reach.moves += 1;
        if (towBefore) reach.inTow += 1;
        if ((car.draftTurns ?? 0) >= 1) reach.endedTucked += 1;
        if (info.slingshotOnly) reach.slingshotOnly += 1;
        if (info.cornerTire) reach.ranThrough += 1;
        if (info.push) reach.pushes += 1;
        if (info.squeezePassed) reach.squeezes += 1;
        if (info.squeezePassed && !maySkip) reach.squeezesByChoice += 1;
        if ((info.laneChanges ?? 0) >= 2) reach.multiLaneChange += 1;
        const to = ctx.cellMap.get(action.targetCellId)!;
        if (to.laneIndex !== from.laneIndex) reach.laneChanges += 1;
        if (!info.squeezePassed) {
          const ahead = lapAhead(ctx.trackIndex, from, to);
          const passed = state.cars.filter((c) => {
            if (c.carId === car.carId) return false;
            const other = ctx.cellMap.get(c.cellId)!;
            if (other.laneIndex !== from.laneIndex && other.laneIndex !== to.laneIndex) {
              return false;
            }
            const d = lapAhead(ctx.trackIndex, from, other);
            return d > 0 && d < ahead;
          }).length;
          if (passed >= 2) reach.passesTwoOrMore += 1;
        }
      }
      reach.slingshots += state.cars.reduce((sum, c) => sum + (c.slingshots ?? 0), 0);
      reach.lockups += state.cars.reduce((sum, c) => sum + (c.lockups ?? 0), 0);
    }
  }
  return reach;
}

const pct = (n: number, of: number) => (of === 0 ? 0 : (100 * n) / of);

describe.each([
  { name: 'the oval', raceCtx: ctx, least: 3, most: 40 },
  { name: 'the big oval', raceCtx: bigCtx, least: 0, most: 0 }
])('the corner option on, $name (#267) [corners]', ({ name, raceCtx, least, most }) => {
  const seeds = Array.from({ length: 10 }, (_slot, i) => i + 1);
  const reach = play(raceCtx, [4, 8], seeds, 3, ['corners']);

  it('moves run through a corner now and then, if the track has one', () => {
    const share = pct(reach.ranThrough, reach.moves);
    console.log(`${name}: moves that run through a corner ${share.toFixed(1)}%`);
    expect(share, 'moves that run through a corner, %').toBeGreaterThanOrEqual(least);
    expect(share, 'moves that run through a corner, %').toBeLessThanOrEqual(most);
  });
});

describe.each([
  { name: 'the oval', raceCtx: ctx },
  { name: 'the big oval', raceCtx: bigCtx }
])('the push option on, $name (#271) [push]', ({ name, raceCtx }) => {
  const seeds = Array.from({ length: 10 }, (_slot, i) => i + 1);
  const reach = play(raceCtx, [4, 8], seeds, 3, ['push_limit']);

  it('bots push now and then, and some pushes lock up', () => {
    const share = pct(reach.pushes, reach.moves);
    const locked = pct(reach.lockups, reach.pushes).toFixed(0);
    console.log(`${name}: pushes ${share.toFixed(1)}% of moves, ${locked}% lock up`);
    expect(share, 'pushes, % of moves').toBeGreaterThanOrEqual(2);
    expect(share, 'pushes, % of moves').toBeLessThanOrEqual(15);
    expect(reach.lockups).toBeGreaterThan(0);
  });
});

describe.each([
  { name: 'the oval', raceCtx: ctx },
  { name: 'the big oval', raceCtx: bigCtx }
])('rules come up in play on $name', ({ name, raceCtx }) => {
  // 3 laps; 4 and 8 cars (a thin field and a crowded one); 10 seeds: more than the 4 that once hid a failure.
  const seeds = Array.from({ length: 10 }, (_slot, i) => i + 1);
  const reach = play(raceCtx, [4, 8], seeds, 3);

  it('prints what the bots did, so a drift inside the bands is visible', () => {
    console.log(
      `${name}: reach over ${reach.races} races, ${reach.moves} moves: ` +
        `in tow ${pct(reach.inTow, reach.moves).toFixed(1)}%, ended tucked ${pct(reach.endedTucked, reach.moves).toFixed(1)}%, ` +
        `slingshots ${(reach.slingshots / reach.races).toFixed(1)}/race (${(reach.slingshotOnly / reach.races).toFixed(1)} to a cell only it reaches), squeezes ${(reach.squeezes / reach.races).toFixed(1)}/race (${reach.squeezesByChoice} of ${reach.squeezes} by choice), only a push or the pit entry ${reach.pitOrSkips}, ` +
        `multi lane change ${reach.multiLaneChange}, passes 2+ cars ${reach.passesTwoOrMore}, lane changes ${pct(reach.laneChanges, reach.moves).toFixed(1)}%, ` +
        `pit stops ${(reach.pitStops / reach.races).toFixed(1)}/race`
    );
    expect(reach.moves).toBeGreaterThan(500);
  });

  it('drafting: a real share of moves start in a tow, and the slingshot is played [drafting] [slingshot]', () => {
    // Before #98 this was 0.4% of turns and 0 slingshots: the rule was judged at a moment no car could satisfy it.
    expect(pct(reach.inTow, reach.moves), 'moves that started in a tow, %').toBeGreaterThanOrEqual(
      10
    );
    expect(pct(reach.inTow, reach.moves), 'moves that started in a tow, %').toBeLessThanOrEqual(95);
    expect(
      pct(reach.endedTucked, reach.moves),
      'moves that ended tucked in, %'
    ).toBeGreaterThanOrEqual(10);
    expect(reach.slingshots / reach.races, 'slingshots per race').toBeGreaterThanOrEqual(1);
    // the extra cell of #345: 5.5 a race on the small oval, 13.6 on the big one
    expect(
      reach.slingshotOnly / reach.races,
      'slingshots per race to a cell only they reach'
    ).toBeGreaterThanOrEqual(1);
  });

  it('a car with other moves pushes past the one ahead now and then, not all the time (#331) [squeeze]', () => {
    // A push by choice is rare on the big oval (about 0.4 a race, #39): 20 races are too few to count it, so 80 there.
    const counted = [reach];
    if (raceCtx === bigCtx) {
      const more = Array.from({ length: 30 }, (_slot, i) => i + 11);
      counted.push(play(raceCtx, [4, 8], more, 3));
    }
    const sum = (count: (r: Reach) => number) => counted.reduce((total, r) => total + count(r), 0);
    expect(
      sum((r) => r.squeezesByChoice) / sum((r) => r.races),
      'pushes by choice per race'
    ).toBeGreaterThan(0.3);
    expect(
      pct(
        sum((r) => r.squeezes),
        sum((r) => r.moves)
      ),
      'moves that are a push, %'
    ).toBeLessThanOrEqual(20);
  }, 180_000); // 60 more races: about 30 s plain, several times that with coverage on

  it('lane changes and multi-lane-change routes come up', () => {
    expect(pct(reach.laneChanges, reach.moves), 'moves that change lane, %').toBeGreaterThanOrEqual(
      5
    );
    expect(reach.multiLaneChange, 'go-rounds and zig-zags').toBeGreaterThan(0);
  });

  it('[route-search] a move may pass two or more cars (#102), and it is not the usual move', () => {
    // Before #102 a lane change stopped at the second car of its lane and a go-around at the second of the start lane.
    expect(reach.passesTwoOrMore, 'moves that pass 2+ cars').toBeGreaterThan(0);
    expect(
      pct(reach.passesTwoOrMore, reach.moves),
      'moves that pass 2+ cars, %'
    ).toBeLessThanOrEqual(50);
  });

  it('no move on the track runs through the pit lane (#329) [pit-entry]', () => {
    expect(reach.pitDriveThroughs, 'turns offered a move through the pit lane').toBe(0);
  });

  it('pit stops come up in a race long enough to need one (3 laps is a sprint with no stop) [pit-stop]', () => {
    const long = play(raceCtx, [4], [1, 2, 3, 4], 12);
    console.log(
      `${name}: reach over ${long.races} 12-lap races: pit stops ${(long.pitStops / long.races).toFixed(1)}/race`
    );
    expect(long.pitStops / long.races, 'pit stops per race').toBeGreaterThanOrEqual(1);
  }, 30_000); // four 12-lap races: about 1.3 s plain, over 5 s with coverage on
});

// #340: a push out of the pit exit and a busy pit lane need a full, long race. Small oval, 11 Normal bots, 25 laps.
describe('squeezes and a busy pit lane come up in long races of a full field', () => {
  let onTrack = 0;
  let pitExit = 0;
  let waits = 0; // turns in the pit lane with a car right ahead: nothing to do but wait (#332)
  let heldUp = 0; // ... or with one close enough to shorten the move
  let pitTurns = 0;
  const stopsOfBox = new Map<number, number>();
  const seeds = 24;
  for (let seed = 1; seed <= seeds; seed += 1) {
    const state = createRace(
      ctx,
      Array.from({ length: MAX_CARS }, (_slot, i) => ({ isBot: true, ownerId: `B${i}` })),
      25,
      seed
    );
    for (let turn = 0; turn < 600 * MAX_CARS && state.winnerCarId === null; turn += 1) {
      const car = getActiveCar(state);
      const { action, targets } = decideBotAction(ctx, state, 'normal');
      const from = ctx.cellMap.get(car.cellId)!;
      if (action.type === 'pit') {
        stopsOfBox.set(car.carId, (stopsOfBox.get(car.carId) ?? 0) + 1);
      }
      if (from.laneIndex === 0 && !from.tags?.includes('PIT_EXIT')) {
        pitTurns += 1;
        const clear = computeTargets(ctx, { ...state, cars: [car] }, car).size;
        if (targets.size === 0) waits += 1;
        else if (targets.size < clear) heldUp += 1;
      }
      if (action.type === 'move' && targets.get(action.targetCellId)?.squeezePassed) {
        if (ctx.cellMap.get(car.cellId)!.laneIndex === 0) pitExit += 1;
        else onTrack += 1;
      }
      if (!applyAction(ctx, state, action).ok) throw new Error('bot action refused');
    }
  }

  // Low floors, they only have to notice that a squeeze stopped happening.
  it('cars push past others on the track [squeeze]', () => {
    console.log(
      `squeezes over ${seeds} 25-lap races: ${onTrack} on the track, ${pitExit} at the pit exit`
    );
    expect(onTrack, 'squeezes on the track').toBeGreaterThanOrEqual(10);
  });

  it("cars get in each other's way in the pit lane, now and then [pit-lane-blocked]", () => {
    console.log(
      `pit lane over ${seeds} 25-lap races: ${pitTurns} turns, ${heldUp} held up, ${waits} waiting`
    );
    expect(heldUp + waits, 'turns lost behind a car in the pit lane').toBeGreaterThanOrEqual(5);
    expect(pct(waits, pitTurns), 'turns waiting, %').toBeLessThanOrEqual(10);
  });

  it('every car stops, in its own box [own-pit-box]', () => {
    const stops = [...stopsOfBox].sort(([a], [b]) => a - b);
    console.log(`stops by box: ${stops.map(([box, n]) => `${box}: ${n}`).join(', ')}`);
    expect(stops.map(([box]) => box)).toEqual(Array.from({ length: MAX_CARS }, (_n, i) => i + 1));
  });

  it('a car squeezes out of a blocked pit exit [pit-exit-squeeze]', () => {
    expect(pitExit, 'squeezes out of the pit exit').toBeGreaterThanOrEqual(1);
  });
});

// #148: tire and fuel have to matter at any race length. Bot-only races again, the lineup a field would be
// (hard, normal, easy, normal), each car's resources read the moment it crosses the line.
interface ResourceReach {
  cars: number;
  finishFuel: number[];
  finishTire: number[];
  moves: number;
  /** moves of 7 move points or less, made with tire and fuel in hand (a crawl at the empty cap is not a choice) */
  conservative: number;
  softMoves: number;
  softNines: number;
  /** moves made on worn tires, below 25% but not empty (#283), and the cars that made one */
  worn: number;
  wornCars: number;
  /** cars that made at least one move on an empty tire or tank */
  crawled: number;
  pitStops: number;
  races: number;
}

function playResources(laps: number, seeds: number[]): ResourceReach {
  const reach: ResourceReach = {
    cars: 0,
    finishFuel: [],
    finishTire: [],
    moves: 0,
    conservative: 0,
    softMoves: 0,
    softNines: 0,
    worn: 0,
    wornCars: 0,
    crawled: 0,
    pitStops: 0,
    races: seeds.length
  };
  for (const seed of seeds) {
    const state = createRace(
      ctx,
      FIELD.map((botLevel, i) => ({ isBot: true, ownerId: `B${i}`, botLevel })),
      laps,
      seed
    );
    reach.cars += state.cars.length;
    const crawlers = new Set<number>();
    const onWorn = new Set<number>();
    for (let turn = 0; turn < laps * 600 && state.cars.length > 0; turn += 1) {
      const car = getActiveCar(state);
      const action = decideBotAction(ctx, state).action;
      const info =
        action.type === 'move'
          ? computeTargets(ctx, state, car).get(action.targetCellId)
          : undefined;
      const empty = car.tire === 0 || car.fuel === 0;
      const worn = car.tire > 0 && car.tire < 25;
      const compound = car.setup.compound;
      if (!applyAction(ctx, state, action).ok) throw new Error('bot action refused');
      if (action.type === 'pit') reach.pitStops += 1;
      if (info) {
        const points = info.moveSpend ?? info.distance;
        if (worn) {
          reach.worn += 1;
          onWorn.add(car.carId);
        }
        if (empty) {
          crawlers.add(car.carId);
        } else {
          reach.moves += 1;
          if (points <= 7) reach.conservative += 1;
          if (compound === 'soft') {
            reach.softMoves += 1;
            if (points >= 9) reach.softNines += 1;
          }
        }
      }
      if (state.winnerCarId !== null) {
        // a finisher leaves the track; the others play on to their own flag
        const done = must(
          state.cars.find((c) => c.carId === state.winnerCarId),
          'winner'
        );
        reach.finishFuel.push(done.fuel);
        reach.finishTire.push(done.tire);
        const at = state.turn.order.indexOf(done.carId);
        state.turn.order.splice(at, 1);
        state.turn.index = state.turn.order.length > 0 ? at % state.turn.order.length : 0;
        state.cars = state.cars.filter((c) => c.carId !== done.carId);
        state.winnerCarId = null;
      }
    }
    reach.crawled += crawlers.size;
    reach.wornCars += onWorn.size;
  }
  return reach;
}

const FIELD = ['hard', 'normal', 'easy', 'normal'] as const;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;

describe('tire and fuel matter in play (#148)', () => {
  const seeds = Array.from({ length: 8 }, (_slot, i) => i + 1);
  const three = playResources(3, seeds); // a sprint: the bots start on softs (#297)
  const five = playResources(5, seeds);
  const six = playResources(6, seeds.slice(0, 4));
  const twelve = playResources(12, seeds.slice(0, 4));

  it('prints what the bots did', () => {
    const line = (laps: number, r: ResourceReach) =>
      `${laps} laps: fuel at the flag ${median(r.finishFuel)}, tire ${median(r.finishTire)}, ` +
      `moves of 7 or less ${pct(r.conservative, r.moves).toFixed(0)}%, soft 9s ${pct(r.softNines, r.softMoves).toFixed(0)}% of ${r.softMoves}, ` +
      `on worn tires ${pct(r.worn, r.moves).toFixed(0)}% of moves, ${r.wornCars}/${r.cars} cars, ` +
      `cars that crawled ${r.crawled}/${r.cars}, stops ${(r.pitStops / r.races).toFixed(1)}/race`;
    console.log([line(3, three), line(5, five), line(6, six), line(12, twelve)].join('\n'));
    expect(five.cars).toBe(32);
  });

  it('[wear-per-cell] a 5-lap race ends with little fuel and tire left', () => {
    expect(median(five.finishFuel), 'median fuel at the flag').toBeLessThanOrEqual(15);
    expect(median(five.finishTire), 'median tire at the flag').toBeLessThanOrEqual(30);
  });

  it('the size of a move is a decision: some are 7 or less, and soft cars play 9s [wear-by-move-size]', () => {
    expect(pct(five.conservative, five.moves), 'moves of 7 or less, %').toBeGreaterThanOrEqual(15);
    expect(pct(three.softNines, three.softMoves), 'soft 9s, %').toBeGreaterThanOrEqual(25);
  });

  it('[worn-tires] most cars drive on worn tires near the end, and most of a race is not that (#283)', () => {
    for (const reach of [three, five, twelve]) {
      expect(pct(reach.worn, reach.moves), 'moves on worn tires, %').toBeLessThanOrEqual(50);
    }
    expect(pct(five.wornCars, five.cars), 'cars on worn tires, 5 laps, %').toBeGreaterThanOrEqual(
      30
    );
    expect(pct(twelve.wornCars, twelve.cars), 'cars, 12 laps, %').toBeGreaterThanOrEqual(30);
  });

  // Easy plans no stop, but it saves: without that nearly every Easy car ran dry here (#297). Over 12 laps it still does;
  // the cars that do plan a stop are counted in "bots that need a stop make it" below.
  it('[worn-out] Easy cars mostly get home over 5 laps of the big oval', () => {
    const easy = runBench(bigCtx, {
      lineup: ['hard', 'normal', 'easy', 'autopilot'],
      laps: [5],
      seeds
    })
      .results.flatMap((r) => r.finishers)
      .filter((f) => f.policy === 'easy');
    const dry = easy.filter((f) => f.tally.emptyTank + f.tally.emptyTires > 0).length;
    console.log(`the big oval: 5 laps, ${easy.length} Easy cars: ${dry} ran dry`);
    expect(pct(dry, easy.length), 'Easy cars that ran dry, %').toBeLessThanOrEqual(60);
  }, 30_000); // about 2 s plain, over 5 s with coverage on

  it('[worn-out] fewer than half of the cars run dry over 5 laps', () => {
    expect(five.crawled / five.cars, 'share of cars that crawled').toBeLessThan(0.5);
    expect(twelve.crawled / twelve.cars, 'share, 12 laps').toBeLessThan(0.75);
  });

  it('there is no stop up to 6 laps and at least one in a 12-lap race', () => {
    expect(five.pitStops, 'stops, 5 laps').toBe(0);
    expect(six.pitStops, 'stops, 6 laps').toBe(0);
    expect(twelve.pitStops / twelve.races, 'stops per 12-lap race').toBeGreaterThanOrEqual(1);
  });
});

// #138: the play order is re-sorted by the standings every round. Bot-only races, on both ovals.
describe.each([
  { name: 'the oval', raceCtx: ctx },
  { name: 'the big oval', raceCtx: bigCtx }
])('the leader plays first, on $name [leader-first]', ({ name, raceCtx }) => {
  it('re-sorts the order in play, and the leader leads each round', () => {
    let rounds = 0;
    let reordered = 0;
    let unsorted = 0;
    for (const cars of [4, 8]) {
      for (let seed = 1; seed <= 6; seed += 1) {
        const state = createRace(
          raceCtx,
          Array.from({ length: cars }, (_slot, i) => ({
            isBot: true,
            ownerId: `B${i}`,
            botLevel: LEVELS[i % LEVELS.length]!
          })),
          3,
          seed
        );
        const progress = (carId: number) => {
          const car = state.cars.find((c) => c.carId === carId)!;
          return (
            (car.lapCount ?? 0) * raceCtx.trackIndex.spineLen +
            rankPosition(raceCtx.trackIndex, raceCtx.cellMap.get(car.cellId)!)
          );
        };
        for (let turn = 0; turn < 120 * cars && state.winnerCarId === null; turn += 1) {
          const order = [...state.turn.order];
          if (!applyAction(raceCtx, state, decideBotAction(raceCtx, state).action).ok) break;
          if (state.turn.index !== 0) continue;
          rounds += 1;
          if (state.turn.order.some((id, i) => id !== order[i])) reordered += 1;
          // a pit penalty can skip the first car, so check the order itself, not who is on turn
          const p = state.turn.order.map(progress);
          if (p.some((v, i) => i > 0 && v > p[i - 1]!)) unsorted += 1;
        }
      }
    }
    console.log(`${name}: re-sorted the order in ${reordered} of ${rounds} rounds`);
    expect(unsorted, 'rounds that did not start in standing order').toBe(0);
    expect(reordered / rounds, 'rounds where the order changed').toBeGreaterThan(0.05);
    expect(reordered / rounds, 'rounds where the order changed').toBeLessThan(1);
  }, 60_000);
});

// A car due a stop has to be in lane 1 at the pit entry, and the outside is where a car short of tires wants to be (#289).
describe.each([
  { name: 'the oval', raceCtx: ctx },
  { name: 'the big oval', raceCtx: bigCtx }
])('bots that need a stop make it, on $name', ({ name, raceCtx }) => {
  it('Hard and Normal go in at most passes with a stop due', () => {
    const { results } = runBench(raceCtx, {
      lineup: ['hard', 'normal', 'easy', 'normal'],
      laps: [12],
      seeds: [1, 2, 3, 4]
    });
    // Easy is left out: it plans no stop.
    const tallies = results
      .flatMap((r) => r.finishers)
      .filter((f) => f.policy !== 'easy')
      .map((f) => f.tally);
    const taken = tallies.reduce((sum, t) => sum + t.stopsTaken, 0);
    const missed = tallies.reduce((sum, t) => sum + t.stopsMissed, 0);
    console.log(
      `${name}: 12 laps, ${tallies.length} Hard and Normal cars: stops ${taken}, passes missed ${missed}`
    );
    expect(taken / tallies.length, 'stops per car').toBeGreaterThanOrEqual(0.9);
    expect(pct(missed, taken + missed), 'due passes missed, %').toBeLessThanOrEqual(25);
  }, 60_000);

  // In traffic a car waits a cell or two short of a taken entry instead of driving a lap on empty.
  it.each([
    { cars: 8, laps: 16, races: 12 },
    { cars: 11, laps: 12, races: 48 }
  ])(
    '$cars Normal cars seldom drive past the entry in traffic, over $laps laps [worn-out]',
    ({ cars, laps, races }) => {
      const tallies = Array.from({ length: races }, (_slot, i) => i + 1).flatMap((seed) =>
        playBenchRace(
          raceCtx,
          Array.from({ length: cars }, () => 'normal' as const),
          laps,
          seed
        ).finishers.map((f) => f.tally)
      );
      const missed = tallies.reduce((sum, t) => sum + t.stopsMissed, 0) / tallies.length;
      const dry = pct(tallies.filter((t) => t.emptyTank + t.emptyTires > 0).length, tallies.length);
      console.log(
        `${name}: ${laps} laps, ${cars} Normal cars: ${missed.toFixed(2)} passes missed a car, ${dry.toFixed(1)}% ran dry`
      );
      expect(missed, 'due passes missed per car').toBeLessThanOrEqual(0.33);
      // Since #283 no car of the 96 runs dry over 16 laps of the big oval: the bots plan their stops around the worn tires
      // and come in earlier. The owner accepted that with those bots (PR #363, 2026-12-29); the small oval still asks for one.
      if (name !== 'the big oval' || laps !== 16) {
        expect(dry, 'cars that ran dry, %').toBeGreaterThan(0);
      }
      expect(dry, 'cars that ran dry, %').toBeLessThanOrEqual(25);
    },
    60_000
  );
});

// A bend costs tire by its angle (#297). The outside is for passing and the slipstream: no rule sends a car there.
describe('bends and lanes in play [bend-wear]', () => {
  const seeds = Array.from({ length: 8 }, (_slot, i) => i + 1);
  const lanes = () => {
    const landed = [0, 0, 0, 0];
    let moves = 0;
    let inBend = 0;
    for (const cars of [6, 12]) {
      for (const seed of seeds) {
        const state = createRace(
          ctx,
          Array.from({ length: cars }, (_slot, i) => ({
            isBot: true,
            ownerId: `B${i}`,
            botLevel: LEVELS[i % LEVELS.length]!
          })),
          5,
          seed
        );
        for (let turn = 0; turn < 120 * cars && state.winnerCarId === null; turn += 1) {
          const { action, targets } = decideBotAction(ctx, state);
          if (!applyAction(ctx, state, action).ok) {
            applyAction(ctx, state, { type: 'skip' });
            continue;
          }
          if (action.type !== 'move') continue;
          moves += 1;
          if (targets.get(action.targetCellId)?.bendTire) inBend += 1;
          const lane = must(ctx.cellMap.get(action.targetCellId), 'target cell').laneIndex;
          landed[lane] = (landed[lane] ?? 0) + 1;
        }
      }
    }
    const main = landed[1]! + landed[2]! + landed[3]!;
    return {
      lane3Share: pct(landed[3]!, main),
      lane1Share: pct(landed[1]!, main),
      bendShare: pct(inBend, moves)
    };
  };

  it('many moves pay for a bend, and the outside lane is still used', () => {
    const use = lanes();
    console.log(
      `lane 3 share of the main-lane landings: ${use.lane3Share.toFixed(1)}%; ` +
        `lane 1 ${use.lane1Share.toFixed(1)}%; moves that pay for a bend ${use.bendShare.toFixed(0)}%`
    );
    expect(use.bendShare, 'moves that pay for a bend, %').toBeGreaterThanOrEqual(80);
    expect(use.lane3Share, 'lane 3 share, %').toBeGreaterThanOrEqual(5); // 7 to 10 over 24 seed sets
    expect(use.lane3Share, 'lane 3 share, %').toBeLessThanOrEqual(30);
  }, 60_000);
});
