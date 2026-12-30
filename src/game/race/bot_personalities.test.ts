import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import { personalityOf, SEEDED_STYLES, type PersonalityKey } from '../systems/bot_style';
import type { CarSetup } from '../types/car';
import type { TrackData } from '../types/track';
import { playBenchRace, runBench, statsBy } from './bot_bench';
import { createRace, createRaceContext, decideBotAction, applyAction } from './race_engine';

const ctx = createRaceContext(track as unknown as TrackData);

// The seed decides the personalities, the grid and the play order. These are the acceptance tests of
// the personalities (numbers: docs/bot-system.md, `npx tsx tools/bot_bench.ts --styles ...`).
// The spread bound is 0.9, measured 0.52 (0.72 on other seeds): a tow saves fuel and tire and opens the slingshot, and Racer
// (queue 5) avoids queueing behind a car, so it gives some of that up (#148, #297, #345).
describe('personalities do not dominate', () => {
  // Five Normal cars, one personality each, rotated through all five seats; the seed shuffles the grid,
  // so every personality also starts from every grid slot.
  const styles = [...SEEDED_STYLES];
  const result = runBench(ctx, {
    lineup: styles.map(() => 'normal' as const),
    laps: [3, 4, 5, 6, 8, 10, 12],
    seeds: [1, 2, 3, 4, 5, 6],
    styles
  });
  const byStyle = statsBy(result.results, (f) => f.style);
  const finishes = styles.map((style) => byStyle.get(style)!.avgFinish);

  it('plays 210 races with every personality in every one', () => {
    expect(result.races).toBe(210);
    for (const style of styles) expect(byStyle.get(style)!.races).toBe(210);
  });

  // Measured spread between the best and the worst personality: about 0.2 places (1st to 5th is 4). The
  // bound is twice that: it ignores tuning noise but fails if one style becomes a clear winner or loser.
  it('keeps the average finish of the best and worst personality within the bound', () => {
    expect(Math.max(...finishes) - Math.min(...finishes)).toBeLessThan(0.9);
  });

  // With the grid shuffled a fair share is 20 % (measured 17-31 %); the cap leaves a few points over the best.
  it('lets no personality win more than 35 % of the 5-car races', () => {
    for (const style of styles) expect(byStyle.get(style)!.winRate).toBeLessThan(0.35);
  });

  // Run with the others above, not in the `it`: the bench would count against the 5 s test timeout (#160).
  const four: PersonalityKey[] = ['pusher', 'steady', 'racer', 'defender'];
  const fourCar = runBench(ctx, {
    lineup: four.map(() => 'normal' as const),
    laps: [3, 5, 8, 12],
    seeds: [1, 2, 3, 4, 5, 6],
    styles: four
  });

  it('also holds in 4-car races with the same line-up of four styles', () => {
    const stats = statsBy(fourCar.results, (f) => f.style);
    for (const style of four) expect(stats.get(style)!.winRate).toBeLessThan(0.4);
  });
});

