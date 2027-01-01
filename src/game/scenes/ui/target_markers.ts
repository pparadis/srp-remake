import type Phaser from 'phaser';
import { textResolution } from '../../hidpi';
import { UI_FONT } from '../../ui_font';
import { PALETTE } from '../../palette';
import { must } from '../../must';
import {
  bakeFactor,
  cornerTexture,
  markerTexture,
  plusOneTexture,
  towTexture,
  warningTexture,
  type MarkerShape
} from '../rendering/baked_textures';

export interface TargetMarker {
  x: number;
  y: number;
  /** The way the road runs there, in radians (0 = to the right): the streaks and a push's arrow follow it. */
  angle: number;
  shape: MarkerShape;
  /** The move ends in a slipstream. */
  tow: boolean;
  /** The move leaves the tire under 10% or the fuel under 20% (low), or none of one (empty). */
  risk: 'none' | 'low' | 'empty';
  /** The move runs through a whole corner (#267). */
  corner?: boolean;
  /** In reach only thanks to the slingshot. */
  plusOne: boolean;
  /** Picked with a tap: Move here is next. */
  picked: boolean;
  cost: string;
}

interface Marker {
  tow: Phaser.GameObjects.Image;
  /** Made the first time the marker needs it (a race with the option on). */
  corner?: Phaser.GameObjects.Image;
  plate: Phaser.GameObjects.Image;
  warning: Phaser.GameObjects.Image;
  plusOne: Phaser.GameObjects.Image;
  cost: Phaser.GameObjects.Text;
}

/**
 * The markers over the cells a car can reach, each with its price. Redrawn on every turn change and tap, so nothing is
 * made or destroyed there: the markers are pooled Images of baked textures, the prices pooled Texts that rasterise again
 * only when they change. They lie above the move preview and the trails, under the cars.
 */
export class TargetMarkers {
  private readonly pool: Marker[] = [];
  private priceResolution = textResolution();

  private readonly scene: Phaser.Scene;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  /** Shows `markers`; whatever was shown before is hidden or reused. */
  show(markers: readonly TargetMarker[]): void {
    markers.forEach((m, i) => {
      const marker = (this.pool[i] ??= this.make());
      const { tow, plate, warning, plusOne, cost } = marker;
      tow.setPosition(m.x, m.y).setRotation(m.angle).setVisible(m.tow);
      if (m.corner) marker.corner ??= this.image(cornerTexture(this.scene), 10);
      marker.corner?.setPosition(m.x, m.y).setVisible(m.corner === true);

      const key = markerTexture(this.scene, {
        shape: m.shape,
        empty: m.risk === 'empty',
        picked: m.picked
      });
      if (plate.texture.key !== key) plate.setTexture(key);
      // only the arrow turns: a turned diamond would look like the square, and the square like a diamond
      plate
        .setPosition(m.x, m.y)
        .setRotation(m.shape === 'push' ? m.angle : 0)
        .setVisible(true);
      warning.setPosition(m.x, m.y).setVisible(m.risk !== 'none');
      plusOne.setPosition(m.x, m.y).setVisible(m.plusOne);

      const color = m.picked ? '#ffffff' : PALETTE.navy;
      if (cost.style.color !== color) cost.setColor(color);
      if (cost.text !== m.cost) cost.setText(m.cost);
      cost.setPosition(m.x, m.y).setVisible(true);
    });
    for (let i = markers.length; i < this.pool.length; i += 1) {
      for (const part of Object.values(must(this.pool[i], 'marker'))) part.setVisible(false);
    }
  }

  /** The board is shown at `zoom` canvas pixels per unit: a price rasterised at less than that is blurry (#383). */
  sharpen(zoom: number): void {
    this.priceResolution = Math.max(textResolution(), zoom);
    for (const { cost } of this.pool) cost.setResolution(this.priceResolution);
  }

  clear(): void {
    this.show([]);
  }

  private image(key: string, depth: number): Phaser.GameObjects.Image {
    return this.scene.add
      .image(0, 0, key)
      .setScale(1 / bakeFactor())
      .setDepth(depth);
  }

  private make(): Marker {
    const image = (key: string, depth: number) => this.image(key, depth);
    return {
      tow: image(towTexture(this.scene), 10),
      plate: image('__DEFAULT', 11),
      warning: image(warningTexture(this.scene), 47),
      plusOne: image(plusOneTexture(this.scene), 47),
      cost: this.scene.add
        .text(0, 0, '', {
          fontFamily: UI_FONT,
          resolution: this.priceResolution,
          fontSize: '18px',
          color: PALETTE.navy,
          fontStyle: 'bold'
        })
        .setOrigin(0.5, 0.5)
        .setDepth(46)
    };
  }
}
