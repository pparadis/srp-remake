// `npm run deps:check` (#315): is every direct dependency installed as locked, on its latest version and without advisory,
// and is Node on the latest LTS major?
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
// Not a direct dependency: it comes with typescript-eslint, which is the only reason for the range check.
import semver from 'semver';

/** Updates held back on purpose. A newer version inside the package.json range is still reported. */
const EXCEPTIONS = {
  '.': {
    typescript: 'stays on 6.0 for typescript-eslint; tsc is 7.1 (@typescript/native), see #306'
  }
};

/**
 * Splits `npm outdated --json` of one package folder into what is behind and what is excepted. `peerRange` is the
 * TypeScript range the latest typescript-eslint accepts: once it takes the latest, the exception is over.
 */
export function sortOutdated(dir, json, peerRange) {
  const report = JSON.parse(json || '{}');
  if (report.error) throw new Error(`npm outdated failed: ${report.error.summary}`);
  const behind = [];
  const excepted = [];
  for (const [name, { current, wanted, latest }] of Object.entries(report)) {
    const line = `${name} ${current} -> ${latest}`;
    const reason = EXCEPTIONS[dir]?.[name];
    if (reason && peerRange && semver.satisfies(latest, peerRange)) {
      behind.push(
        `${line} (typescript-eslint now accepts it: remove 6.0 and the EXPERIMENTAL_backend setting, #306)`
      );
    } else if (reason && current === wanted) excepted.push(`${line} (${reason})`);
    else behind.push(line);
  }
  return { behind, excepted };
}

/** The majors a file names for one image or setting, e.g. every `FROM node:24-alpine` of a Dockerfile. */
export function majorsIn(file, text, pattern) {
  return [...text.matchAll(pattern)].map((match) => ({ file, major: Number(match[1]) }));
}

function listPlaces(places) {
  return places.map(({ file, major }) => `${file} ${major}`).join(', ');
}

/**
 * Node against nodejs.org's release index. `places` are the majors the repo names, `.nvmrc` first. A newer LTS major
 * or a disagreement is a problem; a newer patch of the same major is only information.
 */
export function checkNode(index, places, local) {
  const major = places[0].major;
  const lts = Math.max(
    ...index.filter((r) => r.lts).map((r) => Number(r.version.slice(1).split('.')[0]))
  );
  const newest = index.find((r) => r.version.startsWith(`v${major}.`))?.version;
  const lines = [
    `on ${major}, latest LTS major ${lts}; local ${local}, latest ${major}.x ${newest}`
  ];
  const problems = [];
  if (lts > major) problems.push(`Node ${lts} LTS is out (on ${major})`);
  if (places.some((place) => place.major !== major)) {
    problems.push(`Node versions disagree: ${listPlaces(places)}`);
  }
  return { lines: [...lines, ...problems], problems };
}

/** Information only: Postgres follows the version Neon runs in production. `versions` is postgresql.org's list. */
export function describePostgres(versions, places) {
  const latest = versions.find((v) => v.current)?.major;
  return `${listPlaces(places)}; latest major ${latest} (information: follows Neon)`;
}

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

function placesIn(files, pattern) {
  return files.flatMap((file) => majorsIn(file, readFileSync(file, 'utf8'), pattern));
}

function workflows() {
  return readdirSync('.github/workflows').map((name) => join('.github/workflows', name));
}

/** Prints the Node and Postgres sections; returns what belongs in the last line. */
async function checkRuntimes() {
  const problems = [];
  console.log('\n== Node');
  try {
    const places = [
      ...placesIn(['.nvmrc'], /^v?(\d+)/g),
      ...placesIn(workflows(), /node-version: *['"]?(\d+)/g),
      ...placesIn(['backend/Dockerfile'], /^FROM .*\bnode:(\d+)/gm)
    ];
    const index = await fetchJson('https://nodejs.org/dist/index.json');
    const node = checkNode(index, places, process.version);
    for (const line of node.lines) console.log(line);
    problems.push(...node.problems);
  } catch (error) {
    console.log(`could not check Node: ${error.message}`);
    problems.push('Node not checked');
  }
  console.log('== Postgres');
  try {
    const places = placesIn(['docker-compose.yml', ...workflows()], /postgres:(\d+)-/g);
    const versions = await fetchJson('https://www.postgresql.org/versions.json');
    console.log(describePostgres(versions, places));
  } catch (error) {
    console.log(`could not check Postgres: ${error.message}`);
  }
  return problems;
}

function npm(dir, ...args) {
  return spawnSync('npm', args, { cwd: dir, encoding: 'utf8' });
}

/** `npm ls` only checks the package.json ranges, so the installed versions are compared with the lock file too. */
function isStale(dir) {
  const read = (file) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const { dependencies, devDependencies } = read('package.json');
  const lock = read('package-lock.json').packages;
  const differs = Object.keys({ ...dependencies, ...devDependencies }).some((name) => {
    const path = `node_modules/${name}/package.json`;
    return (
      !existsSync(join(dir, path)) || read(path).version !== lock[`node_modules/${name}`]?.version
    );
  });
  return differs || npm(dir, 'ls', '--depth=0').status !== 0;
}

async function main() {
  const view = npm('.', 'view', 'typescript-eslint', 'peerDependencies.typescript');
  const peerRange = view.status === 0 ? view.stdout.trim() : '';
  if (!peerRange) {
    console.log('could not read typescript-eslint from the registry: exceptions kept');
  }
  const problems = [];
  for (const [dir, label] of [
    ['.', 'root'],
    ['backend', 'backend']
  ]) {
    console.log(`\n== ${label}: outdated`);
    if (isStale(dir)) {
      const fix = dir === '.' ? 'npm ci' : `npm --prefix ${dir} ci`;
      console.log(`node_modules does not match the lock file: run \`${fix}\``);
      problems.push(`${label} not checked (stale node_modules)`);
    } else {
      try {
        const outdated = npm(dir, 'outdated', '--json').stdout;
        const { behind, excepted } = sortOutdated(dir, outdated, peerRange);
        for (const line of behind) console.log(line);
        for (const line of excepted) console.log(`known exception: ${line}`);
        if (behind.length === 0) console.log('nothing behind');
        else problems.push(`${label} behind: ${behind.join(', ')}`);
      } catch (error) {
        console.log(error.message);
        problems.push(`${label} not checked (npm outdated failed)`);
      }
    }
    console.log(`== ${label}: audit`);
    const audit = npm(dir, 'audit');
    console.log((audit.stdout + audit.stderr).trim());
    if (audit.status !== 0) problems.push(`${label} audit failed (see above)`);
  }
  problems.push(...(await checkRuntimes()));
  const summary = problems.join('; ') || 'npm packages and Node up to date (Postgres follows Neon)';
  console.log(`\ndeps:check: ${summary}`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
