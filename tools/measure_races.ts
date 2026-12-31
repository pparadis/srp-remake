// The races and the table of `tools/measure.ts` (#371). A job is one group of rows on one track and lap count, and gives
// one value per race, in seed order, so that the same race of two versions of the code can be compared.
import { must } from '../src/game/must';
import { runBench, type BenchPolicy } from '../src/game/race/bot_bench';
import {
  applyAction,
  createRace,
  decideBotAction,
  getActiveCar,
  type RaceContext,
  type RaceState
} from '../src/game/race/race_engine';
import { gridSlots, styleKeyOf } from '../src/game/systems/bot_style';
import { resourcesOf } from '../src/game/systems/resource_system';
import { trackFwd } from '../src/game/systems/track_index';
import { DRIVERS, type Driver } from './scripted_drivers';

export type Samples = Record<string, number[]>;

export const COLUMNS = [
  { key: 'S5', track: 'oval16_3lanes', laps: 5 },
  { key: 'S8', track: 'oval16_3lanes', laps: 8 },
  { key: 'S12', track: 'oval16_3lanes', laps: 12 },
  { key: 'B5', track: 'oval32_3lanes', laps: 5 },
  { key: 'B8', track: 'oval32_3lanes', laps: 8 },
  { key: 'B12', track: 'oval32_3lanes', laps: 12 }
];

// Races (field, each driver) and seeds (levels: each seed is one race per seat of the line-up).
export const SIZES = {
  quick: { field: 8, levels: 3, drivers: 40 },
  full: { field: 80, levels: 24, drivers: 200 }
};
export type Size = (typeof SIZES)['quick'];

export const GROUPS = ['field', 'levels', ...DRIVERS.map((d) => d.name)];

