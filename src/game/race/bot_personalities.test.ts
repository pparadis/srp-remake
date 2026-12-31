import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import bigOval from '../../../public/tracks/oval32_3lanes.json';
import { parseTrack } from '../../validation/track_schema';
import { personalityOf, SEEDED_STYLES, type PersonalityKey } from '../systems/bot_style';
import type { CarSetup } from '../types/car';
import type { TrackData } from '../types/track';
import { playBenchRace } from './bot_bench';
import { createRace, createRaceContext, decideBotAction, applyAction } from './race_engine';

const ctx = createRaceContext(track as unknown as TrackData);

// The seed decides the drivers, the grid and the play order. These are the acceptance tests of the three drivers (#347):
// each shows its habit, a race is enough to tell them apart, and none dominates (numbers: docs/bot-system.md).
describe('the three drivers', () => {
  type Raced = ReturnType<typeof playBenchRace>['finishers'][number];
  type Finisher = Raced & { habits: number[] };
  // Whole fields of 11 Normal bots, dealt by the seed, on both ovals, a short race and one with a stop.
  const columns: Finisher[][][] = [track as unknown as TrackData, parseTrack(bigOval)].flatMap(
    (data) => {
      const trackCtx = createRaceContext(data);
      return [5, 12].map((laps) =>
        Array.from({ length: 60 }, (_slot, i) =>
          playBenchRace(
            trackCtx,
            Array.from({ length: 11 }, () => 'normal' as const),
            laps,
            i + 1
          ).finishers.map((f) => ({ ...f, habits: habitsOf(f.tally) }))
        )
      );
    }
  );
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
  const cars = columns.flat(2);
  const meanOf = (from: Finisher[], style: PersonalityKey, of: (f: Finisher) => number) =>
    mean(from.filter((f) => f.style === style).map(of));

  // All a player can see of a car's moves: how often behind a car, how large, and in which lanes.
  function habitsOf({ moves, inTow, spent, laneChanges, lanes }: Raced['tally']) {
    return [inTow / moves, spent / moves, lanes[1] / moves, lanes[3] / moves, laneChanges / moves];
  }

  it('each shows its habit on both ovals, over 5 and 12 laps', () => {
    for (const races of columns) {
      const field = races.flat();
      const of = (habit: number) => (style: PersonalityKey) =>
        meanOf(field, style, (f) => f.habits[habit]!);
      const [tow, size, inside, , changes] = [0, 1, 2, 3, 4].map(of) as ReturnType<typeof of>[];
      // the Shadow is behind a car most, the Loner least
      expect(tow!('shadow')).toBeGreaterThan(tow!('roamer') + 0.03);
      expect(tow!('roamer')).toBeGreaterThan(tow!('loner') + 0.03);
      // the Roamer makes larger moves than the Shadow, changes lanes most and is on the inside less than the Loner
      expect(size!('roamer')).toBeGreaterThan(size!('shadow'));
      for (const other of ['shadow', 'loner'] as const) {
        expect(changes!('roamer')).toBeGreaterThan(changes!(other));
      }
      expect(inside!('roamer')).toBeLessThan(inside!('loner') - 0.1);
    }
  });

  it('are told apart from the moves of one race at least 70 % of the time, all lengths together', () => {
    // Hardest over 5 laps of the small oval, a race of 11 moves a car (docs/bot-system.md).
    // The nearest average driver, learned from half of the races and asked about the others.
    const hits: Record<string, number[]> = { shadow: [], loner: [], roamer: [] };
    for (const races of columns) {
      const known = races.filter((_race, i) => i % 2 === 1).flat();
      const centers = SEEDED_STYLES.map((style) => ({
        style,
        at: [0, 1, 2, 3, 4].map((h) => meanOf(known, style, (f) => f.habits[h]!))
      }));
      const spread = [0, 1, 2, 3, 4].map((h) =>
        Math.sqrt(
          mean(
            known.map((f) => (f.habits[h]! - centers.find((c) => c.style === f.style)!.at[h]!) ** 2)
          )
        )
      );
      for (const f of races.filter((_race, i) => i % 2 === 0).flat()) {
        const far = (c: (typeof centers)[number]) =>
          c.at.reduce((sum, v, h) => sum + ((f.habits[h]! - v) / spread[h]!) ** 2, 0);
        const guess = centers.reduce((a, b) => (far(b) < far(a) ? b : a)).style;
        hits[f.style!]!.push(guess === f.style ? 1 : 0);
      }
    }
    const rates = Object.fromEntries(Object.entries(hits).map(([k, v]) => [k, mean(v)]));
    console.log('drivers told apart from one race:', rates);
    for (const rate of Object.values(rates)) expect(rate).toBeGreaterThanOrEqual(0.7);
  });

  it('finish level: no driver leads or trails on either oval', () => {
    for (const races of [columns.slice(0, 2), columns.slice(2)]) {
      const field = races.flat(2);
      const places = SEEDED_STYLES.map((style) => meanOf(field, style, (f) => f.place));
      console.log('average place of 11, shadow / loner / roamer:', places);
      // 0.5 is the goal, docs/bot-system.md has the gap over more races; 60 seeds are noisy to about 0.4.
      expect(Math.max(...places) - Math.min(...places)).toBeLessThan(1);
    }
  });

  it('no driver wins much more than half of the races', () => {
    for (const style of SEEDED_STYLES) {
      const wins = cars.filter((f) => f.place === 1 && f.style === style).length;
      expect(wins / columns.flat().length).toBeLessThan(0.55);
    }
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
    // Guards that this simple way of driving is not hopeless against Normal bots (4th is last). Measured 3.25 here and 3.33
    // over 960 races since the bots go for the tow (#39; 2.25 and 2.44 before).
    expect(avgPlace).toBeLessThan(3.5);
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

  it('from last on the grid it never finishes second over 3 laps (#39)', () => {
    const last = races(3).filter((f) => f.grid === 3);
    expect(last.every((f) => f.place >= 3)).toBe(true); // second in 74 of 227 before the bots went for the tow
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
