// The number tower (#348): the standings as a scoring tower beside the track, one plate per car, the leader on top.
import { must } from '../game/must';
import { carPlate } from './car_plate';
import type { HudCar, HudSnapshot } from './hud';

/** Light bulbs, 5 across and 7 down, as on a real scoring tower: a row is 5 bits, the left bulb the highest. */
const BULBS: Record<string, readonly number[]> = {
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 2, 4, 8, 31],
  '3': [14, 17, 1, 6, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  '/': [0, 1, 2, 4, 8, 16, 0]
};

/** `text` (digits and "/") in light bulbs, `columns` characters wide. A picture only: say the text beside it. */
export function bulbs(text: string, columns = text.length): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${columns * 6 - 1} 7`);
  svg.setAttribute('class', 'bulbs');
  svg.setAttribute('aria-hidden', 'true');
  const dots = { lit: '', off: '' };
  [...text.padStart(columns)].forEach((character, column) => {
    for (let y = 0; y < 7; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        const lit = ((BULBS[character]?.[y] ?? 0) >> (4 - x)) & 1;
        // a line of no length with round ends is a dot
        dots[lit ? 'lit' : 'off'] += `M${column * 6 + x + 0.5} ${y + 0.5}h0`;
      }
    }
  });
  for (const [name, d] of Object.entries(dots)) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', `bulbs-${name}`);
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

const SWAP = { duration: 300, easing: 'ease-in-out', composite: 'add' } as const;

/** What a plate carries on its end, with the class of its color: in the pits, out of the race, at the flag. */
function markOf(car: HudCar): [string, string] | null {
  if (car.state === 'DNF') return ['is-out', '×'];
  if (car.finished) return ['is-flag', ''];
  if (car.state === 'PITTING') return ['is-pit', 'P'];
  return null;
}

function towerPlate(carId: number): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tower-car';
  button.dataset.testid = 'tower-car';
  button.dataset.carId = String(carId);
  const plate = carPlate(carId);
  // a low row cuts a little off the paint above and below, and the number stays large
  plate.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  plate.setAttribute('aria-hidden', 'true'); // the button says it all
  const mark = document.createElement('span');
  mark.className = 'tower-mark';
  button.append(plate, mark);
  return button;
}

/**
 * Calls `follow` with the car whose plate was pressed. A swap between the press and the release moves the plate away from
 * under the pointer: the browser then clicks on the car that took its row, or on nothing.
 */
export function onPlatePress(list: HTMLElement, follow: (carId: number) => void) {
  const plateOf = (event: Event) =>
    (event.target as Element).closest<HTMLElement>('.tower-car') ?? undefined;
  let pressed: { plate: HTMLElement; place: string | undefined } | null = null;
  let done = false;
  list.addEventListener('pointerdown', (event) => {
    const plate = plateOf(event);
    pressed = plate ? { plate, place: plate.dataset.place } : null;
    done = false;
  });
  list.addEventListener('pointerup', () => {
    if (!pressed || pressed.plate.dataset.place === pressed.place) return;
    done = true;
    follow(Number(pressed.plate.dataset.carId));
  });
  list.addEventListener('click', (event) => {
    const plate = plateOf(event);
    // a click of the keyboard has no `detail`
    if (plate && !(done && event.detail > 0)) follow(Number(plate.dataset.carId));
  });
}

/** One short flash on my plate: a place gained (amber) or lost (coral). It is gone when it ends. */
export function flashPlate(root: ParentNode, carId: number, gained: boolean) {
  const plate = root.querySelector(`.tower-car[data-car-id="${carId}"]`);
  if (!plate) return;
  plate.querySelector('.tower-flash')?.remove();
  const flash = document.createElement('span');
  flash.className = `tower-flash ${gained ? 'is-gain' : 'is-loss'}`;
  flash.addEventListener('animationend', () => flash.remove());
  plate.append(flash);
}

/**
 * Puts the plates of `list` (an `ol`) in the order of `s.cars`. The rows and their numbers stand still and the plates move
 * between them, each from the row it had, however many change at once or however many turns a server state skipped.
 * `label` is what a screen reader says for a car, and the text that shows under a mouse.
 */
export function renderTower(
  list: HTMLElement,
  s: HudSnapshot,
  label: (car: HudCar, place: number) => string
) {
  // before the rows are rebuilt for a car that joins or leaves: the others keep their plates
  const plates = new Map(
    [...list.querySelectorAll<HTMLButtonElement>('.tower-car')].map((el) => [el.dataset.carId, el])
  );
  const focused = document.activeElement;
  if (list.children.length !== s.cars.length) {
    const columns = String(s.cars.length).length;
    list.replaceChildren(
      ...s.cars.map((_car, i) => {
        const row = document.createElement('li');
        row.append(bulbs(String(i + 1), columns));
        return row;
      })
    );
  }
  const still = s.still || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const cars = s.tower
    ? s.tower.map((carId) =>
        must(
          s.cars.find((c) => c.carId === carId),
          'car of the tower'
        )
      )
    : s.cars;
  cars.forEach((car, i) => {
    const row = must(list.children[i], 'tower row');
    const id = String(car.carId);
    const before = plates.get(id);
    const plate = before ?? towerPlate(car.carId);
    plates.delete(id);
    if (plate.parentElement !== row) {
      const rowsBelow = before ? Number(before.dataset.place) - i : 0;
      row.append(plate);
      plate.style.zIndex = rowsBelow > 0 ? '1' : ''; // the car that gains passes over the other
      // A transform only, in rows of the plate's own height. Added to a swap that still runs, so nothing jumps.
      if (rowsBelow !== 0 && !still) {
        plate.animate?.(
          [{ transform: `translateY(${rowsBelow * 100}%)` }, { transform: 'translateY(0)' }],
          SWAP
        );
      }
    }
    plate.dataset.place = String(i);
    plate.classList.toggle('is-me', car.carId === s.myCarId);
    plate.classList.toggle('is-active', !s.finished && car.carId === s.activeCarId);
    plate.classList.toggle('is-out', car.state === 'DNF');
    plate.classList.toggle('is-followed', car.carId === s.follow?.carId);
    plate.setAttribute('aria-pressed', String(car.carId === s.follow?.carId));
    // the bulbs of a car that has played this round are turned down (#138)
    row.classList.toggle('is-played', !s.finished && !s.toPlay.includes(car.carId));
    const text = label(car, i);
    plate.title = text;
    plate.setAttribute('aria-label', text);
    const mark = must(plate.querySelector<HTMLElement>('.tower-mark'), 'plate mark');
    const [kind, sign] = markOf(car) ?? ['', ''];
    mark.hidden = kind === '';
    mark.className = `tower-mark ${kind}`;
    mark.textContent = sign;
  });
  for (const gone of plates.values()) gone.remove();
  // a plate that changes rows loses the focus
  if (
    focused instanceof HTMLElement &&
    focused !== document.activeElement &&
    list.contains(focused)
  ) {
    focused.focus({ preventScroll: true });
  }
}
