import { describe, expect, it } from 'vitest';
import big from '../../../public/tracks/oval32_3lanes.json';
import small from '../../../public/tracks/oval16_3lanes.json';
import { trackOfJson } from '../types/track';
import { playBenchRace } from './bot_bench';
import { createRaceContext } from './race_engine';
import { raceOutlook } from './race_outlook';

describe('race outlook', () => {
  it.each([
    ['oval', small, 5],
    ['oval', small, 12],
    ['big oval', big, 8]
  ])('matches Normal bots in seeded races (%s, %i laps)', async (_name, json, laps) => {
    const track = trackOfJson(json);
    const outlook = await raceOutlook(track, laps);
    const cars = [1, 2, 3].flatMap(
      (seed) =>
        playBenchRace(
          createRaceContext(track),
          ['normal', 'normal', 'normal', 'normal'],
          laps,
          seed
        ).finishers
    );
    const mean = cars.reduce((sum, car) => sum + Math.ceil(car.moves), 0) / cars.length;
    // about 5%: a lone car starts on the line, the others behind it
    expect(Math.abs((outlook?.turns ?? 0) - mean) / mean).toBeLessThan(0.06);
    expect(new Set(cars.map((car) => car.tally.stopsTaken))).toEqual(new Set([outlook?.stops]));
  });

  it('gives up when nobody waits for it any more', async () => {
    expect(await raceOutlook(trackOfJson(small), 50, () => false)).toBeNull();
  });
});
