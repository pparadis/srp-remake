import { describe, expect, it } from 'vitest';
import { paint, PALETTE } from './palette';
import { SIGN_FONT, UI_FONT } from './ui_font';
import css from '../style.css?raw';

function property(name: string): string | undefined {
  return new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm').exec(css)?.[1];
}

/** WCAG relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number(`0x${hex.slice(i, i + 2)}`) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('the palette (#348)', () => {
  it('is the same on the canvas and in style.css', () => {
    for (const [name, value] of Object.entries(PALETTE)) expect(property(name), name).toBe(value);
    expect(property('font-ui')).toBe(UI_FONT);
    expect(property('font-sign')).toBe(SIGN_FONT);
  });

  it('gives Phaser the number of a paint', () => {
    expect(paint('navy')).toBe(0x14213d);
  });

  it('keeps every text pair readable (WCAG 4.5:1)', () => {
    const pairs: Array<[string, string]> = [
      ['navy', 'sky'],
      ['navy', 'wall'],
      ['slate', 'wall'],
      ['red-text', 'wall'],
      ['wall', 'red'],
      ['navy', 'amber'],
      ['navy', 'coral'],
      ['wall', 'navy'],
      ['fog', 'navy'],
      ['wall', 'navy-raised'],
      ['fog', 'navy-raised'],
      ['sky', 'navy'],
      ['amber', 'navy'],
      ['amber', 'navy-raised'],
      ['coral', 'navy'],
      ['navy', 'lane-pit'], // the price on the pit marker
      ['wall', 'grass'],
      ['wall', 'grass-mown']
    ];
    for (const [text, ground] of pairs) {
      const ratio = contrast(property(text) ?? '', property(ground) ?? '');
      expect(ratio, `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps every target marker clear of the asphalt it lies on (3:1)', () => {
    for (const marker of ['wall', 'amber', 'coral', 'lane-pit', 'sky'] as const) {
      expect(contrast(PALETTE[marker], PALETTE.asphalt), marker).toBeGreaterThanOrEqual(3);
    }
  });
});
