// Writes public/tracks/<trackId>.json for every spec in track_specs.ts (#175): npm run gen:tracks
import { readFileSync, writeFileSync } from 'node:fs';
import { parseTrack } from '../src/validation/track_schema';
import { generateTrack, pitCells } from './gen_track';
import { OVAL16, TRACK_SPECS } from './track_specs';

for (const spec of TRACK_SPECS) {
  const file = `public/tracks/${spec.trackId}.json`;
  writeFileSync(file, `${JSON.stringify(generateTrack(spec), null, 2)}\n`, 'utf-8');
  console.log(`Generated: ${file}`);
}

// The older oval keeps its main lanes: only its pit lane is made here.
{
  const file = `public/tracks/${OVAL16.trackId}.json`;
  const old = parseTrack(JSON.parse(readFileSync(file, 'utf8')));
  const pit = new Set(old.cells.filter((c) => c.laneIndex === 0).map((c) => c.id));
  const main = old.cells
    .filter((c) => c.laneIndex !== 0)
    .map((c) => ({ ...c, next: c.next.filter((id) => !pit.has(id)) }));
  const cells = [...main, ...pitCells(OVAL16, main)];
  writeFileSync(file, `${JSON.stringify({ ...old, cells }, null, 2)}\n`, 'utf-8');
  console.log(`Generated: ${file} (pit lane)`);
}
