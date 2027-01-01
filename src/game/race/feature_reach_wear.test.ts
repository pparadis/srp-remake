import { describe, expect, it } from 'vitest';
import { must } from '../must';
import { runBench } from './bot_bench';
import { bigCtx, ctx, pct, play } from './feature_reach_races';
import {
  applyAction,
  computeTargets,
  createRace,
  decideBotAction,
  getActiveCar
} from './race_engine';

// Reachability (see feature_reach.test.ts): the race options, and tire and fuel.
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
  // the cars that do plan a stop are counted in "bots that need a stop make it" (feature_reach_stops.test.ts).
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
