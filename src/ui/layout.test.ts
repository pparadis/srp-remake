import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DRAWER_QUERY,
  fitsInfield,
  hudGutters,
  isCompactHud,
  placeCard,
  placeInfieldPanel
} from './layout';
import styles from '../style.css?raw';
import indexHtml from '../../index.html?raw';

// A HUD panel at a given page rectangle, docked (or not) through the --hud-dock CSS property.
function panel(
  hud: HTMLElement,
  rect: { x: number; y: number; w: number; h: number },
  dock?: string
) {
  const el = document.createElement('div');
  if (dock) el.style.setProperty('--hud-dock', dock);
  el.getBoundingClientRect = () => new DOMRect(rect.x, rect.y, rect.w, rect.h);
  hud.append(el);
}

const canvas = new DOMRect(0, 0, 1280, 800);

// Attached: like a browser, jsdom computes no style for an element outside the document.
function createHud(): HTMLElement {
  return document.body.appendChild(document.createElement('div'));
}

describe('placeCard', () => {
  const area = { left: 70, top: 46, right: 804, bottom: 259 }; // a phone in landscape: bar, notch and home bar off
  const size = { width: 330, height: 130 };
  const around = (x: number, y: number, r = 10) => ({
    box: { left: x - r, top: y - r, right: x + r, bottom: y + r },
    weight: 1
  });
  const covers = (spot: { x: number; y: number }, { box }: ReturnType<typeof around>) =>
    spot.x < box.right &&
    spot.x + size.width > box.left &&
    spot.y < box.bottom &&
    spot.y + size.height > box.top;

  it('stays inside the area wherever the point is, even off the screen', () => {
    for (let x = -50; x <= 900; x += 50) {
      for (let y = -50; y <= 350; y += 25) {
        const spot = placeCard(size, area, { x, y }, [around(x, y)]);
        expect(spot.x).toBeGreaterThanOrEqual(area.left);
        expect(spot.y).toBeGreaterThanOrEqual(area.top);
        expect(spot.x + size.width).toBeLessThanOrEqual(area.right);
        expect(spot.y + size.height).toBeLessThanOrEqual(area.bottom);
      }
    }
  });

  it('covers no move when there is a free place, and stays as near as that allows', () => {
    // the bottom straight, both lanes, as in the owner's picture
    const moves = [406, 437, 468, 500, 530, 562].flatMap((x) => [around(x, 192), around(x, 204)]);
    const spot = placeCard(size, area, { x: 406, y: 192 }, moves);
    expect(moves.filter((m) => covers(spot, m))).toEqual([]);
    expect(spot.x).toBeLessThanOrEqual(406);
    expect(spot.x + size.width).toBeGreaterThanOrEqual(406);
  });

  it('covers what matters least when there is no free place', () => {
    const wall = { box: { left: 0, top: 0, right: 420, bottom: 300 }, weight: 1 };
    const button = { box: { left: 420, top: 0, right: 900, bottom: 300 }, weight: 3 };
    expect(placeCard(size, area, { x: 700, y: 100 }, [wall, button]).x + size.width).toBeLessThan(
      421
    );
  });

  it('pins a card that is larger than the area to its top left corner', () => {
    expect(placeCard({ width: 900, height: 400 }, area, { x: 400, y: 200 }, [])).toEqual({
      x: 70,
      y: 46
    });
  });
});

