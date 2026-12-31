import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import track from '../public/tracks/oval16_3lanes.json';
import { createRaceContext } from '../src/game/race/race_engine';
import { gridSlots } from '../src/game/systems/bot_style';
import type { TrackData } from '../src/game/types/track';
import {
  COLUMNS,
  compare,
  evenSeeds,
  GROUPS,
  measure,
  report,
  table,
  type Part
} from './measure_races';

describe('the standard measurements (#371)', () => {
  it('marks only a difference larger than the noise of the same races', () => {
    // +1 or -1 race by race: the mean is the same, the noise is not nothing
    expect(compare([4, 4, 4, 4], [5, 3, 5, 3])).toMatchObject({ a: 4, b: 4, marked: false });
    // the same shift in every race: no noise at all
    expect(compare([1, 9, 5], [2, 10, 6])).toMatchObject({ noise: 0, marked: true });
    expect(compare([1, 9, 5], [1, 9, 5]).marked).toBe(false);
    // mean difference 1, two standard errors of it 2
    expect(compare([0, 0], [0, 2])).toMatchObject({ noise: 2, marked: false });

    const side = (leads: number[]) => [{ 'Lead changes a race': leads }];
    expect(table(['S5'], [side([1, 2]), side([3, 4])])).toContain(
      '| Lead changes a race | **1.5 → 3.5** ±0.0 |'
    );
    // a driver that only one version has
    expect(
      table(['S5'], [[{ Old: [1, 2] }], [{ New: [3, 4] }]])
        .split('\n')
        .slice(2)
    ).toEqual(['| Old | 1.50 → – |', '| New | – → 3.50 |']);
  });

  it('joins the columns of several machines into the table of one run, in the usual order', () => {
    const column = (leads: number[]) => [{ 'Lead changes a race': leads }];
    const part = (key: string, before: number[], after: number[]): Part => ({
      keys: [key],
      names: ['a', 'b'],
      mode: 'quick',
      sides: [column(before), column(after)]
    });
    const s5 = part('S5', [1, 2], [3, 4]);
    const b8 = part('B8', [5, 6], [5, 6]);
    expect(report([b8, s5])).toContain(
      table(
        ['S5', 'B8'],
        [
          [...s5.sides[0], ...b8.sides[0]],
          [...s5.sides[1], ...b8.sides[1]]
        ]
      )
    );
    expect(() => report([s5, { ...b8, mode: 'full' }])).toThrow('same run');
  });

  it('has one machine of the workflow for every column', () => {
    const workflow = readFileSync('.github/workflows/measure.yml', 'utf8');
    expect(workflow).toContain(`column: [${COLUMNS.map((c) => c.key).join(', ')}]`);
  });

  it('starts a scripted driver from each grid slot equally often, so 25% is even', () => {
    const slots = evenSeeds(40, 4).map((seed) => gridSlots(seed, 4)[0]);
    expect([0, 1, 2, 3].map((slot) => slots.filter((s) => s === slot).length)).toEqual([
      10, 10, 10, 10
    ]);
  });

  it('gives the same numbers twice', () => {
    const ctx = createRaceContext(track as unknown as TrackData);
    const size = { field: 1, levels: 1, drivers: 4 };
    const run = () => GROUPS.map((group) => measure(ctx, 3, group, size));
    expect(run()).toEqual(run());
  }, 30_000);
});
