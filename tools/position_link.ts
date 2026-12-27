// Prints a link that opens the game in a position, ready to play: car 1 is the player and on turn, the others are bots.
//
//   npx tsx tools/position_link.ts --cars Z27_L1_00,Z28_L1_00,Z29_L2_00 --budget 3 \
//     --base https://pparadis.github.io/srp-remake/pr-preview/pr-342/
//
// --cars: one cell per car, car 1 first. Optional: --budget (car 1's move points left), --lap (laps every car has
// completed, 1), --laps (race length, 5), --track (oval16_3lanes), --base (the live game). To edit the position first,
// press E on the page.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { MAX_CARS } from '../src/game/race/limits';
import { createRace, createRaceContext } from '../src/game/race/race_engine';
import { budgetLeftOf, editCar } from '../src/game/race/sandbox';
import { resourcesOf } from '../src/game/systems/resource_system';
import { isTrackId } from '../src/game/track_ids';
import { parseTrack } from '../src/validation/track_schema';

const { values } = parseArgs({
  options: {
    cars: { type: 'string' },
    budget: { type: 'string' },
    lap: { type: 'string', default: '1' },
    laps: { type: 'string', default: '5' },
    track: { type: 'string', default: 'oval16_3lanes' },
    base: { type: 'string', default: 'https://pparadis.github.io/srp-remake/' }
  }
});
const cells = values.cars?.split(',') ?? [];
if (cells.length < 1 || cells.length > MAX_CARS) {
  throw new Error(`--cars takes 1 to ${MAX_CARS} cells`);
}
if (new Set(cells).size !== cells.length) throw new Error('two cars on one cell');
if (!isTrackId(values.track)) throw new Error(`no track ${values.track}`);

const ctx = createRaceContext(
  parseTrack(JSON.parse(readFileSync(`public/tracks/${values.track}.json`, 'utf8')))
);
const raceLaps = Number(values.laps);
const state = createRace(
  ctx,
  cells.map((_cell, i) => ({ isBot: i > 0, ownerId: `P${i + 1}` })),
  raceLaps,
  0
);
// All at once: moving them one by one could land on a car that has yet to move.
state.cars.forEach((car, i) => (car.cellId = cells[i] ?? ''));
state.cars.forEach((car, i) => {
  const refused = editCar(ctx, state, car.carId, {
    cellId: car.cellId,
    lapCount: Number(values.lap),
    ...(i === 0 && values.budget !== undefined ? { budgetLeft: Number(values.budget) } : {})
  });
  if (refused) throw new Error(refused);
});
const resources = resourcesOf(state, ctx.trackIndex);
const position = {
  play: true,
  trackId: values.track,
  raceLaps,
  activeCarId: 1,
  cars: state.cars.map((car) => ({ ...car, budgetLeft: budgetLeftOf(car, resources) }))
};
const pos = encodeURIComponent(btoa(JSON.stringify(position)));
console.log(`${values.base.replace(/\/*$/, '/')}?sandbox&seed=0&pos=${pos}`);
