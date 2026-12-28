import { describe, expect, it } from 'vitest';
import { SIGN_FONT } from '../../ui_font';
import { badgeTexture } from './baked_textures';

// The number badge is a 15-unit texture with a 14-unit disc: a two-digit number (cars 10 and 11) at the one-digit font
// ran over the disc's edge onto the car's windscreen. A fake canvas context records what is drawn.
function bakeBadge(carId: number) {
  const calls: { text: string; font: string; maxWidth: number | undefined }[] = [];
  const ctx = {
    font: '',
    scale: () => {},
    beginPath: () => {},
    arc: () => {},
    fill: () => {},
    measureText: () => ({ actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 0 }),
    fillText(text: string, _x: number, _y: number, maxWidth?: number) {
      calls.push({ text, font: this.font, maxWidth });
    }
  };
  const scene = {
    textures: {
      exists: () => false,
      createCanvas: () => ({ getContext: () => ctx, refresh: () => {} })
    }
  };
  badgeTexture(scene as never, carId);
  return calls[0]!;
}

describe('badgeTexture', () => {
  it('draws one digit at 11px with no width cap', () => {
    expect(bakeBadge(7)).toEqual({ text: '7', font: `11px ${SIGN_FONT}`, maxWidth: undefined });
  });

  it('draws two digits smaller and capped to fit inside the disc (cars 10 and 11)', () => {
    for (const id of [10, 11]) {
      const call = bakeBadge(id);
      expect(call.text).toBe(String(id));
      expect(call.font).toBe(`9px ${SIGN_FONT}`);
      expect(call.maxWidth).toBeLessThan(14); // the disc is 14 across
    }
  });
});
