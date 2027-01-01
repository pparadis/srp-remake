import { describe, expect, it } from 'vitest';
import { playBenchRace, runBench } from './bot_bench';
import { bigCtx, ctx, pct } from './feature_reach_races';

// Reachability (see feature_reach.test.ts): bots that need a pit stop.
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
