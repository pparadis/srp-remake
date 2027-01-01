import { afterEach, describe, expect, it, vi } from 'vitest';

// Phaser needs a canvas; the refit for the panel only needs the scene's class.
vi.mock('phaser', () => ({ default: { Scene: class {}, Scenes: { Events: {} } } }));

import { placeInfieldPanel } from '../../ui/layout';
import { RaceScene } from './race_scene';
import { trackBottom, type Fit } from './rendering/camera_view';

const listening = new AbortController();

// A tablet held upright, with a track that reaches down to where a low panel stands.
function boot() {
  const hud = document.body.appendChild(document.createElement('div'));
  hud.id = 'hud';
  const panel = hud.appendChild(document.createElement('div'));
  panel.className = 'hud-infield';
  const line = panel.appendChild(document.createElement('div'));
  // the panel stands on the bottom of the board, so more lines push its top up
  const lines = (height: number) => {
    const rect = () => new DOMRect(0, 1000 - height, 80, height);
    panel.getBoundingClientRect = rect;
    line.getBoundingClientRect = rect;
  };
  // hud.ts places the panel for every snapshot
  window.addEventListener('srp:hud', () => placeInfieldPanel(hud), { signal: listening.signal });
  const camera = { setZoom: vi.fn(), centerOn: vi.fn(), preRender: vi.fn() };
  const scene = new RaceScene();
  Object.assign(scene, {
    track: { cells: [{ pos: { x: 0, y: 0 } }, { pos: { x: 1000, y: 1000 } }] },
    scale: { width: 768, height: 1000 },
    game: { canvas: { getBoundingClientRect: () => new DOMRect(0, 0, 768, 1000) } },
    cameras: { main: camera },
    // emitHud asks whether cars move by themselves here
    registry: { get: () => undefined },
    session: {
      cars: [],
      hudSnapshot: () => ({}),
      selectedTarget: () => null,
      localCar: () => null
    },
    pitBoxesDrawn: '0|undefined',
    // there is no picture of the track to sharpen
    bakeScaleOfTrack: () => 1,
    trackBakedAt: 1,
    // the infield comes from the track's cells, which this track does not have
    writeInfield: () => {
      hud.style.cssText = '--infield-w: 100px; --infield-h: 50px; --infield-kerb: 0px';
    }
  });
  const own = scene as unknown as {
    centerTrack(): void;
    emitHud(): void;
    onHudResized(): void;
    fit: Fit;
  };
  const bottom = () => trackBottom(own.fit);
  const isLow = () => hud.classList.contains('is-low');
  return { own, lines, bottom, isLow };
}

describe('the track under a low panel (#348)', () => {
  afterEach(() => document.body.replaceChildren());

  it.each([
    ['a new snapshot', 'emitHud'],
    ['the turn timer (srp:hud-resized)', 'onHudResized']
  ] as const)('makes room when %s raises the panel, and takes it back', (_case, change) => {
    const { own, lines, bottom, isLow } = boot();
    lines(20);
    own.centerTrack();
    const free = bottom();
    expect([isLow(), free <= 980]).toEqual([false, true]);
    lines(300);
    own[change]();
    expect(isLow()).toBe(true);
    expect(bottom()).toBeLessThanOrEqual(700); // clear of the panel
    lines(20);
    own[change]();
    // it does not stay low at the cost of the track
    expect(isLow()).toBe(false);
    expect(bottom()).toBe(free);
  });
});