const LEVELS = ['hard', 'normal', 'easy', 'autopilot'] as const;
function title(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function seedsUpTo(n: number): number[] {
  return Array.from({ length: n }, (_item, i) => i + 1);
}

// Takes the winner off the track, so the others can play on to their own flag.
function retire(state: RaceState): void {
  const done = must(state.winnerCarId, 'winner');
  const at = state.turn.order.indexOf(done);
  state.turn.order.splice(at, 1);
  state.turn.index = state.turn.order.length > 0 ? at % state.turn.order.length : 0;
  state.cars = state.cars.filter((c) => c.carId !== done);
  state.winnerCarId = null;
}

// One race of 11 Normal bots.
function fieldRace(ctx: RaceContext, laps: number, seed: number): Record<string, number> {
  const state = createRace(
    ctx,
    Array.from({ length: 11 }, (_item, i) => ({ isBot: true, ownerId: `B${i}` })),
    laps,
    seed
  );
  const spine = ctx.trackIndex.spineLen;
  const fwd = (cellId: string) =>
    trackFwd(must(ctx.cellMap.get(cellId), 'cell'), ctx.trackIndex.lane1FwdByZone);
  const standings = () =>
    state.cars
      .map((c) => ({ id: c.carId, at: (c.lapCount ?? 0) * spine + fwd(c.cellId) }))
      .sort((a, b) => b.at - a.at || a.id - b.id)
      .map((c) => c.id);
  let before = standings();
  let overtakes = 0;
  let leads = 0;
  let slingshots = 0;
  let moves = 0;
  let inTow = 0;
  let turnsToFinish = 0;
  let leaderAtLast: number | null = null;
  let winner: number | null = null;
  const places = new Map<string, number[]>(); // of the cars of each bot driver (#347)
  let place = 0;
  const played = new Map<number, number>();
  const dry = new Set<number>();
  for (let i = 0; i < laps * 400 * 11 && state.cars.length > 0; i += 1) {
    const car = getActiveCar(state);
    played.set(car.carId, (played.get(car.carId) ?? 0) + 1);
    if (car.tire === 0 || car.fuel === 0) dry.add(car.carId);
    const { action, targets } = decideBotAction(ctx, state, 'normal');
    const info = action.type === 'move' ? targets.get(action.targetCellId) : undefined;
    if (info && must(ctx.cellMap.get(car.cellId), 'cell').laneIndex !== 0) {
      moves += 1;
      if ((car.draftTurns ?? 0) >= 1) inTow += 1;
      if (info.slingshot) slingshots += 1;
    }
    const result = applyAction(ctx, state, action);
    if (!result.ok) throw new Error(`bot action refused: ${result.reason}`);
    const after = standings();
    const rank = new Map(after.map((id, at) => [id, at]));
    // pairs that swapped places
    for (let a = 0; a < before.length; a += 1) {
      for (let b = a + 1; b < before.length; b += 1) {
        const x = rank.get(must(before[a], 'car'));
        const y = rank.get(must(before[b], 'car'));
        if (x !== undefined && y !== undefined && x > y) overtakes += 1;
      }
    }
    if (winner === null && after[0] !== before[0]) leads += 1;
    if (leaderAtLast === null && state.cars.some((c) => (c.lapCount ?? 0) >= laps - 1)) {
      leaderAtLast = must(after[0], 'leader');
    }
    before = after;
    const finished = state.winnerCarId;
    if (finished !== null) {
      winner ??= finished;
      const row = `${title(styleKeyOf(seed, finished))} driver, average place of 11`;
      places.set(row, [...(places.get(row) ?? []), (place += 1)]);
      // the part of the last turn the car did not need
      const past = Math.max(0, fwd(car.cellId));
      const spare = result.moveSpend > 0 ? Math.min(1, past / result.moveSpend) : 0;
      turnsToFinish += must(played.get(finished), 'turns') - spare;
      retire(state);
      before = standings();
    }
  }
  if (state.cars.length > 0) throw new Error('race did not finish');
  return {
    'Overtakes a race': overtakes,
    'Lead changes a race': leads,
    'Slingshots used a race': slingshots,
    'Moves that start in a tow, %': (100 * inTow) / moves,
    'Race length, turns': turnsToFinish / 11,
    'Leader at the start of the last lap wins, %': leaderAtLast === winner ? 100 : 0,
    'Cars that ran dry, %': (100 * dry.size) / 11,
    ...Object.fromEntries([...places].sort().map(([row, of]) => [row, mean(of)]))
  };
}

// Does car 1, driven by the script, win against 3 Normal bots?
function driverWins(ctx: RaceContext, driver: Driver, laps: number, seed: number): boolean {
  const state = createRace(
    ctx,
    Array.from({ length: 4 }, (_item, i) => ({ isBot: true, ownerId: `B${i}` })),
    laps,
    seed
  );
  const me = must(state.cars[0], 'car 1');
  if (driver.setup) {
    resourcesOf(state, ctx.trackIndex).gridSetup(me, driver.setup(me.setup));
  }
  for (let i = 0; i < laps * 1600; i += 1) {
    const action =
      getActiveCar(state) === me
        ? driver.act(ctx, state)
        : decideBotAction(ctx, state, 'normal').action;
    const result = applyAction(ctx, state, action);
    if (!result.ok) throw new Error(`${driver.name}: action refused: ${result.reason}`);
    if (state.winnerCarId !== null) return state.winnerCarId === me.carId;
  }
  throw new Error('race did not finish');
}

// The seeds that put car 1 on each grid slot equally often: with equal pace the slot decides the race.
export function evenSeeds(races: number, cars: number): number[] {
  const perSlot = new Map<number, number>();
  const seeds: number[] = [];
  for (let seed = 1; seeds.length < Math.ceil(races / cars) * cars; seed += 1) {
    const slot = must(gridSlots(seed, cars)[0], 'slot');
    const taken = perSlot.get(slot) ?? 0;
    if (taken >= Math.ceil(races / cars)) continue;
    perSlot.set(slot, taken + 1);
    seeds.push(seed);
  }
  return seeds;
}

export function measure(ctx: RaceContext, laps: number, group: string, size: Size): Samples {
  const samples: Samples = {};
  const add = (row: string, value: number) => (samples[row] ??= []).push(value);
  if (group === 'field') {
    for (const seed of seedsUpTo(size.field)) {
      Object.entries(fieldRace(ctx, laps, seed)).forEach(([row, value]) => add(row, value));
    }
  } else if (group === 'levels') {
    const lineup: BenchPolicy[] = [...LEVELS];
    for (const race of runBench(ctx, { lineup, laps: [laps], seeds: seedsUpTo(size.levels) })
      .results) {
      for (const f of race.finishers) add(`${title(f.policy)} bot, average place of 4`, f.place);
    }
  } else {
    const driver = must(
      DRIVERS.find((d) => d.name === group),
      'driver'
    );
    for (const seed of evenSeeds(size.drivers, 4)) {
      add(`${group} wins, %`, driverWins(ctx, driver, laps, seed) ? 100 : 0);
    }
  }
  return samples;
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

// Two standard errors of the difference, race by race (the same seeds on both sides).
export function compare(a: number[], b: number[]) {
  const diffs = a.map((v, i) => must(b[i], 'the same race on the other side') - v);
  const d = mean(diffs);
  const variance = diffs.reduce((sum, v) => sum + (v - d) ** 2, 0) / Math.max(1, diffs.length - 1);
  const noise = 2 * Math.sqrt(variance / diffs.length);
  return { a: mean(a), b: mean(b), noise, marked: Math.abs(d) > noise + 1e-9 };
}

// `sides`: per version of the code, the samples of each column. Columns in `keys` order, rows in the order they came; a row
// only one version has (a bot driver the other does not know) shows a dash for the other.
export function table(keys: string[], sides: [Samples[], Samples[]]): string {
  const [before, after] = sides;
  const rows = new Set(
    [before, after].flatMap((side) => Object.keys(must(side[0], 'first column')))
  );
  const lines = [`| | ${keys.join(' | ')} |`, `|---|${keys.map(() => '---|').join('')}`];
  for (const row of rows) {
    const cells = keys.map((_key, i) => {
      const old = before[i]?.[row];
      const now = after[i]?.[row];
      if (!old || !now) {
        const only = (values?: number[]) => (values ? mean(values).toFixed(2) : '–');
        return `${only(old)} → ${only(now)}`;
      }
      const c = compare(old, now);
      const fine = Math.max(c.a, c.b) < 10 || (c.noise > 0 && c.noise < 1);
      const digits = row.includes('place') ? 2 : fine ? 1 : 0;
      const text = `${c.a.toFixed(digits)} → ${c.b.toFixed(digits)}`;
      return `${c.marked ? `**${text}**` : text} ±${c.noise.toFixed(digits)}`;
    });
    lines.push(`| ${row} | ${cells.join(' | ')} |`);
  }
  return lines.join('\n');
}

// The result of one run, or of one machine's columns (`--out`), to be joined with the others (`--join`).
export interface Part {
  keys: string[];
  names: [string, string];
  mode: keyof typeof SIZES;
  sides: [Samples[], Samples[]];
}

// The markdown report of the parts, columns in `COLUMNS` order.
export function report(parts: Part[]): string {
  const place = (p: Part) => COLUMNS.findIndex((c) => c.key === p.keys[0]);
  const sorted = [...parts].sort((a, b) => place(a) - place(b));
  const { names, mode } = must(sorted[0], 'a part');
  if (sorted.some((p) => p.mode !== mode || p.names.join() !== names.join())) {
    throw new Error('the parts are not from the same run');
  }
  const keys = sorted.flatMap((p) => p.keys);
  const side = (i: 0 | 1) => sorted.flatMap((p) => p.sides[i]);
  const size = SIZES[mode];
  return [
    `**${names[0]} → ${names[1]}**, ${mode} run. S = small oval, B = big oval, with the laps.`,
    '',
    table(keys, [side(0), side(1)]),
    '',
    `Bold: the difference is larger than the noise (±: two standard errors of the difference, same seeds). About one cell in twenty can be bold by chance.`,
    `Each column: ${size.field} races of 11 Normal bots; bot levels ${size.levels * 4} races; each scripted driver ${size.drivers} races against 3 Normal bots (25% is even).`,
    '',
    ...DRIVERS.map((d) => `- **${d.name}:** ${d.does}.`)
  ].join('\n');
}
