// What a race of some length means, for the race setup (#297): one Normal bot drives it alone through the engine, so
// the numbers are the game's own, with nothing to keep in step when a rule or a bot changes.
import type { Compound } from '../constants';
import { must } from '../must';
import type { TrackData } from '../types/track';
import { applyAction, createRace, createRaceContext, decideBotAction } from './race_engine';

export interface RaceOutlook {
  turns: number;
  stops: number;
  /** The tires the race starts on (the suggested setup). */
  compound: Compound;
}

/** How long it drives before it lets the page answer a key press. */
const SLICE_MS = 12;

/** Null when `wanted` says nobody waits for the answer any more. */
export async function raceOutlook(
  track: TrackData,
  raceLaps: number,
  wanted: () => boolean = () => true
): Promise<RaceOutlook | null> {
  const ctx = createRaceContext(track);
  const state = createRace(ctx, [{ isBot: true, ownerId: 'outlook' }], raceLaps);
  const { compound } = must(state.cars[0], 'car').setup;
  let turns = 0;
  let stops = 0;
  let since = performance.now();
  while (state.winnerCarId === null) {
    const { action } = decideBotAction(ctx, state);
    // a bot that cannot move would loop for good
    if (!applyAction(ctx, state, action).ok) throw new Error('The outlook race is stuck.');
    turns += 1;
    if (action.type === 'pit') stops += 1;
    if (performance.now() - since < SLICE_MS) continue;
    await new Promise((resolve) => setTimeout(resolve));
    if (!wanted()) return null;
    since = performance.now();
  }
  return { turns, stops, compound };
}
