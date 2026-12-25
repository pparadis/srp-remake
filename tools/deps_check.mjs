// `npm run deps:check` (#315): is every direct dependency installed as locked, on its latest version and without advisory?
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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

function main() {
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
  console.log(`\ndeps:check: ${problems.length === 0 ? 'all up to date' : problems.join('; ')}`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
