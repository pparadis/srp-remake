// Turns successive race snapshots into the moments worth a toast or a sound. Phaser-free.
import { resourceLevel } from '../../ui/hud';
import { DRAFT_SLINGSHOT_TURNS } from '../constants';
import type { CarSetup } from '../types/car';
import { loweredTireCap } from './resource_system';

export type FeelEvent =
  | { type: 'move' }
  | { type: 'lap'; lap: number; laps: number; final: boolean }
  | { type: 'low'; resource: 'fuel' }
  /** The local car's tires passed a mark that lowers its limit: from now on a move spends at most `cap` points (#283). */
  | { type: 'worn'; cap: number }
  | { type: 'slingshot' }
  | { type: 'lockup' }
  /** The local car's move ended tucked in behind a car: its next move is in the tow. */
  | { type: 'draft' }
  /** ... twice in a row: a lane change on its next move is free. */
  | { type: 'slingshotReady' }
  | { type: 'turn' }
  | { type: 'finish' };

export interface FeelView {
  /** The local player's car; lap, low-resource, slingshot and turn events are only for it. */
  myCarId: number | null;
  raceLaps: number;
  finished: boolean;
  canControl: boolean;
  cars: Array<{
    carId: number;
    lapCount: number;
    cellId: string;
    tire: number;
    fuel: number;
    setup: CarSetup;
    slingshots?: number;
    draftTurns?: number;
    lockups?: number;
  }>;
}

interface FeelMemory {
  seeded: boolean;
  cells: Map<number, string>;
  laps: number;
  slingshots: number;
  draftTurns: number;
  lockups: number;
  // 0 fine, 1 below 20%, 2 empty
  lowFuel: number;
  tire: number;
  canControl: boolean;
  finished: boolean;
}

export function createFeelMemory(): FeelMemory {
  return {
    seeded: false,
    cells: new Map(),
    laps: 0,
    slingshots: 0,
    draftTurns: 0,
    lockups: 0,
    lowFuel: 0,
    tire: 100,
    canControl: false,
    finished: false
  };
}

function lowFuelLevel(percent: number): number {
  return percent <= 0 ? 2 : resourceLevel('fuel', percent) === 'crit' ? 1 : 0;
}

/**
 * Compares the view with the last one. The first view only seeds the memory, so joining or
 * reloading mid-race never fires a toast or a sound.
 */
export function detectFeel(mem: FeelMemory, view: FeelView): FeelEvent[] {
  const events: FeelEvent[] = [];
  const mine = view.cars.find((car) => car.carId === view.myCarId);
  const lowFuel = lowFuelLevel(mine?.fuel ?? 100);
  const tireCap = mine ? loweredTireCap(mem.tire, mine) : null;
  const laps = mine?.lapCount ?? 0;
  const slingshots = mine?.slingshots ?? 0;
  const draftTurns = mine?.draftTurns ?? 0;
  const lockups = mine?.lockups ?? 0;

  if (mem.seeded) {
    if (view.cars.some((car) => mem.cells.get(car.carId) !== car.cellId)) {
      events.push({ type: 'move' });
    }
    // Crossing the line starts lap laps+1. The first crossing of a car that began behind the line
    // (-1 to 0) is silent, and so is the one that ends the race (the finish event covers it).
    if (mine && laps > mem.laps && laps >= 1 && !view.finished) {
      events.push({
        type: 'lap',
        lap: laps + 1,
        laps: view.raceLaps,
        final: laps + 1 === view.raceLaps
      });
    }
    if (mine && slingshots > mem.slingshots) events.push({ type: 'slingshot' });
    if (mine && lockups > mem.lockups) events.push({ type: 'lockup' });
    // once per stint in the tow: entering it, and the run reaching what opens the slingshot
    if (mine && draftTurns >= 1 && mem.draftTurns < 1) events.push({ type: 'draft' });
    if (mine && draftTurns >= DRAFT_SLINGSHOT_TURNS && mem.draftTurns < DRAFT_SLINGSHOT_TURNS) {
      events.push({ type: 'slingshotReady' });
    }
    if (tireCap !== null) events.push({ type: 'worn', cap: tireCap });
    if (lowFuel > mem.lowFuel) events.push({ type: 'low', resource: 'fuel' });
    if (view.canControl && !mem.canControl) events.push({ type: 'turn' });
    if (view.finished && !mem.finished) events.push({ type: 'finish' });
  }

  mem.seeded = true;
  mem.cells = new Map(view.cars.map((car) => [car.carId, car.cellId]));
  mem.laps = laps;
  mem.slingshots = slingshots;
  mem.draftTurns = draftTurns;
  mem.lockups = lockups;
  mem.lowFuel = lowFuel;
  mem.tire = mine?.tire ?? 100;
  mem.canControl = view.canControl;
  mem.finished = view.finished;
  return events;
}
