import { must } from '../game/must';
import { carPaint } from '../game/systems/spawn_system';

const W = 96;
const H = 40;
/** The color of `CAR_PAINTS`' pattern, as shapes of the plate (the picture of the car seen from the side of its number). */
const PATTERNS: readonly string[] = [
  'M0 13H96V27H0z', // a wide stripe
  'M72 0H96V40H72z', // a nose
  // a checkered tail
  'M66 10h10v10h-10zM66 30h10v10h-10zM76 0h10v10h-10zM76 20h10v10h-10zM86 10h10v10h-10zM86 30h10v10h-10z',
  'M0 6H96V14H0zM0 26H96V34H0z', // two stripes
  'M58 40L82 0H94L70 40zM80 40L104 0H116L92 40z', // a sash
  'M62 0H96V40H62z', // the bed of a pickup
  'M68 0h8v40h-8zM84 0h8v40h-8z', // two bars
  'M62 0h14l16 20l-16 20h-14l16 -20z', // an arrow
  'M0 0H96V8H0zM0 32H96V40H0z', // its sides
  'M0 20H96V40H0z', // half and half
  'M48 0H96V20H48zM0 20H48V40H0z' // quarters
];
/** Cars whose pattern leaves no plain part beside it: the number goes in the middle. */
const CENTRED = new Set([1, 4, 9, 10, 11]);

/**
 * A car as a small plate for the pages: its two colors, its pattern and its number, the same as on the board. Size it with
 * CSS (it is 96 by 40).
 */
export function carPlate(carId: number): SVGSVGElement {
  const paint = carPaint(carId - 1);
  const light = paint.digits === 'light';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'car-plate');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Car ${carId}`);
  const pattern = must(PATTERNS[(carId - 1) % PATTERNS.length], 'car pattern');
  // only numbers and the paints above go in: no text of a player
  svg.innerHTML = `<rect width="${W}" height="${H}" fill="${paint.color}"/>
<path d="${pattern}" fill="${paint.pattern}"/>
<text x="${CENTRED.has(carId) ? W / 2 : 34}" y="30.5" text-anchor="middle" font-size="29" fill="${light ? '#ffffff' : 'var(--navy)'}" stroke="${light ? 'var(--navy)' : '#ffffff'}" stroke-width="5" stroke-linejoin="round" paint-order="stroke">${carId}</text>`;
  return svg;
}
