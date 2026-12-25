import { describe, expect, it } from 'vitest';
import { checkNode, describePostgres, majorsIn, sortOutdated } from './deps_check.mjs';

describe('deps:check runtimes (#315)', () => {
  const index = [
    { version: 'v27.0.0', lts: false },
    { version: 'v26.1.0', lts: 'Lithium' },
    { version: 'v24.9.0', lts: 'Krypton' }
  ];
  const on = (...majors: number[]) => majors.map((major, i) => ({ file: `f${i}`, major }));

  it('reads every major a file names', () => {
    const dockerfile = 'FROM node:24-alpine AS build\nFROM node:22-alpine\n';
    expect(majorsIn('D', dockerfile, /^FROM .*\bnode:(\d+)/gm).map((p) => p.major)).toEqual([
      24, 22
    ]);
  });

  it('counts a newer Node LTS major, not a newer patch or a non-LTS major', () => {
    expect(checkNode(index, on(24), 'v24.1.0').problems).toEqual(['Node 26 LTS is out (on 24)']);
    const current = checkNode(index, on(26), 'v26.0.0');
    expect(current.problems).toEqual([]);
    expect(current.lines[0]).toContain('local v26.0.0, latest 26.x v26.1.0');
  });

  it('reports files that disagree on the Node major', () => {
    expect(checkNode(index, on(26, 24), 'v26.1.0').problems).toEqual([
      'Node versions disagree: f0 26, f1 24'
    ]);
  });

  it('shows the Postgres majors next to the latest one', () => {
    const versions = [{ major: '17' }, { major: '19', current: true }];
    expect(describePostgres(versions, on(17))).toContain('f0 17; latest major 19');
  });
});

const report = (current: string, wanted: string) =>
  JSON.stringify({ typescript: { current, wanted, latest: '7.1.2' } });

describe('deps:check outdated parsing (#315)', () => {
  it('excepts the held typescript of the root only', () => {
    expect(sortOutdated('.', report('6.0.3', '6.0.3')).behind).toEqual([]);
    expect(sortOutdated('.', report('6.0.3', '6.0.3')).excepted[0]).toContain('#306');
    expect(sortOutdated('backend', report('6.0.3', '6.0.3')).behind).toEqual([
      'typescript 6.0.3 -> 7.1.2'
    ]);
  });

  it('drops the exception once typescript-eslint accepts the latest TypeScript', () => {
    const json = report('6.0.3', '6.0.3');
    expect(sortOutdated('.', json, '>=4.8.4 <6.1.0').excepted).toHaveLength(1);
    const lifted = sortOutdated('.', json, '>=4.8.4 <8.0.0');
    expect(lifted.excepted).toEqual([]);
    expect(lifted.behind[0]).toContain('EXPERIMENTAL_backend');
  });

  it('still reports a newer version inside the held range', () => {
    expect(sortOutdated('.', report('6.0.3', '6.0.4')).behind).toHaveLength(1);
  });

  it('reads no output as nothing behind, and an npm error as a failure', () => {
    expect(sortOutdated('.', '')).toEqual({ behind: [], excepted: [] });
    expect(() => sortOutdated('.', '{"error":{"summary":"offline"}}')).toThrow('offline');
  });
});
