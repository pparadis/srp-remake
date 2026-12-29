import { describe, expect, it } from 'vitest';
import { PALETTE } from '../../palette';
import { SIGN_FONT } from '../../ui_font';
import { CAR_WIDTH, numberTexture } from './baked_textures';

// A fake canvas context records how the number of a car is drawn.
function bakeNumber(carId: number) {
  const calls: { text: string; font: string; fill: string; maxWidth: number | undefined }[] = [];
  const ctx = {
    font: '',
    fillStyle: '',
    scale: () => {},
    strokeText: () => {},
    measureText: () => ({ actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 0 }),
    fillText(text: string, _x: number, _y: number, maxWidth?: number) {
      calls.push({ text, font: this.font, fill: this.fillStyle, maxWidth });
    }
  };
  const scene = {
    textures: {
      exists: () => false,
      createCanvas: () => ({ getContext: () => ctx, refresh: () => {} })
    }
  };
  numberTexture(scene as never, carId);
  return calls[0]!;
}

describe('numberTexture', () => {
  it('draws one digit large, white on a dark car and navy on a light one', () => {
    const font = `17.5px ${SIGN_FONT}`;
    expect(bakeNumber(2)).toEqual({ text: '2', font, fill: '#ffffff', maxWidth: undefined });
    expect(bakeNumber(7)).toEqual({ text: '7', font, fill: PALETTE.navy, maxWidth: undefined });
  });

  it('keeps two digits (cars 10 and 11) no wider than the car', () => {
    for (const id of [10, 11]) {
      expect(bakeNumber(id)).toMatchObject({ text: String(id), maxWidth: CAR_WIDTH });
    }
  });
});
