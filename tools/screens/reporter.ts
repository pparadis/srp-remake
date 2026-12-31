import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

export interface Found {
  /** The kind of problem and the element: what the list is grouped by. */
  what: string;
  numbers: string;
  picture: string;
}

/**
 * A line per screen and size (ok, or how many problems), then each problem once with the element, its numbers, a
 * picture and the screens that have it.
 */
export default class ScreenReporter implements Reporter {
  private bad = 0;
  private total = 0;
  private readonly found = new Map<string, { first: Found; at: string[] }>();

  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status === 'skipped') return;
    this.total += 1;
    const of = (type: string) =>
      result.annotations.filter((a) => a.type === type).map((a) => a.description ?? '');
    const problems = of('problem').map((text) => JSON.parse(text) as Found);
    const name = `${test.parent.project()?.name} ${test.title}`;
    const seconds = `${Math.round(result.duration / 1000)} s`;
    for (const problem of problems) {
      const entry = this.found.get(problem.what) ?? { first: problem, at: [] };
      this.found.set(problem.what, entry);
      if (!entry.at.includes(name)) entry.at.push(name);
    }
    if (result.status === 'passed') {
      const [picture] = of('picture');
      console.log(`ok       ${name}  ${seconds}  ${picture ? relative(picture) : ''}`);
      return;
    }
    this.bad += 1;
    console.log(`PROBLEM  ${name}  ${seconds}`);
    // a broken run (a timeout, a missing element): said even when problems were measured before it broke
    if (!result.annotations.some((a) => a.type === 'done')) {
      console.log(
        `         did not finish: ${stripVTControlCharacters(result.error?.message ?? '').slice(0, 600)}`
      );
    }
  }

  onError(error: { message?: string }) {
    console.log(error.message);
  }

  onEnd(result: FullResult) {
    if (this.found.size > 0) console.log('\nProblems:');
    for (const [what, { first, at }] of [...this.found].sort(([a], [b]) => a.localeCompare(b))) {
      const more = at.length > 4 ? ` and ${at.length - 4} more` : '';
      console.log(`- ${what}: ${first.numbers}`);
      console.log(`    ${first.picture}`);
      console.log(`    on ${at.slice(0, 4).join(', ')}${more}`);
    }
    const minutes = (result.duration / 60_000).toFixed(1);
    console.log(
      `\n${this.total} checked in ${minutes} min, ${this.bad} with problems. Look at the pictures.`
    );
  }

  printsToStdio() {
    return true;
  }
}

function relative(file: string) {
  return path.relative(process.cwd(), file);
}
