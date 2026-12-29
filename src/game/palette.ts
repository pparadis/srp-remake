/**
 * The game's paint (#348), for the canvas. `src/style.css` declares the same values as custom properties for the pages
 * and the HUD, and `palette.test.ts` fails when the two disagree.
 */
export const PALETTE = {
  sky: '#4db4e6',
  red: '#cc2a16',
  amber: '#ffc23d',
  navy: '#14213d',
  wall: '#f2f5f0',
  asphalt: '#3a3d42',
  grass: '#23603f',
  /** every second strip the mower left */
  'grass-mown': '#2b6b48',
  /** what the wall round the track throws on the grass */
  shade: '#173f2a',
  /** "something is wrong" on navy and on asphalt, where the flag red is too dark to read */
  coral: '#ff8a78',
  'lane-pit': '#b87cff',
  'lane-1': '#3aa0ff',
  'lane-2': '#66ff99',
  'lane-3': '#ffcc66'
} as const;

/** A paint as the number Phaser's graphics calls take. */
export function paint(name: keyof typeof PALETTE): number {
  return Number(PALETTE[name].replace('#', '0x'));
}
