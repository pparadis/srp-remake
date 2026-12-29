// The tire, fuel and move-size rules (#148), the only copy of the math: the engine, the bots, the strategy readouts and
// the HUD reach it through `resourcesOf(state, trackIndex)`.
import {
  COMPOUND_TABLE,
  COMPOUNDS,
  FUEL_LOAD_MIN,
  FUEL_LOAD_STEP,
  FUEL_PER_CELL,
  HEAVY_FUEL,
  MOVE_BUDGET,
  MOVE_CYCLE,
  MOVE_FACTOR,
  NORMAL_MOVE_POINTS,
  SETUP_LIMITS,
  WING_EFFECTS,
  WING_LEVELS,
  WORN_TIRES
} from '../constants';
import type { RaceScale, ResourceRules, Wearing } from '../rules/resource_rules';
import type { CarSetup } from '../types/car';
import { laneWearPerProgress, type LaneWear } from './bend_wear';
import type { TrackIndex } from './track_index';

/** The wear multipliers of a move that spends `points` move points. */
export function moveFactor(points: number): { fuel: number; tire: number } {
  if (points < NORMAL_MOVE_POINTS) return MOVE_FACTOR.conservative;
  return points === NORMAL_MOVE_POINTS ? MOVE_FACTOR.normal : MOVE_FACTOR.high;
}

/** Wear is priced to 0.1: whole numbers would swallow a 15% factor. */
export function roundWear(amount: number): number {
  return Math.round(amount * 10) / 10;
}

export function fuelLoadOf(setup: Pick<CarSetup, 'fuelLoad'>): number {
  return setup.fuelLoad ?? 100;
}

/** The fuel a race of 8s needs, rounded up to a grid step and kept inside what the grid allows. */
export function recommendedFuel(race: RaceScale): number {
  const need = race.raceLaps * race.spineLen * FUEL_PER_CELL;
  const stepped = Math.ceil(need / FUEL_LOAD_STEP) * FUEL_LOAD_STEP;
  return Math.max(FUEL_LOAD_MIN, Math.min(100, stepped));
}

/** Heavy: the car holds enough fuel to cost a point of pace. */
export function isHeavy(car: { fuel: number }): boolean {
  return car.fuel > HEAVY_FUEL;
}

/** The most a move may spend on tires this worn (#283), or null at 25% and more. */
export function wornTireCap(tire: number): number | null {
  if (tire <= 0) return MOVE_BUDGET.zeroResourceMax;
  return WORN_TIRES.find((mark) => tire < mark.below)?.cap ?? null;
}

/** The most move points one move of this car may spend. */
function moveCapOf(car: Wearing): number {
  if (car.fuel === 0) return MOVE_BUDGET.zeroResourceMax;
  return Math.min(COMPOUND_TABLE[car.setup.compound].cap, wornTireCap(car.tire) ?? Infinity);
}

/** The car's limit when its tires wearing down from `tireBefore` lowered it, else null (an empty tank can be the limit). */
export function loweredTireCap(tireBefore: number, car: Wearing): number | null {
  const cap = moveCapOf(car);
  return cap < moveCapOf({ ...car, tire: tireBefore }) ? cap : null;
}

function isValidFuelLoad(fuelLoad: number | undefined): boolean {
  return (
    fuelLoad === undefined ||
    (Number.isInteger(fuelLoad) &&
      fuelLoad >= FUEL_LOAD_MIN &&
      fuelLoad <= 100 &&
      fuelLoad % FUEL_LOAD_STEP === 0)
  );
}

// One rules object per track, so a caller can key a cache on it (the bots' setup search does).
const rulesByTrack = new WeakMap<TrackIndex, ResourceRules>();

/** The tire, fuel and move-size rules of a race. They are the same at any length (#297). */
export function resourcesOf(_state: { raceLaps: number }, trackIndex: TrackIndex): ResourceRules {
  let rules = rulesByTrack.get(trackIndex);
  if (!rules) rulesByTrack.set(trackIndex, (rules = makeRules(laneWearPerProgress(trackIndex))));
  return rules;
}

function makeRules(laneWear: LaneWear): ResourceRules {
  const rules: ResourceRules = {
    isValidSetup(setup) {
      const { psi } = SETUP_LIMITS;
      const psiOk = [setup.psi.fl, setup.psi.fr, setup.psi.rl, setup.psi.rr].every(
        (v) => Number.isInteger(v) && v >= psi.min && v <= psi.max
      );
      return (
        COMPOUNDS.includes(setup.compound) &&
        WING_LEVELS.includes(setup.wing) &&
        isValidFuelLoad(setup.fuelLoad) &&
        psiOk
      );
    },
    moveCap: moveCapOf,
    wornTires: WORN_TIRES,
    cycleBudget(car) {
      const { cap, budget } = COMPOUND_TABLE[car.setup.compound];
      const pace = budget + WING_EFFECTS[car.setup.wing].pace - (isHeavy(car) ? 1 : 0);
      return Math.min(pace, cap * MOVE_CYCLE.moves);
    },
    wearRates(setup) {
      return {
        tireRate: COMPOUND_TABLE[setup.compound].tirePerCell,
        fuelRate: FUEL_PER_CELL,
        setup
      };
    },
    sizeFactor: moveFactor,
    gridSetup(car, setup) {
      car.setup = structuredClone(setup);
      car.fuel = fuelLoadOf(setup);
    },
    pitService(car, setup) {
      if (setup) car.setup = setup;
      car.tire = 100;
      car.fuel = Math.max(car.fuel, fuelLoadOf(car.setup));
    },
    laneWear
  };
  return rules;
}
