// The standard race measurements (#371): the same races on two versions of the code, one markdown table.
// `npm run measure -- [before] [after] [--full] [--columns S5,B8] [--out part.json]`; before and after are git refs or checkout
// directories (default: origin/main and this checkout). Each side runs on its own `src/` and tracks; the measuring code and
// its drivers are the ones of this checkout, copied next to them.
// `--join part.json...` prints one report from the files of runs made with `--out`, one or more columns each.
import { execFileSync, fork } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { must } from '../src/game/must';
import { createRaceContext } from '../src/game/race/race_engine';
import type { TrackData } from '../src/game/types/track';
import { COLUMNS, GROUPS, measure, report, SIZES, type Part, type Samples } from './measure_races';

const MEASURING = ['measure.ts', 'measure_races.ts', 'scripted_drivers.ts'];
const here = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);

// A worker plays one job in its snapshot and sends the samples back.
if (args[0] === '--job') {
  const [, column, group, mode] = args;
  const { track, laps } = must(
    COLUMNS.find((c) => c.key === column),
    'column'
  );
  const data = JSON.parse(
    readFileSync(new URL(`../public/tracks/${track}.json`, import.meta.url), 'utf8')
  ) as TrackData;
  const size = SIZES[mode === 'full' ? 'full' : 'quick'];
  must(
    process.send?.bind(process),
    'a parent process'
  )(measure(createRaceContext(data), laps, must(group, 'group'), size));
} else if (args[0] === '--join') {
  console.log(report(args.slice(1).map((f) => JSON.parse(readFileSync(f, 'utf8')) as Part)));
} else {
  await main();
}

// Copies the code of a ref or a checkout next to the measuring code.
function snapshot(source: string, dir: string): string {
  mkdirSync(join(dir, 'tools'), { recursive: true });
  let name = source;
  if (existsSync(join(source, 'src'))) {
    for (const part of ['src', 'public']) {
      cpSync(join(source, part), join(dir, part), { recursive: true });
    }
  } else {
    const git = (...a: string[]) => execFileSync('git', a, { cwd: here, maxBuffer: 1 << 28 });
    const sha = git('rev-parse', '--short', `${source}^{commit}`).toString().trim();
    execFileSync('tar', ['-x', '-C', dir], { input: git('archive', sha, 'src', 'public') });
    name = source.startsWith(sha) ? sha : `${source} (${sha})`;
  }
  for (const file of MEASURING) cpSync(join(here, 'tools', file), join(dir, 'tools', file));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  return name;
}

function play(dir: string, job: string[], signal: AbortSignal): Promise<Samples> {
  return new Promise((resolve, reject) => {
    const child = fork(join(dir, 'tools', 'measure.ts'), ['--job', ...job], { signal });
    child.on('error', reject);
    let samples: Samples | null = null;
    child.on('message', (message) => (samples = message as Samples));
    child.on('exit', (code) =>
      samples ? resolve(samples) : reject(new Error(`${job.join(' ')} failed (${code})`))
    );
  });
}

async function main(): Promise<void> {
  const started = performance.now();
  const mode = args.includes('--full') ? 'full' : 'quick';
  const at = args.indexOf('--columns');
  const keys = at >= 0 ? must(args[at + 1], 'columns').split(',') : COLUMNS.map((c) => c.key);
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? must(args[outAt + 1], 'out file') : null;
  const values = new Set([at, outAt].filter((i) => i >= 0).map((i) => i + 1));
  const refs = args.filter((a, i) => !a.startsWith('--') && !values.has(i));
  const sources = [refs[0] ?? 'origin/main', refs[1] ?? here];
  const tmp = mkdtempSync(join(tmpdir(), 'srp-measure-'));
  // On any way out, a failed job and Ctrl-C too: stop the workers and take the copies away.
  const stop = new AbortController();
  process.on('exit', () => {
    stop.abort();
    rmSync(tmp, { recursive: true, force: true });
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));
  const dirs = [join(tmp, 'before'), join(tmp, 'after')];
  const names = sources.map((s, i) => snapshot(s, must(dirs[i], 'dir')));
  const sides: [Samples[], Samples[]] = [keys.map(() => ({})), keys.map(() => ({}))];
  // each job fills its slot when done; the rows are put back in order after
  const results: Samples[] = [];
  const jobs = dirs.flatMap((dir, side) =>
    keys.flatMap((key, column) => GROUPS.map((group) => ({ dir, side, key, column, group })))
  );
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      const job = must(jobs[i], 'job');
      results[i] = await play(job.dir, [job.key, job.group, mode], stop.signal);
    }
  };
  await Promise.all(Array.from({ length: availableParallelism() }, worker));
  jobs.forEach((job, i) =>
    Object.assign(must(sides[job.side]?.[job.column], 'column'), results[i])
  );
  const after = sources[1] === here ? 'this checkout' : must(names[1], 'name');
  const part: Part = { keys, names: [must(names[0], 'name'), after], mode, sides };
  if (out) writeFileSync(out, JSON.stringify(part));
  console.log(report([part]));
  console.error(`${((performance.now() - started) / 1000).toFixed(0)} s`);
}
