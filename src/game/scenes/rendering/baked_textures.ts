import type Phaser from 'phaser';
import { renderScale } from '../../hidpi';
import { must } from '../../must';
import { PALETTE } from '../../palette';
import type { CarFrame } from '../../race/race_session';
import { carPaint } from '../../systems/spawn_system';
import { SIGN_FONT } from '../../ui_font';

// Baked on purpose (race-hud guide): what repeats is drawn once into a canvas texture and shown as an Image, with
// plain 2D canvas calls (no WebGL-only feature). Baked at `renderScale()` times 2: the player can pinch to 3x, and a
// texture at 1x would go soft there. Every key carries the factor, so a moved window (other density) bakes anew.
const OVERSAMPLE = 2;

/** Texture pixels per world unit of what `bake*` makes. An Image made from it is shown at `1 / bakeFactor()`. */
export function bakeFactor(): number {
  return renderScale() * OVERSAMPLE;
}

function css(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function bake(
  scene: Phaser.Scene,
  key: string,
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, k: number) => void
): string {
  const k = bakeFactor();
  const full = `${key}@${k}`;
  if (scene.textures.exists(full)) return full;
  const texture = must(
    scene.textures.createCanvas(full, Math.ceil(w * k), Math.ceil(h * k)),
    'canvas texture'
  );
  const ctx = texture.getContext();
  ctx.scale(k, k);
  draw(ctx, k);
  texture.refresh();
  return full;
}

/** What a move costs or is, told by the marker's shape as well as its color. */
export type MarkerShape =
  /** an ordinary move: a white circle */
  | 'move'
  /** a lane change the slingshot makes cheaper: a yellow diamond */
  | 'slingshot'
  /** straight past the cars ahead, for tire: an arrow along the road */
  | 'push'
  /** into the pits: a square */
  | 'pit';

export interface MarkerLook {
  shape: MarkerShape;
  /** The move leaves no tire or no fuel: a thick red rim. */
  empty: boolean;
  /** Picked with a tap (Move here is next): red. */
  picked: boolean;
}

const SHAPE_COLOR = {
  move: PALETTE.wall,
  slingshot: PALETTE.amber,
  push: PALETTE.coral,
  pit: PALETTE['lane-pit']
} satisfies Record<MarkerShape, string>;

/** Half the width of a marker in world units. Two lanes are 24 apart, so two markers side by side never touch. */
export const MARKER_RADIUS = 10.5;

// Every marker, streaks and badge included, fits in a box this wide, centred on the cell.
const MARKER_BOX = 44;

function markerPath(ctx: CanvasRenderingContext2D, shape: MarkerShape, r: number): void {
  const corners = {
    move: [],
    slingshot: [
      [0, -1.18],
      [1.18, 0],
      [0, 1.18],
      [-1.18, 0]
    ],
    push: [
      [-0.95, -0.9],
      [0.55, -0.9],
      [1.5, 0],
      [0.55, 0.9],
      [-0.95, 0.9]
    ],
    pit: [
      [-0.92, -0.92],
      [0.92, -0.92],
      [0.92, 0.92],
      [-0.92, 0.92]
    ]
  }[shape];
  ctx.beginPath();
  if (shape === 'move') ctx.arc(0, 0, r, 0, Math.PI * 2);
  for (const [x = 0, y = 0] of corners) ctx.lineTo(x * r, y * r);
  ctx.closePath();
}

function bakeCentred(
  scene: Phaser.Scene,
  key: string,
  draw: (ctx: CanvasRenderingContext2D) => void
): string {
  return bake(scene, key, MARKER_BOX, MARKER_BOX, (ctx) => {
    ctx.translate(MARKER_BOX / 2, MARKER_BOX / 2);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    draw(ctx);
  });
}

/** Texture key of a marker without its price, baked on first use. A push points right: turn it along the road. */
export function markerTexture(scene: Phaser.Scene, look: MarkerLook): string {
  const { shape, empty, picked } = look;
  return bakeCentred(scene, `marker:${shape}:${empty}:${picked}`, (ctx) => {
    const r = picked ? MARKER_RADIUS + 2 : MARKER_RADIUS;
    // rims from the outside in, each a stroke half hidden by the next one and the fill
    const rims: Array<[number, string]> = picked
      ? [
          [7, PALETTE.navy],
          [5, '#ffffff']
        ]
      : empty
        ? [
            [7, '#ffffff'],
            [5, PALETTE.red]
          ]
        : [[3, PALETTE.navy]];
    markerPath(ctx, shape, r - 1);
    for (const [width, color] of rims) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.fillStyle = picked ? PALETTE.red : SHAPE_COLOR[shape];
    ctx.fill();
  });
}

/** The move keeps the car in a slipstream: three blue streaks behind the marker (it drives right: turn it along the road). */
export function towTexture(scene: Phaser.Scene): string {
  return bakeCentred(scene, 'marker-tow', (ctx) => {
    for (const [width, color] of [
      [4.5, PALETTE.navy],
      [2.5, PALETTE.sky]
    ] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const [y, tail] of [
        [-6, -17],
        [0, -20],
        [6, -17]
      ] as const) {
        ctx.moveTo(-6, y);
        ctx.lineTo(tail, y);
      }
      ctx.stroke();
    }
  });
}