describe('hudGutters', () => {
  afterEach(() => document.body.replaceChildren());

  it('takes the side columns of a desktop from the left and the right', () => {
    const hud = createHud();
    panel(hud, { x: 10, y: 10, w: 210, h: 400 }, 'left');
    panel(hud, { x: 1020, y: 10, w: 250, h: 300 }, 'right');
    panel(hud, { x: 500, y: 10, w: 200, h: 30 }); // the banner floats over the track
    expect(hudGutters(hud, canvas)).toEqual({ left: 230, right: 270, top: 0, bottom: 0 });
  });

  it('takes a top bar from the top, and ignores a closed drawer and floating panels', () => {
    const hud = createHud();
    panel(hud, { x: 6, y: 4, w: 700, h: 30 }, 'top');
    panel(hud, { x: 600, y: 40, w: 0, h: 0 }, 'right'); // display: none
    panel(hud, { x: 600, y: 40, w: 230, h: 200 }, 'none'); // an open drawer covers the track on purpose
    expect(hudGutters(hud, new DOMRect(0, 0, 844, 390), 6)).toEqual({
      left: 0,
      right: 0,
      top: 40,
      bottom: 0
    });
  });

  it('takes the buttons from the bottom, wherever the home bar of the phone pushes them', () => {
    const hud = createHud();
    panel(hud, { x: 340, y: 342, w: 160, h: 34 }, 'bottom'); // 14 px up
    expect(hudGutters(hud, new DOMRect(0, 0, 844, 390)).bottom).toBe(53);
  });

  it('keeps clear of the notch and the home bar, the padding of the HUD, where no panel does', () => {
    const hud = createHud();
    hud.style.padding = '0 47px 21px 47px';
    panel(hud, { x: 0, y: 0, w: 127, h: 340 }, 'left'); // the tower, its paint under the notch
    expect(hudGutters(hud, new DOMRect(0, 0, 844, 340), 4)).toEqual({
      left: 131,
      right: 47,
      top: 0,
      bottom: 21
    });
  });

  it('measures from the canvas, not the page', () => {
    const hud = createHud();
    panel(hud, { x: 30, y: 20, w: 200, h: 100 }, 'left');
    expect(hudGutters(hud, new DOMRect(20, 20, 1000, 700)).left).toBe(220);
  });
});

describe('the panel in the infield', () => {
  afterEach(() => document.body.replaceChildren());

  it.each([
    // what it needs, the infield, the kerb, and whether it fits: measured in the real page
    ['a phone, your turn with a chip', 200, 85, 263, 90, 5, true],
    ['the notch at both sides takes the kerb too', 200, 85, 242, 83, 4, true],
    ['a phone, all chips at once', 200, 108, 263, 90, 5, false],
    ['1280x720, small oval, a chip', 200, 133, 384, 131, 7, true],
    ['1280x720, small oval, all chips', 300, 159, 384, 131, 7, false],
    ['900x700, small oval, as it was: 81 px passed for enough', 200, 106, 237, 81, 4, false],
    ['640x560, big oval, a chip', 200, 133, 268, 119, 2, false],
    ['the timer and Skip their turn, wider than the infield', 265, 80, 237, 90, 5, false]
  ])('%s', (_case, width, height, w, h, kerb, fits) => {
    expect(fitsInfield({ width, height }, { width: w, height: h, kerb })).toBe(fits);
  });

  it('goes to the bottom of the board for the texts it has now, and stays; a zoomed board keeps it there', () => {
    const hud = createHud();
    const infield = document.createElement('div');
    infield.className = 'hud-infield';
    hud.append(infield);
    panel(infield, { x: 300, y: 200, w: 200, h: 65 });
    panel(infield, { x: 320, y: 306, w: 160, h: 0 }); // no chip: takes no room
    panel(infield, { x: 320, y: 272, w: 160, h: 34 });
    const classes = () => ['is-low', 'is-floating'].map((name) => hud.classList.contains(name));
    placeInfieldPanel(hud);
    expect(classes()).toEqual([false, false]); // no infield known yet
    hud.style.cssText = '--infield-w: 293px; --infield-h: 100px; --infield-kerb: 5px';
    placeInfieldPanel(hud); // 106 px
    expect(classes()).toEqual([false, false]);
    panel(infield, { x: 320, y: 313, w: 160, h: 27 }); // a chip
    placeInfieldPanel(hud);
    expect(classes()).toEqual([true, true]);
    infield.lastElementChild!.remove();
    placeInfieldPanel(hud);
    expect(classes()).toEqual([true, true]);
    hud.style.cssText = '--infield-w: 293px; --infield-h: 101px; --infield-kerb: 5px'; // a resize
    placeInfieldPanel(hud);
    expect(classes()).toEqual([false, false]);
    hud.classList.add('is-zoomed');
    placeInfieldPanel(hud);
    expect(classes()).toEqual([false, true]);
  });

  it('moves once at most through the texts of a race, until the window or the infield change', () => {
    const hud = createHud();
    hud.style.cssText = '--infield-w: 293px; --infield-h: 100px; --infield-kerb: 5px';
    const infield = document.createElement('div');
    infield.className = 'hud-infield';
    hud.append(infield);
    let moves = 0;
    let low = false;
    const show = (...heights: number[]) => {
      infield.replaceChildren();
      let y = 200;
      for (const h of heights) panel(infield, { x: 300, y: (y += h) - h, w: 200, h });
      placeInfieldPanel(hud);
      if (hud.classList.contains('is-low') !== low) moves++;
      low = hud.classList.contains('is-low');
      return low;
    };
    const [turn, waiting, server, chips] = [[65, 34, 27], [65], [30], [65, 34, 27, 27]];
    for (const texts of [waiting, server, turn, server, waiting, chips, waiting, turn, []]) {
      show(...texts!);
    }
    expect([low, moves]).toEqual([true, 1]);
    // another infield, then another window: decided again
    hud.style.setProperty('--infield-h', '200px');
    expect(show(...turn!)).toBe(false);
    hud.style.setProperty('--infield-h', '100px');
    expect(show(...turn!)).toBe(true);
    vi.stubGlobal('innerHeight', window.innerHeight + 100);
    expect(show(...waiting!)).toBe(false);
    vi.unstubAllGlobals();
  });

  it('style.css has the drawer on the same screens as the scripts', () => {
    expect(styles).toContain(`@media ${DRAWER_QUERY} {`);
  });
});

