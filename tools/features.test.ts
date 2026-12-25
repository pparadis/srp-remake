// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES_VERSION } from '../src/game/rules/ids';

// docs/features.md, the catalogue of race rules (#311), against the `[id]` tags in the test titles.
const page = readFileSync('docs/features.md', 'utf8');
const [catalogue = '', history = ''] = page.split('\n## History\n');
const entries = [...catalogue.matchAll(/^- `([a-z0-9-]+)`.*$/gm)];
const ids = entries.map((m) => m[1] ?? '');

// The title of every describe / it / test call (with or without `.each(...)`) in the tracked tests. A call starts its
// line, so a commented-out test does not count.
const CALL =
  /^[ \t]*(?:test\.)?(?:describe|it|test)(?:\.each\([\s\S]*?\))?\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/gm;
const tags = execFileSync('git', ['ls-files', '*.test.ts', '*.spec.ts'], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .flatMap((file) => [...readFileSync(file, 'utf8').matchAll(CALL)])
  // Any bracketed word is a tag, so a misspelled one ([Drafting], [draft_ing]) is reported rather than ignored.
  .flatMap((call) =>
    [...(call[2] ?? '').matchAll(/\[([A-Za-z][^[\]]*)\]/g)].map((m) => m[1] ?? '')
  );

/** A heading's anchor, as GitHub makes it. */
function anchorOf(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, '')
    .replaceAll(' ', '-');
}

describe('feature catalogue', () => {
  it('every id has a tagged test, and every tag is an id', () => {
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !tags.includes(id))).toEqual([]);
    expect(tags.filter((tag) => !ids.includes(tag))).toEqual([]);
  });

  it('every entry links to a doc section that exists', () => {
    const broken = entries.flatMap(([line, id]) => {
      const link = /\]\(([^)#]+)#([^)]+)\)/.exec(line);
      if (!link) return [`${id}: no link`];
      const [, file = '', anchor = ''] = link;
      const headings = readFileSync(join(dirname('docs/features.md'), file), 'utf8').matchAll(
        /^#+ (.+)$/gm
      );
      return [...headings].some((h) => anchorOf(h[1] ?? '') === anchor)
        ? []
        : [`${id}: ${file}#${anchor}`];
    });
    expect(broken).toEqual([]);
  });

  it('the default rules version has a history line', () => {
    expect(history).toContain(`\n- \`${DEFAULT_RULES_VERSION}\` `);
  });
});
