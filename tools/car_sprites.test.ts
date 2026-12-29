import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MAX_CARS } from '../src/game/race/limits';
import { PALETTE } from '../src/game/palette';
import { carColor, carPaint, carSprite } from '../src/game/systems/spawn_system';

/** The opaque colors of an 8-bit PNG (RGBA or palette, not interlaced), each with its share of the picture. */
function colorsOf(path: string): Array<{ rgb: number[]; share: number }> {
  const png = readFileSync(path);
  const chunks: Record<string, Buffer[]> = {};
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    const type = png.toString('latin1', at + 4, at + 8);
    (chunks[type] ??= []).push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const header = chunks.IHDR![0]!;
  const width = header.readUInt32BE(0);
  const [depth, colorType, , , interlace] = header.subarray(8);
  expect([depth, interlace], path).toEqual([8, 0]);
  expect([3, 6], path).toContain(colorType);
  const size = colorType === 6 ? 4 : 1;
  const stride = width * size;
  const data = inflateSync(Buffer.concat(chunks.IDAT!));
  const counts = new Map<string, number>();
  let above = new Uint8Array(stride);
  for (let at = 0; at < data.length; at += stride + 1) {
    const filter = data[at]!;
    const row = Uint8Array.from(data.subarray(at + 1, at + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const a = row[i - size] ?? 0;
      const b = above[i]!;
      const c = above[i - size] ?? 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      row[i]! += [0, a, b, (a + b) >> 1, paeth][filter]!;
    }
    above = row;
    for (let i = 0; i < stride; i += size) {
      const n = row[i]!;
      const rgba =
        colorType === 6
          ? [...row.subarray(i, i + 4)]
          : [...chunks.PLTE![0]!.subarray(n * 3, n * 3 + 3), chunks.tRNS?.[0]?.[n] ?? 255];
      if (rgba[3]! < 250) continue; // a palette picture rounds some opaque colors to 254
      const key = rgba.slice(0, 3).join();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  return [...counts].map(([key, n]) => ({ rgb: key.split(',').map(Number), share: n / total }));
}

/** CIELAB, so that "close" is close to the eye. */
function lab(rgb: number[]): number[] {
  const [r, g, b] = rgb.map((v) =>
    v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4
  ) as [number, number, number];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const hex = (color: string) => [1, 3, 5].map((i) => Number(`0x${color.slice(i, i + 2)}`));
const distance = (a: number[], b: number[]) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]!));
const CARS = Array.from({ length: MAX_CARS }, (_car, i) => i);

function contrast(a: string, b: string): number {
  // the L of CIELAB gives back the relative luminance
  const luminance = (color: string) => {
    const f = (lab(hex(color))[0]! + 16) / 116;
    return f ** 3 > 0.008856 ? f ** 3 : (f - 16 / 116) / 7.787;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('car colors', () => {
  it('leaves no car dark on the asphalt: its color or its pattern stands out, 3:1 or more', () => {
    for (const i of CARS) {
      const { sprite, color, pattern } = carPaint(i);
      const best = Math.max(...[color, pattern].map((c) => contrast(c, PALETTE.asphalt)));
      expect(best, sprite).toBeGreaterThanOrEqual(3);
    }
  });

  it('gives every car of a full grid its own color and picture', () => {
    expect(new Set(CARS.map(carColor)).size).toBe(MAX_CARS);
    expect(new Set(CARS.map(carSprite)).size).toBe(MAX_CARS);
  });

  it('paints each picture in the two colors of its own car, more than in those of any other', () => {
    for (const i of CARS) {
      const colors = colorsOf(`public/assets/kenney/${carSprite(i)}.png`);
      // how much of the picture has about this color: both have to be there
      const share = (color: string) =>
        colors
          .filter(({ rgb }) => distance(rgb, hex(color)) < 12)
          .reduce((sum, c) => sum + c.share, 0);
      const { color, pattern } = carPaint(i);
      expect(share(color), carSprite(i)).toBeGreaterThan(0.04);
      expect(share(pattern), carSprite(i)).toBeGreaterThan(0.04);
      // the body counts double: a yellow car with black and a black one with yellow are two cars
      const match = (car: number) => 2 * share(carPaint(car).color) + share(carPaint(car).pattern);
      const best = [...CARS].sort((a, b) => match(b) - match(a))[0]!;
      expect(carSprite(best)).toBe(carSprite(i));
    }
  });
});