describe('isCompactHud', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the compact media query', () => {
    const matchMedia = vi.fn((query: string) => ({ matches: query === '(max-height: 500px)' }));
    vi.stubGlobal('matchMedia', matchMedia);
    expect(isCompactHud()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith('(max-height: 500px)');
  });

  it('is false without matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(isCompactHud()).toBe(false);
  });
});

describe('page height', () => {
  // On iOS Safari 100vh is the screen with the browser bars hidden; with overflow: hidden on the body the bottom of
  // the race screen is cut off while they show (the first real-phone screenshot). 100dvh is the visible height, and
  // the 100vh line before it is the fallback for browsers that do not know the unit.
  it('sizes the body to the dynamic viewport, with 100vh as the fallback before it', () => {
    const body = /\nbody \{([^}]*background[^}]*)\}/.exec(styles)?.[1] ?? '';
    const heights = [...body.matchAll(/min-height:\s*([^;]+);/g)].map((m) => m[1]);
    expect(heights).toEqual(['100vh', '100dvh']);
  });
});

describe('the hidden attribute', () => {
  // `.card { display: flex }` once showed the empty "Recent races" card
  it('wins over any class that sets display', () => {
    expect(styles).toMatch(/^\[hidden\] \{\s*display: none !important;/m);
  });
});

describe('version on the race screen', () => {
  // The version label sat over the board (on a phone, over the bottom kerb). It is the last line of the home page now
  // (#348), which is where a home-screen app running an older copy is noticed: no other screen shows it.
  it('is the last thing on the home page and on no other screen', () => {
    const page = new DOMParser().parseFromString(indexHtml, 'text/html');
    expect(page.querySelectorAll('.version')).toHaveLength(1);
    expect(page.querySelector('#screen-home .home > :last-child')!.lastElementChild!.id).toBe(
      'version'
    );
  });
});