describe('the scripted strategist is no longer a guaranteed win', () => {
  // Human baseline of the user's report: always the inner lane, 9-8-8-8-7. It is car 1, but the seed
  // gives it a random grid slot (and play order), against 3 Normal bots with seeded personalities.
  const seeds = Array.from({ length: 48 }, (_slot, i) => i + 1);
  const races = (laps: number) =>
    seeds.map((seed) =>
      playBenchRace(ctx, ['scripted', 'normal', 'normal', 'normal'], laps, seed).finishers.find(
        (f) => f.slot === 0
      )!
    );

  const fiveLaps = races(5);
  const winRate = fiveLaps.filter((f) => f.place === 1).length / fiveLaps.length;
  const avgPlace = fiveLaps.reduce((sum, f) => sum + f.place, 0) / fiveLaps.length;

  it('does not win all 5-lap races (it won 100 % from pole before the seeded grid)', () => {
    expect(winRate).toBeLessThan(0.5);
    // 2.41 over 960 races since #345, 2.25 to 2.67 in blocks of 48 (2.04 before)
    expect(avgPlace).toBeGreaterThan(1.8);
  });

  // Pole won all 234 of 960 races until the slingshot gave a cell (#345, the owner's choice): 117 of 234 since, 43 to 55 %
  // in blocks of 240. Leading must stay worth more than an even share (25 %), and must not decide the race again.
  const wide = Array.from({ length: 240 }, (_slot, i) => i + 1).map((seed) =>
    playBenchRace(ctx, ['scripted', 'normal', 'normal', 'normal'], 5, seed)
  );

  it('[slingshot] wins from pole more often than an even share over 5 laps, but not every time', () => {
    const pole = wide.flatMap((r) => r.finishers).filter((f) => f.slot === 0 && f.grid === 0);
    expect(pole.length).toBeGreaterThan(40);
    const wins = pole.filter((f) => f.place === 1).length / pole.length;
    expect(wins).toBeGreaterThan(0.3);
    expect(wins).toBeLessThan(0.7);
  });

  it('wins some of the 5-lap races', () => {
    // 8 % here, 12 % over 960 races (27 % before #345); a block of 48 has 2 to 16 of its poles, so use the wide sample
    expect(wide.filter((r) => r.finishers[0]!.slot === 0).length / wide.length).toBeGreaterThan(
      0.05
    );
  });

  it('finishes better than third on average over 5 laps', () => {
    expect(avgPlace).toBeLessThan(3.0); // measured 2.25
  });

  // #283: before the worn tires these won 80, 60 and 82 % of 240 races, on tires that were empty for the last turns.
  it.each([
    { fuelLoad: 85, driver: 'greedy' },
    { fuelLoad: 55, driver: 'greedy' },
    { fuelLoad: 55, driver: 'polite' } // never pushes past, so it saves the tire of that
  ] as const)(
    '[worn-tires] soft tires driven flat out win no more than an even share over 5 laps: $fuelLoad% fuel, $driver',
    ({ fuelLoad, driver }) => {
      const soft: CarSetup = {
        compound: 'soft',
        psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
        wing: 'high',
        fuelLoad
      };
      const wins = seeds.filter((seed) => {
        const lineup = [driver, 'normal', 'normal', 'normal'] as const;
        const { finishers } = playBenchRace(ctx, [...lineup], 5, seed, undefined, [soft]);
        return finishers[0]!.slot === 0;
      });
      expect(wins.length / seeds.length).toBeLessThanOrEqual(0.25); // 4 of 240 since #345, 0 before
    }
  );

  // `fails`: green while the check does not hold, red as soon as it does again (then remove `fails`).
  it.fails('KNOWN GAP (#39): from last on the grid it never finishes second over 3 laps', () => {
    const last = races(3).filter((f) => f.grid === 3);
    expect(last.every((f) => f.place >= 3)).toBe(true); // second in 74 of 227; 149 of 227 before #297
  });
});

describe('seeded races', () => {
  const play = (seed: number) => {
    const state = createRace(
      ctx,
      Array.from({ length: 4 }, (_slot, i) => ({
        isBot: true,
        ownerId: `BOT${i + 1}`,
        botLevel: 'normal' as const
      })),
      4,
      seed
    );
    const moves: string[] = [];
    while (state.winnerCarId === null && moves.length < 400) {
      const decision = decideBotAction(ctx, state);
      moves.push(JSON.stringify(decision.action));
      applyAction(ctx, state, decision.action);
    }
    return { state, moves };
  };

  it('replays identically for the same seed', () => {
    const a = play(1234);
    const b = play(1234);
    expect(b.moves).toEqual(a.moves);
    expect(JSON.stringify(b.state)).toBe(JSON.stringify(a.state));
  });

  const gridOf = (seed: number) =>
    createRace(
      ctx,
      [1, 2, 3].map((i) => ({ isBot: true, ownerId: `BOT${i}` })),
      1,
      seed
    )
      .cars.map((c) => c.cellId)
      .join();

  it('differs between seeds: personalities, grid and the race itself', () => {
    const seeds = Array.from({ length: 12 }, (_slot, i) => i + 1);
    expect(new Set(seeds.map((seed) => play(seed).moves.join('|'))).size).toBeGreaterThan(4);
    expect(new Set(seeds.map(gridOf)).size).toBeGreaterThan(2);
    expect(new Set(seeds.map((seed) => personalityOf(seed, 1).key)).size).toBeGreaterThan(2);
    expect(new Set([0, 0, 0].map(gridOf)).size).toBe(1); // seed 0 keeps the fixed grid
  });

  it('gives every car the lap count of the grid cell it really starts on', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const state = createRace(
        ctx,
        Array.from({ length: 5 }, (_slot, i) => ({ isBot: false, ownerId: `P${i}` })),
        3,
        seed
      );
      for (const car of state.cars) {
        const fwd = ctx.cellMap.get(car.cellId)!.forwardIndex;
        expect(car.lapCount).toBe(fwd > 0 ? -1 : 0);
      }
    }
  });
});
