// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import small from '../../public/tracks/oval16_3lanes.json';
import { outlookText, showLapsHint } from './laps_hint';

describe('laps hint', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(small)))
    );
  });

  it('names the tires only when there is no stop', () => {
    expect(outlookText({ turns: 41, stops: 0, compound: 'hard' })).toBe(
      'Clear track: about 41 turns, no stop on hard.'
    );
    expect(outlookText({ turns: 49, stops: 1, compound: 'medium' })).toBe(
      'Clear track: about 49 turns, at least 1 stop.'
    );
    expect(outlookText({ turns: 84, stops: 2, compound: 'hard' })).toBe(
      'Clear track: about 84 turns, at least 2 stops.'
    );
  });

  it('follows the field, and says nothing for a lap count the race would not take', async () => {
    const node = document.createElement('p');
    await showLapsHint(node, 'oval16_3lanes', '3');
    expect(node.textContent).toMatch(/^Clear track: about \d+ turns, no stop on soft\.$/);
    for (const laps of ['', '0', '51', '2.5', 'x']) {
      await showLapsHint(node, 'oval16_3lanes', laps);
      expect(node.textContent).toBe('');
    }
  });

  it('keeps the last lap count asked for, however late an earlier one answers', async () => {
    const node = document.createElement('p');
    const first = showLapsHint(node, 'oval16_3lanes', '12');
    const second = showLapsHint(node, 'oval16_3lanes', '1');
    await Promise.all([first, second]);
    expect(node.textContent).toContain('no stop');
  });

  it('stays empty when the track cannot be had, and tries again', async () => {
    const node = document.createElement('p');
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await showLapsHint(node, 'oval16_3lanes', '4');
    expect(node.textContent).toBe('');
    await showLapsHint(node, 'oval16_3lanes', '4');
    expect(node.textContent).not.toBe('');
  });
});
