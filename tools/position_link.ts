// Prints a link that opens the game in a position, ready to play: car 1 (or --player) is the player and on turn, the others are bots.
//
//   npx tsx tools/position_link.ts --cars Z20_L1_00,Z21_L1_00,Z22_L2_00 --budget 3 \
//     --base https://pparadis.github.io/srp-remake/pr-preview/pr-342/
//
// --cars: one cell per car, car 1 first. A car put in its own pit box has had its service.
// Optional: --player (the player's car number, 1), --budget (its move points left), --tow (its
// moves in a row that ended in a tow, 0; 2 opens the slingshot), --lap (laps every car has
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
    player: { type: 'string', default: '1' },
    budget: { type: 'string' },
    tow: { type: 'string', default: '0' },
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
const player = Number(values.player);
if (!cells[player - 1]) throw new Error(`no car ${values.player}`);
if (!isTrackId(values.track)) throw new Error(`no track ${values.track}`);

const ctx = createRaceContext(
  parseTrack(JSON.parse(readFileSync(`public/tracks/${values.track}.json`, 'utf8')))
);
const raceLaps = Number(values.laps);
const state = createRace(
  ctx,
  cells.map((_cell, i) => ({ isBot: i + 1 !== player, ownerId: `P${i + 1}` })),
  raceLaps,
  0
);
// All at once: moving them one by one could land on a car that has yet to move.
state.cars.forEach((car, i) => (car.cellId = cells[i] ?? ''));
state.cars.forEach((car, i) => {
  const refused = editCar(ctx, state, car.carId, {
    cellId: car.cellId,
    lapCount: Number(values.lap),
    ...(i + 1 === player
      ? {
          draftTurns: Number(values.tow),
          ...(values.budget !== undefined ? { budgetLeft: Number(values.budget) } : {})
        }
      : {})
  });
  if (refused) throw new Error(refused);
  if (ctx.trackIndex.pitBoxes.get(car.carId)?.id === car.cellId) car.pitServiced = true;
});
const resources = resourcesOf(state, ctx.trackIndex);
const position = {
  play: true,
  trackId: values.track,
  raceLaps,
  activeCarId: player,
  cars: state.cars.map((car) => ({ ...car, budgetLeft: budgetLeftOf(car, resources) }))
};
const pos = encodeURIComponent(btoa(JSON.stringify(position)));
console.log(`${values.base.replace(/\/*$/, '/')}?sandbox&seed=0&pos=${pos}`);
