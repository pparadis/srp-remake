// What the golden file (golden.json) records of the rules (#118), shared by the generator (tools/rules_golden.ts) and the
// test that replays it (rules_golden.test.ts).
import {
  applyAction,
  computeTargets,
  getActiveCar,
  type RaceAction,
  type RaceContext,
  type RaceState
} from '../race/race_engine';
import { replayRace, type RaceLog } from '../race/race_log';
import { must } from '../must';

/** One turn: what the active car is offered in a position, and the car after the recorded action. */
export interface GoldenSample {
  name: string;
  state: RaceState;
  /** the active car's offered targets, sorted by cell id */
  targets: [string, unknown][];
  action: RaceAction;
  /** the active car after the action; null when the action was refused */
  after: unknown;
}

/** A whole race: the play order, the grid setups, the stops, the wear, the laps and the finish. */
export interface GoldenRace {
  name: string;
  trackId: string;
  log: RaceLog;
  /** One line per action, see `turnLine`. */
  turns: string[];
  end: RaceState;
}

export interface Golden {
  rulesId: string;
  /** The track of the samples. */
  trackId: string;
  samples: GoldenSample[];
  races: GoldenRace[];
}

/** Plain JSON, as the file stores it (no undefined fields). */
export function plain<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

export function carAfter(state: RaceState, carId: number) {
  const c = must(
    state.cars.find((x) => x.carId === carId),
    'car'
  );
  return {
    cellId: c.cellId,
    lapCount: c.lapCount ?? 0,
    tire: c.tire,
    fuel: c.fuel,
    moveCycle: c.moveCycle,
    draftTurns: c.draftTurns ?? 0,
    slingshots: c.slingshots ?? 0,
    state: c.state
  };
}

export function targetsOf(ctx: RaceContext, state: RaceState): [string, unknown][] {
  return [...computeTargets(ctx, state, getActiveCar(state)).entries()].sort(([a], [b]) =>
    a.localeCompare(b)
  );
}

/** What the rules answer for a sample's position now: its targets, and the car after the recorded action. */
export function replaySample(
  ctx: RaceContext,
  sample: GoldenSample
): Pick<GoldenSample, 'targets' | 'after'> {
  const state = plain(sample.state);
  const targets = targetsOf(ctx, state);
  const carId = getActiveCar(state).carId;
  const result = applyAction(ctx, state, sample.action);
  return plain({ targets, after: result.ok ? carAfter(state, carId) : null });
}

// "3: Z12_L2_00 lap 1 tire 81.4 fuel 70.2 | 1 2 3 @2": the car that played and where it stands now, then the play order
// and whose turn it is (its index).
function turnLine(before: RaceState, after: RaceState): string {
  const { carId } = getActiveCar(before);
  const car = carAfter(after, carId);
  const { order, index } = after.turn;
  return `${carId}: ${car.cellId} lap ${car.lapCount} tire ${car.tire} fuel ${car.fuel} | ${order.join(' ')} @${index}`;
}

/** A logged race as the rules play it now. */
export function replayGoldenRace(
  ctx: RaceContext,
  log: RaceLog
): Pick<GoldenRace, 'turns' | 'end'> {
  const states = replayRace(ctx, log);
  const turns = states.slice(1).map((state, i) => turnLine(must(states[i], 'state'), state));
  return plain({ turns, end: must(states.at(-1), 'last state') });
}

/** The recorded entries that `now` answers differently or no longer has; entries that are only new are no change. */
export function changedEntries(recorded: Golden, now: Golden): string[] {
  const answers = new Map([...now.samples, ...now.races].map((e) => [e.name, JSON.stringify(e)]));
  return [...recorded.samples, ...recorded.races]
    .filter((e) => answers.get(e.name) !== JSON.stringify(e))
    .map((e) => e.name);
}
