// The standard race measurements (#371): the same races on two versions of the code, one markdown table.
// `npm run measure -- [before] [after] [--full] [--columns S5,B8]`; before and after are git refs or checkout
// directories (default: origin/main and this checkout). Each side runs on its own `src/` and tracks; the measuring code and
// its drivers are the ones of this checkout, copied next to them.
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
import { COLUMNS, GROUPS, measure, SIZES, table, type Samples } from './measure_races';
import { DRIVERS } from './scripted_drivers';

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
    name = source === sha ? sha : `${source} (${sha})`;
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
  const refs = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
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
  const size = SIZES[mode];
  console.log(
    [
      `**${names[0]} → ${sources[1] === here ? 'this checkout' : names[1]}**, ${mode} run. S = small oval, B = big oval, with the laps.`,
      '',
      table(keys, sides),
      '',
      `Bold: the difference is larger than the noise (±: two standard errors of the difference, same seeds). About one cell in twenty can be bold by chance.`,
      `Each column: ${size.field} races of 11 Normal bots; bot levels ${size.levels * 4} races; driving styles ${size.styles * 5}; each scripted driver ${size.drivers} races against 3 Normal bots (25% is even).`,
      '',
      ...DRIVERS.map((d) => `- **${d.name}:** ${d.does}.`)
    ].join('\n')
  );
  console.error(`${((performance.now() - started) / 1000).toFixed(0)} s`);
}
