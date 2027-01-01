// The win (#388): a checkered flag for about a second, then a podium of three above the results table.
import { carSprite } from '../game/systems/spawn_system';
import type { HudCar } from './hud';
import { carNumber } from './track_picture';

const FLAG_MS = 1000;

/** The car from above in its paint job, with its roof number: as on the board. */
function carPicture(carId: number): HTMLElement {
  const picture = document.createElement('span');
  picture.className = 'podium-car';
  const img = document.createElement('img');
  img.alt = '';
  img.src = `${import.meta.env.BASE_URL}assets/kenney/${carSprite(carId - 1)}.png`;
  const number = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  number.setAttribute('viewBox', '0 0 20 36.9');
  number.setAttribute('aria-hidden', 'true');
  number.append(carNumber(carId, { x: 10, y: 18.45 }));
  picture.append(img, number);
  return picture;
}

/** `cars` in finishing order. The player's own car is the large one, and stands beside the podium from fourth down. */
export function renderPodium(list: HTMLElement, cars: HudCar[], myCarId: number | null): void {
  const mine = cars.findIndex((car) => car.carId === myCarId);
  // every HUD update passes here: build only when the podium itself changes
  const key = JSON.stringify([mine, cars.map((car) => [car.carId, car.name, car.state === 'DNF'])]);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  const shown = cars
    .map((car, i) => ({ car, place: i + 1 }))
    .filter((_c, i) => i < 3 || i === mine);
  list.replaceChildren(
    ...shown.map(({ car, place }) => {
      const item = document.createElement('li');
      item.value = place;
      item.dataset.carId = String(car.carId);
      item.className = place > 3 ? 'is-beside' : `is-step is-p${place}`;
      item.classList.toggle('is-me', car.carId === myCarId);
      const name = document.createElement('span');
      name.className = 'podium-name';
      name.textContent = [
        car.name,
        // without a name of their own, the player's car is already called "You"
        car.carId === myCarId && car.name !== 'You' ? '(you)' : '',
        car.state === 'DNF' ? '- out' : ''
      ]
        .filter(Boolean)
        .join(' ');
      const step = document.createElement('span');
      step.className = 'podium-step';
      step.textContent = `P${place}`;
      item.append(carPicture(car.carId), name, step);
      return item;
    })
  );
}

/** The flag over the whole screen; it goes by itself, or on a tap or a key. */
export function showFlag(root: HTMLElement): void {
  const flag = document.createElement('div');
  flag.className = 'finish-flag';
  flag.dataset.testid = 'finish-flag';
  flag.setAttribute('aria-hidden', 'true');
  const end = (event?: Event) => {
    // the key or tap only ends the flag, it does not press the button under it
    event?.preventDefault();
    clearTimeout(timer);
    window.removeEventListener('keydown', end, true);
    flag.remove();
  };
  const timer = setTimeout(end, FLAG_MS);
  flag.addEventListener('click', end);
  window.addEventListener('keydown', end, true);
  root.append(flag);
}
