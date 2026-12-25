/**
 * URL / `localStorage` key: total car count in the lobby (`REG_TOTAL_CARS`,
 * `REG_HUMAN_CARS`, `REG_BOT_CARS`). These are the keys used by `main.ts` and
 * `src/ui/` components to read and write lobby settings; they must stay stable.
 */
export const REG_TOTAL_CARS = 'totalCars';
/** @see REG_TOTAL_CARS */
export const REG_HUMAN_CARS = 'humanCars';
/** @see REG_TOTAL_CARS */
export const REG_BOT_CARS = 'botCars';
/** URL / `localStorage` key: lap count for a quick race. */
export const REG_RACE_LAPS = 'raceLaps';
/** URL / `localStorage` key: bot difficulty (`BotLevel`). */
export const REG_BOT_LEVEL = 'botLevel';
/** URL / `localStorage` key: selected track id. */
export const REG_TRACK_ID = 'trackId';
/** URL key: per-race seed for bots and the grid (0 = neutral). */
export const REG_SEED = 'seed';
/** URL key: rules version for a solo race (`?rules=v4`; unknown or retired values fall back to the default). */
export const REG_RULES_VERSION = 'rulesVersion';
/** URL key: activates the in-race sandbox edit panel. */
export const REG_SANDBOX = 'sandbox';
/** URL key: serialised position for the sandbox "Load position" feature. */
export const REG_POSITION = 'position';
/** URL key: enables move-preview animation in the race HUD. */
export const REG_ANIMATE = 'animate';
/** URL / session key: a season race's driver names, styles and reversed-grid slot (`SeasonCars`). Absent outside a season (#273). */
export const REG_SEASON_CARS = 'seasonCars';
/** Lane index for the pit lane (all pit cells share laneIndex 0). */
export const PIT_LANE = 0;
/** Lane indices of the three main racing lanes (inner = 1, middle = 2, outer = 3). */
export const MAIN_LANES = [1, 2, 3] as const;
/** Inner-most main racing lane (closest to pit exit). */
export const INNER_MAIN_LANE = MAIN_LANES[0];
/** Middle main racing lane. */
export const MIDDLE_MAIN_LANE = MAIN_LANES[1];
/** Outer main racing lane. */
export const OUTER_MAIN_LANE = MAIN_LANES[2];

/**
 * Tire and fuel wear rates per move point spent, by compound.
 * Applied by `resource_system.ts`; version-locked from v3 onward.
 */
export const MOVE_RATES = {
  softTire: 0.5,
  hardTire: 0.35,
  fuel: 0.45
} as const;
/**
 * Move-point budget limits per turn.
 * - `baseMax`: the most move points a single move may spend at any compound/wing setting.
 * - `zeroResourceMax`: the cap when a car has run out of fuel or tires
 *   (keeps a boxed-in car able to move to the pit).
 */
export const MOVE_BUDGET = {
  baseMax: 9,
  zeroResourceMax: 4
} as const;
/** Pit-stop setup limits enforced by the pit modal UI and `resource_system.ts`. */
export const SETUP_LIMITS = {
  psi: { min: 15, max: 35 }
} as const;
/**
 * Reference 5-move cycle used to size the cycle budget (Medium wing, hard compound).
 * `moves` and `budget` are the denominator for per-cycle distance planning in `bot_plan.ts`.
 */
export const MOVE_CYCLE = { moves: 5, budget: 40 } as const;
/**
 * The three wing levels available at setup.
 * Low = more pace, more wear. High = less pace, less wear. Medium = neutral baseline.
 */
export const WING_LEVELS = ['low', 'medium', 'high'] as const;
/** One of the three wing level strings. */
export type WingLevel = (typeof WING_LEVELS)[number];
/**
 * Per-wing multipliers and pace bonus applied to the 5-move cycle budget and wear rates.
 * - `pace`: cells added to the cycle budget vs. Medium.
 * - `tire` / `fuel`: multipliers on per-cell wear (Medium = 1.0).
 */
