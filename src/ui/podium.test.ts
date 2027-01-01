// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HudCar } from './hud';
import { renderPodium, showFlag } from './podium';

const cars = (n: number, out?: number) =>
  Array.from(
    { length: n },
    (_c, i) =>
      ({ carId: i + 1, name: `Car ${i + 1}`, state: i + 1 === out ? 'DNF' : 'ACTIVE' }) as HudCar
  );

function podium(field: HudCar[], mine: number | null) {
  const list = document.createElement('ol');
  renderPodium(list, field, mine);
  return [...list.querySelectorAll('li')].map(
    (li) =>
      `P${li.value} car ${li.dataset.carId}${li.classList.contains('is-me') ? ' me' : ''}${
        li.classList.contains('is-beside') ? ' beside' : ''
      }`
  );
}

describe('the podium (#388)', () => {
  it.each([
    [1, ['P1 car 1 me', 'P2 car 2', 'P3 car 3']],
    [2, ['P1 car 1', 'P2 car 2 me', 'P3 car 3']],
    [3, ['P1 car 1', 'P2 car 2', 'P3 car 3 me']],
    [5, ['P1 car 1', 'P2 car 2', 'P3 car 3', 'P5 car 5 me beside']]
  ])('has the first three of 11 cars, and car %i as the player', (mine, expected) => {
    expect(podium(cars(11), mine)).toEqual(expected);
  });

  it('has two steps for two cars, and says which one is out', () => {
    expect(podium(cars(2, 2), 1)).toEqual(['P1 car 1 me', 'P2 car 2']);
    const list = document.createElement('ol');
    renderPodium(list, cars(2, 2), 1);
    expect(list.textContent).toContain('Car 1 (you)');
    expect(list.textContent).toContain('Car 2 - out');
  });

  it('does not say you twice when the car has no name of its own', () => {
    const list = document.createElement('ol');
    renderPodium(list, [{ ...cars(1)[0]!, name: 'You' }], 1);
    expect(list.querySelector('.podium-name')?.textContent).toBe('You');
  });
});

describe('the flag moment (#388)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const flag = () => document.querySelector('[data-testid="finish-flag"]');

  it('goes by itself after a second', () => {
    showFlag(document.body);
    expect(flag()).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(flag()).toBeNull();
  });

  it('ends on a key, which does nothing else', () => {
    showFlag(document.body);
    const key = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    window.dispatchEvent(key);
    expect(flag()).toBeNull();
    expect(key.defaultPrevented).toBe(true);
  });
});
