import { afterEach, describe, expect, it, vi } from 'vitest';
import css from '../style.css?raw';
import indexHtml from '../../index.html?raw';
import { fontsReady } from './ui_font';

it('style.css and index.html name the font files that exist', () => {
  const files = Object.keys(import.meta.glob('../../public/fonts/*.woff2'))
    .map((path) => path.replace('../../public', ''))
    .sort();
  const named = (text: string) => [...text.matchAll(/\/fonts\/[^'")]+/g)].map((m) => m[0]).sort();
  expect(files).toHaveLength(2);
  expect(named(css)).toEqual(files);
  expect(named(indexHtml)).toEqual(files);
});

describe('fontsReady', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'fonts');
    vi.useRealTimers();
  });

  const withFonts = (load: (font: string) => Promise<unknown>) =>
    Object.defineProperty(document, 'fonts', { value: { load }, configurable: true });

  it('waits for both typefaces, and a failed download does not stop the race', async () => {
    const asked: string[] = [];
    withFonts(async (font) => {
      asked.push(font);
      if (font.includes('Bungee')) throw new Error('404');
    });
    await fontsReady();
    expect(asked).toHaveLength(2);
    expect(asked.join()).toContain('Sofia Sans Semi Condensed');
  });

  it('gives up after the wait when a font never comes', async () => {
    vi.useFakeTimers();
    withFonts(() => new Promise(() => {}));
    let ready = false;
    void fontsReady(3000).then(() => (ready = true));
    await vi.advanceTimersByTimeAsync(2900);
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(ready).toBe(true);
  });
});