export const WING_EFFECTS: Record<WingLevel, { pace: number; tire: number; fuel: number }> = {
  low: { pace: 1, tire: 1.6, fuel: 1.05 },
  medium: { pace: 0, tire: 1, fuel: 1 },
  high: { pace: -1, tire: 0.8, fuel: 0.9 }
};

/**
 * Target laps per stint used by `resource_system.ts` to size the fuel tank and tire capacity (v3+, #148).
 * A full tank covers `FUEL_MARGIN × STINT_LAPS` laps worth of cells at the normal pace.
 */
export const STINT_LAPS = 6;
/** Safety margin above one stint's fuel; a full tank equals `FUEL_MARGIN × STINT_LAPS` laps. */
export const FUEL_MARGIN = 1.1;
/** The three tire compounds, ordered from most durable to least. */
export const COMPOUNDS = ['hard', 'medium', 'soft'] as const;
/** One of the three compound strings. */
export type Compound = (typeof COMPOUNDS)[number];
/**
 * Per-compound resource parameters.
 * - `cap`: maximum move points one move may spend on this compound.
 * - `budget`: the 5-move cycle budget at Medium wing (clamped to `cap × 5`).
 * - `tireLife`: how many stints (of full capacity) a set lasts at the normal pace.
 */
export const COMPOUND_TABLE: Record<Compound, { cap: number; budget: number; tireLife: number }> = {
  hard: { cap: 8, budget: 36, tireLife: 1.4 },
  medium: { cap: 8, budget: 39, tireLife: 1.0 },
  soft: { cap: 9, budget: 42, tireLife: 0.95 }
};
/**
 * Wear multipliers by move-point spend tier.
 * A move spending ≤7 points is conservative; 8 is normal; 9 is high consumption.
 * Applied on top of compound and wing multipliers in `resource_system.ts`.
 */
export const MOVE_FACTOR = {
  conservative: { fuel: 0.85, tire: 0.9 },
  normal: { fuel: 1, tire: 1 },
  high: { fuel: 1.2, tire: 1.1 }
} as const;
/** Move-point spend that produces the `normal` wear tier (see `MOVE_FACTOR`). */
export const NORMAL_MOVE_POINTS = 8;
/**
 * v6 lane trade-off (#268): tire wear factor for the inner main lane (> 1 = more wear than the reference lane).
 * Each outer lane gets `LANE_PAYBACK` of its extra lap-distance back as a wear reduction per cell.
 */
export const LANE_TIRE_INNER = 1.05;
/** Fraction of a lane's extra lap distance returned as a per-cell wear reduction (v6, `lane_trade_off.ts`). */
export const LANE_PAYBACK = 0.8;
/** Fuel load above which the cycle budget is penalised by one cell (simulates the grip cost of a heavy tank). */
export const HEAVY_FUEL = 70;
/** Minimum selectable fuel load at setup (pit modal lower bound). */
export const FUEL_LOAD_MIN = 40;
/** Step size for the fuel load slider in the pit modal. */
export const FUEL_LOAD_STEP = 5;

/**
 * Drafting rule constants (#55, #98).
 * A car ends a move in the slipstream when it lands within `DRAFT_RANGE` cells directly
 * behind another car in its lane. While drafting, the next move applies `DRAFT_FUEL_FACTOR`
 * and `DRAFT_TIRE_FACTOR` to wear. After `DRAFT_SLINGSHOT_TURNS` consecutive drafted moves
 * the car earns a free lane-change past the leader (no +1 surcharge).
 */
export const DRAFT_RANGE = 2;
/** Fuel wear multiplier while in a tow (< 1 = cheaper). */
export const DRAFT_FUEL_FACTOR = 0.8;
/** Tire wear multiplier while in a tow (< 1 = cheaper). */
export const DRAFT_TIRE_FACTOR = 0.9;
/** Consecutive tow turns needed to unlock the slingshot lane-change. */
export const DRAFT_SLINGSHOT_TURNS = 2;

/**
 * Extra move points charged per car passed when a boxed-in car squeezes through.
 * Only applied when no normal target exists (`computeSqueezeTargets`; see `docs/movement-spec.md`).
 */
export const SQUEEZE_SURCHARGE_PER_CAR = 2;
