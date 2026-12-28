import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MAX_CARS } from '../src/game/race/limits';
import { carColor, carSprite } from '../src/game/systems/spawn_system';

/** The most frequent opaque color of an 8-bit PNG (RGBA or palette, not interlaced): a car's body. */
function mainColor(path: string): number[] {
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
      if (rgba[3] !== 255) continue;
      const key = rgba.slice(0, 3).join();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const [top] = [...counts].sort((x, y) => y[1] - x[1])[0]!;
  return top.split(',').map(Number);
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

describe('car colors', () => {
  it('gives every car of a full grid its own color and picture', () => {
    expect(new Set(CARS.map(carColor)).size).toBe(MAX_CARS);
    expect(new Set(CARS.map(carSprite)).size).toBe(MAX_CARS);
  });

  it('paints each picture in its own car color, closer to it than to any other car color', () => {
    for (const i of CARS) {
      const body = mainColor(`public/assets/kenney/${carSprite(i)}.png`);
      const nearest = [...CARS].sort(
        (a, b) => distance(body, hex(carColor(a))) - distance(body, hex(carColor(b)))
      )[0];
      expect(carColor(nearest!), carSprite(i)).toBe(carColor(i));
    }
  });
});
