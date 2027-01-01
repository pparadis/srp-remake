import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { TargetMarkers, type TargetMarker } from './target_markers';

// Just enough of a scene: counts what is made, records what is changed.
function fakeScene() {
  const made = { images: 0, texts: 0, canvases: [] as string[], setText: 0 };
  const textures = new Map<string, true>();
  const ctx = new Proxy({}, { get: () => () => undefined, set: () => true });
  const gameObject = () => {
    const o: Record<string, unknown> = { visible: true, texture: { key: '' }, text: '' };
    const chain =
      (f: (...a: unknown[]) => void) =>
      (...a: unknown[]) => (f(...a), o);
    o.setScale = chain(() => undefined);
    o.setDepth = chain(() => undefined);
    o.setOrigin = chain(() => undefined);
    o.setPosition = chain((x, y) => Object.assign(o, { x, y }));
    o.setVisible = chain((v) => (o.visible = v));
    o.setRotation = chain((v) => (o.rotation = v));
    o.style = { color: '' };
    o.setColor = chain((color) => (o.style = { color }));
    o.setTexture = chain((key) => ((o.texture as { key: string }).key = key as string));
    o.setText = chain((t) => {
      made.setText += 1;
      o.text = t;
    });
    return o;
  };
  const scene = {
    add: {
      image: (_x: number, _y: number, key: string) => {
        made.images += 1;
        const o = gameObject();
        (o.texture as { key: string }).key = key;
        return o;
      },
      text: (_x: number, _y: number, _text: string, style: { resolution: number }) => {
        made.texts += 1;
        const o = gameObject();
        o.resolution = style.resolution;
        o.setResolution = (v: number) => (o.resolution = v);
        return o;
      }
    },
    textures: {
      exists: (key: string) => textures.has(key),
      createCanvas: (key: string) => {
        textures.set(key, true);
        made.canvases.push(key);
        return { getContext: () => ctx, refresh: () => undefined };
      }
    }
  };
  return { scene: scene as unknown as Phaser.Scene, made };
}

const marker = (x: number, cost: string, over: Partial<TargetMarker> = {}): TargetMarker => ({
  x,
  y: 5,
  angle: 1,
  shape: 'move',
  tow: false,
  corner: false,
  risk: 'none',
  plusOne: false,
  picked: false,
  cost,
  ...over
});

interface Part {
  visible: boolean;
  rotation: number;
  texture: { key: string };
}
const pool = (markers: TargetMarkers) =>
  (
    markers as unknown as {
      pool: Array<Record<'tow' | 'corner' | 'plate' | 'warning' | 'cost', Part>>;
    }
  ).pool;

describe('TargetMarkers', () => {
  it('reuses its images and texts: a redraw makes nothing and rasterises only a changed cost', () => {
    const { scene, made } = fakeScene();
    const markers = new TargetMarkers(scene);
    markers.show([marker(0, '1'), marker(10, '2')]);
    const first = { images: made.images, texts: made.texts, setText: made.setText };
    expect(first).toEqual({ images: 10, texts: 2, setText: 2 });

    markers.show([marker(1, '1'), marker(11, '3')]);
    expect(made.images).toBe(10);
    expect(made.texts).toBe(2);
    expect(made.setText).toBe(3); // only "2" became "3"
  });

  it('hides what a shorter redraw no longer shows, and everything on clear', () => {
    const { scene } = fakeScene();
    const markers = new TargetMarkers(scene);
    const all = { tow: true, corner: true, risk: 'low', plusOne: true } as const;
    markers.show([marker(0, '1', all), marker(10, '2', all), marker(20, '3', all)]);
    markers.show([marker(0, '1', all)]);
    const shown = () => pool(markers).map((m) => Object.values(m).map((part) => part.visible));
    expect(shown()).toEqual([Array(6).fill(true), Array(6).fill(false), Array(6).fill(false)]);
    markers.clear();
    expect(shown().flat()).not.toContain(true);
  });

  it('shows the streaks of a tow and the "!" of a low resource only on the moves that have them', () => {
    const { scene } = fakeScene();
    const markers = new TargetMarkers(scene);
    markers.show([
      marker(0, '1'),
      marker(10, '2', { tow: true }),
      marker(20, '3', { risk: 'low' }),
      marker(30, '4', { risk: 'empty' })
    ]);
    expect(pool(markers).map((m) => [m.tow.visible, m.warning.visible])).toEqual([
      [false, false],
      [true, false],
      [false, true],
      [false, true]
    ]);
    const plates = pool(markers).map((m) => m.plate.texture.key);
    expect(plates[2]).toBe(plates[0]);
    expect(plates[3]).not.toBe(plates[0]); // empty has a thick rim as well
  });

  it('turns the arrow of a push along the road, and keeps the diamond and the square upright', () => {
    const { scene } = fakeScene();
    const markers = new TargetMarkers(scene);
    markers.show([
      marker(0, '1', { shape: 'push' }),
      marker(10, '1', { shape: 'slingshot', tow: true }),
      marker(20, '1', { shape: 'pit' })
    ]);
    expect(pool(markers).map((m) => m.plate.rotation)).toEqual([1, 0, 0]);
    expect(pool(markers)[1]!.tow.rotation).toBe(1);
  });

  it('draws the prices at the size the board is shown at, those already there too (#383)', () => {
    const { scene } = fakeScene();
    const markers = new TargetMarkers(scene);
    const resolutions = () =>
      pool(markers).map((m) => (m.cost as unknown as { resolution: number }).resolution);
    markers.show([marker(0, '1')]);
    expect(resolutions()).toEqual([1]);
    markers.sharpen(1.75);
    markers.show([marker(0, '1'), marker(10, '2')]);
    expect(resolutions()).toEqual([1.75, 1.75]);
    markers.sharpen(0.7); // a small board: never under the screen's own density
    expect(resolutions()).toEqual([1, 1]);
  });

  it('bakes one texture per distinct marker, not per target', () => {
    const { scene, made } = fakeScene();
    const markers = new TargetMarkers(scene);
    markers.show([marker(0, '1'), marker(10, '1'), marker(20, '1', { picked: true })]);
    markers.show([marker(0, '1')]);
    expect(made.canvases).toHaveLength(6); // tow, corner ring, warning, +1, plain, picked
  });
});
