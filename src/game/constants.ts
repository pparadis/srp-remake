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
export const REG_RACE_OPTIONS = 'raceOptions';
/** URL / `localStorage` key: selected track id. */
export const REG_TRACK_ID = 'trackId';
/** URL key: per-race seed for bots and the grid (0 = neutral). */
export const REG_SEED = 'seed';
/** URL key: activates the in-race sandbox edit panel. */
export const REG_SANDBOX = 'sandbox';
/** URL key: serialised position for the sandbox "Load position" feature. */
export const REG_POSITION = 'position';
/** URL key: enables move-preview animation in the race HUD. */
export const REG_ANIMATE = 'animate';
export const REG_RACE_BEGINS = 'raceBegins';
/** URL / session key: a season race's driver names, styles and reversed-grid slot (`SeasonCars`). Absent outside a season (#273). */
export const REG_SEASON_CARS = 'seasonCars';
/** Lane index for the pit lane (all pit cells share laneIndex 0). */
export const PIT_LANE = 0;
/** Lane indices of the three main racing lanes (inner = 1, middle = 2, outer = 3). */
export const MAIN_LANES = [1, 2, 3] as const;
/**
 * Pit speed limit (#332): the most cells a car drives along the pit lane in one turn. The pit lane of every track is a
 * multiple of this plus one cells long, so that with a clear lane every box costs the same number of turns
 * (`validateTrack` checks it).
 */
export const PIT_SPEED = 5;
/**
 * Joining the track from the pit lane (#332): the move that reaches the pit exit carries on along lane 1, up to as many
 * cells as this has prices. The car is still accelerating, so each cell costs one point more than the one before.
 */
export const PIT_JOIN_PRICES = [1, 3, 6] as const;
/** Inner-most main racing lane (closest to pit exit). */
export const INNER_MAIN_LANE = MAIN_LANES[0];
/** Middle main racing lane. */
export const MIDDLE_MAIN_LANE = MAIN_LANES[1];
/** Outer main racing lane. */
export const OUTER_MAIN_LANE = MAIN_LANES[2];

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
/**
 * Worn tires (#283): below each tire percentage a move spends at most `cap` points, on every compound; empty tires are
 * `zeroResourceMax`. The most worn mark first. The five-turn budget stays as it is: a car that crosses a mark late in a
 * cycle must keep points for a move.
 */
export const WORN_TIRES = [
  { below: 10, cap: 5 },
  { below: 17, cap: 6 },
  { below: 25, cap: 7 }
] as const;
/** Pit-stop setup limits enforced by `resource_system.ts`. */
export const SETUP_LIMITS = {
  psi: { min: 15, max: 35 }
} as const;
/**
 * The move cycle: `moves` turns share one budget of move points.
 * A car's own budget comes from its tires, wing and tank (`cycleBudget` in `resource_system.ts`); no car has exactly
 * `budget`, which is only the default for callers that name none (`getRemainingBudget`, the sandbox).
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

/** Fuel (percent of a tank) per cell at the normal pace, on every track and in every lane: a full tank is 250 cells (#297). */
export const FUEL_PER_CELL = 0.4;
/** A cell where the lane turns this many degrees wears the tires twice as much as a straight one (`bend_wear.ts`, #297). */
export const BEND_DEGREES = 20;
/**
 * A corner is a run of lane-1 cells that wear the tires at least this much (#267): they turn `BEND_DEGREES` or more. The
 * small oval has two of 5 cells; the big oval's bends turn less a cell, so it has none.
 */
export const CORNER_BEND_FACTOR = 2;
/** Cells of extra tire wear for each lap position a move gains past a corner it ran through (#267). */
export const CORNER_WEAR_CELLS = 6;
/** The three tire compounds, ordered from most durable to least. */
export const COMPOUNDS = ['hard', 'medium', 'soft'] as const;
/** One of the three compound strings. */
export type Compound = (typeof COMPOUNDS)[number];
/**
 * Per-compound resource parameters.
 * - `cap`: maximum move points one move may spend on this compound.
 * - `budget`: the 5-move cycle budget at Medium wing (clamped to `cap × 5`).
 * - `tirePerCell`: tire (percent) a cell on a straight wears at the normal pace; a bend multiplies it (`bend_wear.ts`).
 */
export const COMPOUND_TABLE: Record<
  Compound,
  { cap: number; budget: number; tirePerCell: number }
> = {
  hard: { cap: 8, budget: 36, tirePerCell: 0.3 },
  medium: { cap: 8, budget: 39, tirePerCell: 0.4 },
  soft: { cap: 9, budget: 42, tirePerCell: 0.5 }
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
/** Fuel load above which the cycle budget loses one move point (simulates the grip cost of a heavy tank). */
export const HEAVY_FUEL = 70;
/** Minimum selectable fuel load at setup (setup menu lower bound). */
export const FUEL_LOAD_MIN = 40;
/** Step size for the fuel load in the setup menu. */
export const FUEL_LOAD_STEP = 5;

/**
 * Drafting rule constants (#55, #98).
 * A car ends a move in the slipstream when it lands within `DRAFT_RANGE` cells directly
 * behind another car in its lane. While drafting, the next move applies `DRAFT_FUEL_FACTOR`
 * and `DRAFT_TIRE_FACTOR` to wear. After `DRAFT_SLINGSHOT_TURNS` consecutive drafted moves
 * a lane change is a slingshot (#345), whether the car it followed is still there or not. Playing one uses it up.
 */
export const DRAFT_RANGE = 2;
/** Fuel wear multiplier while in a tow (< 1 = cheaper). */
export const DRAFT_FUEL_FACTOR = 0.8;
/** Tire wear multiplier while in a tow (< 1 = cheaper). */
export const DRAFT_TIRE_FACTOR = 0.9;
/** Consecutive tow turns needed to unlock the slingshot lane-change. */
export const DRAFT_SLINGSHOT_TURNS = 2;
/** Move points a slingshot into the next lane saves: the lane change itself, and one cell more. */
export const SLINGSHOT_POINTS = 2;

/**
 * Tire (percent) a squeeze, "push past" on screen, costs per car passed, on top of the wear of its cells (#331,
 * `computeSqueezeTargets`; see `docs/movement-spec.md`).
 */
export const SQUEEZE_TIRE_PER_CAR = 7;

// The push option (#271): the lock-up odds of 1 or 2 points over the move cap, in percent, plus PUSH_WORN_STEP for each
// full PUSH_TIRE_STEP of tire below PUSH_TIRE_FROM. A lock-up stops LOCKUP_SHORT cells short and costs LOCKUP_TIRE tire.
export const PUSH_BASE: Readonly<Record<number, number>> = { 1: 10, 2: 25 };
export const PUSH_TIRE_FROM = 50;
export const PUSH_TIRE_STEP = 10;
export const PUSH_WORN_STEP = 10;
// Added when the cell the push aims at is in a bend.
export const PUSH_BEND_STEP = 15;
export const LOCKUP_SHORT = 3;
export const LOCKUP_TIRE = 3;
