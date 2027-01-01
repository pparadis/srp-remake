import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HudCar, HudSnapshot } from './hud';
import { bulbs, flashPlate, onPlatePress, renderTower } from './tower';
import styles from '../style.css?raw';

const order = (...ids: number[]) =>
  ({
    cars: ids.map((carId) => ({ carId, state: 'ACTIVE', finished: false }) as HudCar),
    myCarId: 1,
    activeCarId: 1,
    toPlay: ids,
    finished: false
  }) as unknown as HudSnapshot;

describe('the number tower', () => {
  let list: HTMLElement;
  let moves: Array<{ car: string; from: string; options: KeyframeAnimationOptions }>;
  let lessMotion: boolean;

  beforeEach(() => {
    list = document.createElement('ol');
    document.body.replaceChildren(list);
    moves = [];
    lessMotion = false;
    vi.stubGlobal('matchMedia', () => ({ matches: lessMotion }));
    // jsdom has no animations
    HTMLElement.prototype.animate = function (this: HTMLElement, frames, options) {
      const [first, last] = frames as Keyframe[];
      expect([Object.keys(first!), Object.keys(last!)]).toEqual([['transform'], ['transform']]);
      expect(last!.transform).toBe('translateY(0)');
      moves.push({
        car: this.dataset.carId!,
        from: String(first!.transform),
        options: options as KeyframeAnimationOptions
      });
      return {} as Animation;
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  });

  const show = (s: HudSnapshot) =>
    renderTower(list, s, (car, place) => `P${place + 1} ${car.carId}`);
  const shown = () =>
    [...list.children].map((row) =>
      [...row.querySelectorAll('button')].map((b) => b.dataset.carId)
    );
  const plate = (id: number) => list.querySelector<HTMLButtonElement>(`[data-car-id="${id}"]`)!;

  it.each([2, 11])(
    'has a row for each of %i cars, one plate in each, and nothing moves at first',
    (n) => {
      const ids = Array.from({ length: n }, (_id, i) => n - i);
      show(order(...ids));
      expect(shown()).toEqual(ids.map((id) => [String(id)]));
      expect(moves).toEqual([]);
    }
  );

  it('swaps two plates when a car is passed, each from the row it had, the one that gains on top', () => {
    show(order(3, 1, 2));
    const rows = [...list.children];
    show(order(1, 3, 2));
    expect(shown()).toEqual([['1'], ['3'], ['2']]);
    expect([...list.children]).toEqual(rows); // the numbers of the rows stand still
    expect(moves.map(({ car, from }) => [car, from])).toEqual([
      ['1', 'translateY(100%)'],
      ['3', 'translateY(-100%)']
    ]);
    expect([plate(1).style.zIndex, plate(3).style.zIndex]).toEqual(['1', '']);
    show(order(1, 3, 2));
    expect(moves).toHaveLength(2); // the same order again: nothing moves
  });

  it('is right when many change places at once (a server state that skips turns), and adds to a swap still running', () => {
    show(order(1, 2, 3, 4, 5));
    show(order(5, 1, 4, 3, 2));
    show(order(2, 1, 4, 3, 5));
    expect(shown().flat()).toEqual(['2', '1', '4', '3', '5']);
    expect(moves.map(({ car, from }) => [car, from])).toEqual([
      ['5', 'translateY(400%)'],
      ['1', 'translateY(-100%)'],
      ['4', 'translateY(100%)'],
      ['3', 'translateY(-100%)'],
      ['2', 'translateY(-300%)'],
      ['2', 'translateY(400%)'],
      ['5', 'translateY(-400%)']
    ]);
    expect(new Set(moves.map((m) => m.options.composite))).toEqual(new Set(['add']));
  });

  it('changes the order without a move for who asked for less motion', () => {
    lessMotion = true;
    show(order(1, 2));
    show(order(2, 1));
    expect(shown()).toEqual([['2'], ['1']]);
    expect(moves).toEqual([]);
  });

  it('follows a race with other cars, more or fewer', () => {
    show(order(1, 2, 3));
    show(order(4, 1));
    expect(shown()).toEqual([['4'], ['1']]);
    show(order(5, 1));
    expect(shown()).toEqual([['5'], ['1']]);
  });

  it('keeps the plates of the cars that stay when one joins or leaves, and slides them', () => {
    show(order(1, 2, 3));
    const two = plate(2);
    show(order(2, 1));
    expect(plate(2)).toBe(two);
    expect(moves.map(({ car, from }) => [car, from])).toEqual([
      ['2', 'translateY(100%)'],
      ['1', 'translateY(-100%)']
    ]);
  });

  it('shows the order the board shows while cars glide, and none of it slides when told to stand still', () => {
    const behind = { ...order(2, 1), tower: [1, 2] };
    show(behind);
    expect(shown().flat()).toEqual(['1', '2']);
    expect(plate(2).getAttribute('aria-label')).toBe('P2 2');
    show({ ...order(2, 1), still: true });
    expect(shown().flat()).toEqual(['2', '1']);
    expect(moves).toEqual([]);
  });

  it('flashes one plate, once at a time, and the flash goes when it ends', () => {
    show(order(1, 2));
    flashPlate(list, 2, true);
    flashPlate(list, 2, false);
    const flashes = list.querySelectorAll('.tower-flash');
    expect([...flashes].map((f) => f.className)).toEqual(['tower-flash is-loss']);
    flashes[0]!.dispatchEvent(new Event('animationend'));
    expect(list.querySelector('.tower-flash')).toBeNull();
  });

  it('keeps the keyboard on the car it was on', () => {
    show(order(1, 2, 3));
    plate(3).focus();
    show(order(3, 1, 2));
    expect(document.activeElement).toBe(plate(3));
  });

  it('marks my car, the car on turn, those that have played, and pits, out and finished', () => {
    const s = order(1, 2, 3, 4);
    s.activeCarId = 2;
    s.toPlay = [2, 3, 4];
    s.cars[1]!.state = 'PITTING';
    s.cars[2]!.state = 'DNF';
    s.cars[3]!.finished = true;
    s.follow = { carId: 4, moves: [] };
    show(s);
    expect(plate(1).classList.contains('is-me')).toBe(true);
    expect(plate(2).classList.contains('is-active')).toBe(true);
    expect([...list.children].map((r) => r.classList.contains('is-played'))).toEqual([
      true,
      false,
      false,
      false
    ]);
    const mark = (id: number) => plate(id).querySelector<HTMLElement>('.tower-mark')!;
    expect(mark(1).hidden).toBe(true);
    expect([mark(2).textContent, mark(3).textContent]).toEqual(['P', '×']);
    expect(mark(4).classList.contains('is-flag')).toBe(true);
    expect([1, 2, 3, 4].map((id) => plate(id).getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'false',
      'true'
    ]);
    expect(plate(2).getAttribute('aria-label')).toBe('P2 2');
  });

  it('has no paint on a car that is out, a white edge on the followed one, and no pointer after the finish', () => {
    const s = order(1, 2, 3);
    s.cars[1]!.state = 'DNF';
    s.follow = { carId: 3, moves: [] };
    show(s);
    const having = (name: string) => [1, 2, 3].filter((id) => plate(id).classList.contains(name));
    expect([having('is-out'), having('is-followed'), having('is-active')]).toEqual([[2], [3], [1]]);
    show({ ...s, finished: true, follow: null });
    expect([having('is-out'), having('is-followed'), having('is-active')]).toEqual([[2], [], []]);
    // what the classes look like
    const rule = (selector: string) =>
      new RegExp(`\\n\\${selector} \\{([^}]*)\\}`).exec(styles)?.[1] ?? '';
    expect(rule('.tower-car.is-out .car-plate')).toContain('grayscale(1)');
    expect(rule('.tower-car.is-followed .car-plate')).toContain('outline: 3px solid var(--wall)');
    expect(rule('.tower-car.is-active::after')).toContain('var(--amber)');
  });

  it('follows the car that was pressed, also when it changes rows before the release', () => {
    const followed: number[] = [];
    onPlatePress(list, (carId) => followed.push(carId));
    const fire = (type: string, id: number, detail = 0) =>
      plate(id).dispatchEvent(new MouseEvent(type, { bubbles: true, detail }));
    show(order(1, 2, 3));
    // a plain press, and the keyboard (a click with no press)
    fire('pointerdown', 2);
    fire('pointerup', 2);
    fire('click', 2, 1);
    plate(3).click();
    expect(followed).toEqual([2, 3]);
    // the swap puts car 1 under the pointer: a mouse then clicks on nothing, a finger on car 1
    for (const clicks of [false, true]) {
      followed.length = 0;
      show(order(1, 2, 3));
      fire('pointerdown', 2);
      show(order(2, 1, 3));
      fire('pointerup', 1);
      if (clicks) fire('click', 1, 1);
      expect(followed).toEqual([2]);
    }
    plate(1).click();
    expect(followed).toEqual([2, 1]); // the keyboard again
    // a press that slides to another plate is no press, as on any button
    followed.length = 0;
    fire('pointerdown', 1);
    fire('pointerup', 3);
    expect(followed).toEqual([]);
  });

  it('writes numbers in bulbs: 35 a character, and an 8 lights 17 of them', () => {
    const count = (svg: SVGSVGElement, name: string) =>
      svg.querySelector(`.bulbs-${name}`)!.getAttribute('d')!.split('M').length - 1;
    expect([count(bulbs('8'), 'lit'), count(bulbs('8'), 'off')]).toEqual([17, 18]);
    expect([count(bulbs('8', 2), 'lit'), count(bulbs('8', 2), 'off')]).toEqual([17, 53]);
    expect(bulbs('10/12').getAttribute('viewBox')).toBe('0 0 29 7');
  });
});