/** The move runs through a whole corner and wears extra tire (#267): a red ring round the marker, clear of its rim. */
export function cornerTexture(scene: Phaser.Scene): string {
  return bakeCentred(scene, 'marker-corner', (ctx) => {
    ctx.beginPath();
    ctx.arc(0, 0, MARKER_RADIUS + 4, 0, Math.PI * 2);
    for (const [width, color] of [
      [4, PALETTE.wall],
      [2.5, PALETTE.red]
    ] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  });
}

/** A push target (#271): a dashed red rim on the marker itself, inside the corner option's solid ring. */
export function pushRingTexture(scene: Phaser.Scene): string {
  return bakeCentred(scene, 'marker-push-ring', (ctx) => {
    ctx.beginPath();
    ctx.arc(0, 0, MARKER_RADIUS, 0, Math.PI * 2);
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    // eight dashes and gaps round the rim
    const dash = (2 * Math.PI * MARKER_RADIUS) / 16;
    ctx.setLineDash([dash * 1.2, dash * 0.8]);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = PALETTE.red;
    ctx.stroke();
    ctx.setLineDash([]);
  });
}

/** The move leaves the tire under 10% or the fuel under 20%: a red "!" at the marker's upper right. */
export function warningTexture(scene: Phaser.Scene): string {
  return bakeCentred(scene, 'marker-warning', (ctx) => {
    ctx.translate(9, -9);
    ctx.beginPath();
    ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.red;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    // drawn, not a letter: it must not depend on the font
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -2.8);
    ctx.lineTo(0, 0.4);
    ctx.moveTo(0, 3);
    ctx.lineTo(0, 3.01);
    ctx.stroke();
  });
}

/** Only the slingshot reaches this cell: a "+1" at the marker's lower right, drawn like the "!". */
export function plusOneTexture(scene: Phaser.Scene): string {
  return bakeCentred(scene, 'marker-plus-one', (ctx) => {
    ctx.translate(11, 9.5);
    ctx.beginPath();
    ctx.roundRect(-7.5, -5.5, 15, 11, 5.5);
    ctx.fillStyle = PALETTE.navy;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = PALETTE.amber;
    ctx.beginPath();
    ctx.moveTo(-5, 0);
    ctx.lineTo(0, 0);
    ctx.moveTo(-2.5, -2.5);
    ctx.lineTo(-2.5, 2.5);
    ctx.moveTo(2, -1.8);
    ctx.lineTo(3.8, -3);
    ctx.lineTo(3.8, 3);
    ctx.stroke();
  });
}

/** A car's size on the board, in world units. In the outer lane it just clears the kerb. */
export const CAR_WIDTH = 19;
export const CAR_LENGTH = 35;
/** How much larger the car is drawn on your turn. */
export const ACTIVE_CAR_SCALE = 1.1;

/** A car picture at its display size, downscaled once instead of on every frame. */
export function carBodyTexture(scene: Phaser.Scene, spriteKey: string): string {
  return bake(scene, `body:${spriteKey}`, CAR_WIDTH, CAR_LENGTH, (ctx) => {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      scene.textures.get(spriteKey).getSourceImage() as HTMLImageElement,
      0,
      0,
      CAR_WIDTH,
      CAR_LENGTH
    );
  });
}

/** The frame round a car (`RaceSession.frameOf`; a rival's is dashed). Drawn pointing up, like the cars. */
export function carFrameTexture(scene: Phaser.Scene, frame: CarFrame): string {
  const [w, h] = [CAR_WIDTH + 8, CAR_LENGTH + 10];
  const pad = 3;
  return bake(scene, `car-frame:${frame}`, w + 2 * pad, h + 2 * pad, (ctx) => {
    ctx.beginPath();
    ctx.roundRect(pad, pad, w, h, 11);
    if (frame === 'turn') {
      ctx.fillStyle = PALETTE.sky;
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = frame === 'turn' ? 3.5 : 2;
    ctx.strokeStyle = frame === 'other' ? '#ffffff' : PALETTE.sky;
    if (frame === 'other') ctx.setLineDash([6, 4]);
    ctx.stroke();
  });
}

/** Box of a car number in world units. */
export const NUMBER_BOX = 26;

/** A car's number, large and upright while the body turns, with a rim so that it reads on both of its colors. */
export function numberTexture(scene: Phaser.Scene, carId: number): string {
  return bake(scene, `number:${carId}`, NUMBER_BOX, NUMBER_BOX, (ctx) => {
    const light = carPaint(carId - 1).digits === 'light';
    const text = String(carId);
    const wide = text.length > 1;
    ctx.font = `${wide ? 15.5 : 17.5}px ${SIGN_FONT}`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = light ? PALETTE.navy : '#ffffff';
    ctx.fillStyle = light ? '#ffffff' : PALETTE.navy;
    // centred on the digit itself: a font's "middle" is that of its lowercase
    const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = ctx.measureText(text);
    const y = NUMBER_BOX / 2 + (up - down) / 2;
    // two digits are squeezed to the width of a car, whatever font the device has
    const maxWidth = wide ? CAR_WIDTH : undefined;
    ctx.strokeText(text, NUMBER_BOX / 2, y, maxWidth);
    ctx.fillText(text, NUMBER_BOX / 2, y, maxWidth);
  });
}

/** A solid square of one colour, 8 world units: a confetti piece is it, stretched with `setDisplaySize`. */
export function swatchTexture(scene: Phaser.Scene, color: number): string {
  return bake(scene, `swatch:${color}`, 8, 8, (ctx) => {
    ctx.fillStyle = css(color);
    ctx.fillRect(0, 0, 8, 8);
  });
}
