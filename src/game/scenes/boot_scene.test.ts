import { beforeEach, describe, expect, it, vi } from 'vitest';

// Phaser needs a canvas; the boot scene only needs its Scene class and one status number.
vi.mock('phaser', () => ({ default: { Scene: class {}, Scenes: { DESTROYED: 9 } } }));
const { fontsReady } = vi.hoisted(() => ({ fontsReady: vi.fn<() => Promise<void>>() }));
vi.mock('../ui_font', () => ({ fontsReady }));

import { BootScene } from './boot_scene';

describe('BootScene', () => {
  let fontsArrive: () => void;
  const start = vi.fn();
  const boot = () => {
    const scene = new BootScene();
    const settings = { status: 5 };
    Object.assign(scene, { sys: { settings }, scene: { start } });
    scene.create();
    return settings;
  };

  beforeEach(() => {
    start.mockReset();
    fontsReady.mockReturnValue(new Promise((resolve) => (fontsArrive = resolve)));
  });

  it('starts the race only once the fonts are there: the canvas draws a text once', async () => {
    boot();
    await Promise.resolve();
    expect(start).not.toHaveBeenCalled();
    fontsArrive();
    await vi.waitFor(() => expect(start).toHaveBeenCalledWith('RaceScene'));
  });

  it('starts nothing when the player left during the wait', async () => {
    const settings = boot();
    settings.status = 9;
    fontsArrive();
    await new Promise((resolve) => setTimeout(resolve));
    expect(start).not.toHaveBeenCalled();
  });
});
