import Phaser from 'phaser';
import { REG_TRACK_ID } from '../constants';
import { DEFAULT_TRACK_ID } from '../track_ids';
import { CAR_SPRITES } from '../systems/spawn_system';
import { fontsReady } from '../ui_font';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('BootScene');
  }

  preload() {
    const assets = `${import.meta.env.BASE_URL}assets/kenney/`;
    for (const key of CAR_SPRITES) this.load.image(key, `${assets}${key}.png`);
    const trackId = this.registry.get(REG_TRACK_ID) ?? DEFAULT_TRACK_ID;
    this.load.json(
      'track',
      `${import.meta.env.BASE_URL}tracks/${encodeURIComponent(trackId)}.json`
    );
  }

  create() {
    // the race scene draws its texts and number badges once, so both fonts must be there first
    void fontsReady().then(() => {
      if (this.sys.settings.status !== Phaser.Scenes.DESTROYED) this.scene.start('RaceScene');
    });
  }
}
