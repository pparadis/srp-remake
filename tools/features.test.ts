// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES_ID } from '../src/game/rules/rules_id';

// docs/features.md, the catalogue of race rules (#311), against the `[id]` tags in the test titles.
const page = readFileSync('docs/features.md', 'utf8');
const [catalogue = '', history = ''] = page.split('\n## History\n');
// An entry is a `### `id`` heading and its text, up to the next heading.
const entries = [...catalogue.matchAll(/^### `([a-z0-9-]+)`\n([\s\S]*?)(?=^##|$(?![\s\S]))/gm)].map(
  ([, id = '', text = '']) => ({ id, text })
);
const ids = entries.map((e) => e.id);

const PARTS = [
  'You see',
  'The rule',
  'Why',
  'Works with',
  'In the code',
  'Tests',
  'Gaps and plans',
  'When you change it'
];

// The title of every describe / it / test call (with or without `.each(...)`) in the tracked tests. A call starts its
// line, so a commented-out test does not count.
const CALL =
  /^[ \t]*(?:test\.)?(?:describe|it|test)(?:\.each\([\s\S]*?\))?\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/gm;
const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const tags = tracked
  .filter((file) => /\.(test|spec)\.ts$/.test(file))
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

  it('every entry has all the parts, in order, none empty', () => {
    for (const { id, text } of entries) {
      const found = text.split(/^\*\*([^*\n]+)\.\*\*/m).slice(1);
      expect(
        found.filter((_part, i) => i % 2 === 0),
        id
      ).toEqual(PARTS);
      expect(
        PARTS.filter((_part, i) => !found[2 * i + 1]?.trim()),
        `${id}: empty parts`
      ).toEqual([]);
    }
  });

  it('the overview lists every entry once, in the order of the page', () => {
    const rows = [...catalogue.matchAll(/^\| \[`([a-z0-9-]+)`\]\(#([a-z0-9-]+)\)/gm)];
    expect(rows.map((row) => row[1])).toEqual(ids);
    expect(rows.map((row) => row[2])).toEqual(ids);
  });

  // The rules moved here from the other docs, which link back: a renamed entry or heading breaks one or the other.
  it('every link between the docs, and every picture, exists', () => {
    const docs = tracked.filter((file) => /^docs\/[^/]+\.md$/.test(file));
    const broken = docs.flatMap((doc) =>
      [...readFileSync(doc, 'utf8').matchAll(/\]\((?!https?:)([^)#\s]*)(?:#([^)\s]+))?\)/g)]
        .filter(([, file = '', anchor]) => {
          const target = file ? join('docs', file) : doc;
          if (!existsSync(target)) return true;
          const headings = anchor ? readFileSync(target, 'utf8').matchAll(/^#+ (.+)$/gm) : [];
          return (
            anchor !== undefined && ![...headings].some((h) => anchorOf(h[1] ?? '') === anchor)
          );
        })
        .map((link) => `${doc}: ${link[0]}`)
    );
    expect(broken).toEqual([]);
  });

  it('every code file it names exists', () => {
    const names = new Set(tracked.map((file) => basename(file)));
    const named = [...catalogue.matchAll(/`([\w.]+\.(?:ts|html))`/g)].map((m) => m[1] ?? '');
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name) => !names.has(name))).toEqual([]);
  });

  it('the current rules have a history line', () => {
    expect(history).toContain(`\n- ${RULES_ID}`);
  });
});
