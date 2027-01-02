// The four fresh tires put on a car as its pit stop ends (#388): decoration only, gone after 0.8 s.
import type Phaser from 'phaser';
import type { Compound } from '../../constants';
import { textResolution } from '../../hidpi';
import { PALETTE, paint } from '../../palette';
import { UI_FONT } from '../../ui_font';

/** The paint and the word the car card shows for each compound (`.hud-compound`). */
const LOOK: Record<Compound, { color: 'coral' | 'amber' | 'wall'; word: string }> = {
  soft: { color: 'coral', word: 'SOFT' },
  medium: { color: 'amber', word: 'MED' },
  hard: { color: 'wall', word: 'HARD' }
};
const MS = 800;
/** Shares of `MS`: on their way in until the first, fading from the second. */
const SETTLED = 0.4;
const FADING = 0.75;

/** Draws them round the car at `x`, `y` heading `rotation`; destroys itself, or can be destroyed before that. */
export function dropTires(
  scene: Phaser.Scene,
  { x, y }: { x: number; y: number },
  rotation: number,
  compound: Compound
): Phaser.GameObjects.Container {
  const { color, word } = LOOK[compound];
  const tires = [-1, 1].flatMap((side) =>
    [-1, 1].map((end) =>
      scene.add
        .rectangle(side * 11, end * 11, 7, 11, paint(color))
        .setStrokeStyle(1.5, paint('navy'))
    )
  );
  const set = scene.add.container(0, 0, tires).setRotation(rotation);
  const label = scene.add
    .text(0, -28, word, {
      fontFamily: UI_FONT,
      fontSize: '11px',
      fontStyle: 'bold',
      color: PALETTE.navy,
      backgroundColor: PALETTE[color],
      padding: { x: 3, y: 1 },
      resolution: textResolution()
    })
    .setOrigin(0.5);
  // above the car tokens (50, 51)
  const drop = scene.add.container(x, y, [set, label]).setDepth(52);
  const show = (t: number) => {
    const out = 1 - Math.min(1, t / SETTLED);
    set.setScale(1 + out * out);
    drop.setAlpha(t < FADING ? Math.min(1, t / (SETTLED / 2)) : (1 - t) / (1 - FADING));
  };
  show(0);
  const tween = scene.tweens.addCounter({
    from: 0,
    to: 1,
    duration: MS,
    onUpdate: (counter: Phaser.Tweens.Tween) => show(counter.getValue() ?? 0),
    onComplete: () => drop.destroy()
  });
  drop.once('destroy', () => tween.stop());
  return drop;
}
