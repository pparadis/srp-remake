/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import small from '../../public/tracks/oval16_3lanes.json';
import big from '../../public/tracks/oval32_3lanes.json';
import type { TrackData } from '../game/types/track';
import { showTrackPicture, trackPicture } from './track_picture';

afterEach(() => vi.unstubAllGlobals());

describe('trackPicture', () => {
  it.each([small, big])('$trackId: covers every cell, with 11 numbered boxes', (json) => {
    const track = json as unknown as TrackData;
    const svg = trackPicture(track);
    const [x, y, w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number) as [
      number,
      number,
      number,
      number
    ];
    for (const { pos } of track.cells) {
      expect(pos.x > x && pos.x < x + w && pos.y > y && pos.y < y + h).toBe(true);
    }
    expect([...svg.querySelectorAll('text')].map((t) => t.textContent)).toEqual(
      Array.from({ length: 11 }, (_n, i) => String(i + 1))
    );
    expect(svg.innerHTML).not.toContain('NaN');
  });
});

describe('showTrackPicture', () => {
  const answers = () => {
    const waiting = new Map<string, (json: unknown) => void>();
    const fetch = vi.fn(
      (url: string) =>
        new Promise((resolve) => {
          waiting.set(url, (json) => resolve({ json: async () => json }));
        })
    );
    vi.stubGlobal('fetch', fetch);
    return {
      fetch,
      answer: (id: string, json: unknown) => waiting.get(`/tracks/${id}.json`)!(json)
    };
  };

  it('shows the track picked last, whichever answer comes first, and asks once for each', async () => {
    const root = document.createElement('div');
    const { fetch, answer } = answers();
    const first = showTrackPicture(root, 'oval16_3lanes');
    void showTrackPicture(root, 'oval16_3lanes');
    const second = showTrackPicture(root, 'oval32_3lanes');
    expect(fetch).toHaveBeenCalledTimes(2);
    answer('oval32_3lanes', big);
    await second;
    const shown = root.querySelector('svg');
    answer('oval16_3lanes', small);
    await first;
    expect(root.querySelector('svg')).toBe(shown);
    expect(root.getAttribute('aria-label')).toBe('The track: Big oval');
  });

  it('shows nothing when the track cannot be read, and asks again the next time', async () => {
    const root = document.createElement('div');
    const fetch = vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')));
    vi.stubGlobal('fetch', fetch);
    await showTrackPicture(root, 'oval16_3lanes');
    await showTrackPicture(root, 'oval16_3lanes');
    expect(root.childElementCount).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
