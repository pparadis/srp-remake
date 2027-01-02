import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bannerText,
  formatCountdown,
  formatStint,
  gapLabel,
  mountHud,
  renderHud,
  renderFps,
  renderMute,
  renderResults,
  resourceLevel,
  resourceWarning,
  showToast,
  type HudCar,
  type HudSnapshot
} from './hud';

const car = (carId: number, over: Partial<HudCar> = {}): HudCar => ({
  carId,
  name: `Car ${carId}`,
  color: '#e5484d',
  isBot: false,
  lap: 1,
  finished: false,
  progress: carId,
  fwd: carId,
  tire: 80,
  fuel: 90,
  compound: 'soft',
  state: 'ACTIVE',
  pitTurns: 0,
  cycle: [3, 0, 0, 0, 0],
  cycleIndex: 1,
  remaining: 37,
  drafting: false,
  draftTurns: 0,
  budget: 40,
  wing: 'medium',
  pitServiced: false,
  stint: { moves: 17.2, lapsInside: 2.04, lapsOutside: 2.32, lapsToWorn: 1.44 },
  cap: 9,
  heavy: false,
  pace: 8,
  advice: 'ok',
  ...over
});

const snap = (over: Partial<HudSnapshot> = {}): HudSnapshot => ({
  raceLaps: 2,
  spineLen: 28,
  finished: false,
  winnerCarId: null,
  myCarId: 2,
  activeCarId: 2,
  toPlay: [],
  canControl: true,
  carsMoving: false,
  cars: [car(1, { isBot: true }), car(2, { lap: 2 }), car(3, { isBot: true })],
  hover: null,
  debugText: null,
  log: [{ text: 'Car 1 +4 cells', kind: 'move', mine: false }],
  ...over
});

const text = (root: Element, id: string) =>
  root.querySelector(`[data-testid="${id}"]`)!.textContent;

describe('hud', () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement('div');
    document.body.replaceChildren(root);
    mountHud(root);
  });

  it('shows my car: lap, position, resources and budget', () => {
    renderHud(root, snap());
    expect(text(root, 'hud-lap')).toBe('Lap 2 / 2');
    expect(text(root, 'hud-position')).toBe('P2 / 3');
    expect(text(root, 'hud-tire')).toBe('Tire 80%');
    expect(text(root, 'hud-fuel')).toBe('Fuel 90%');
    expect(text(root, 'hud-compound')).toBe('SOFT');
    expect(text(root, 'hud-wing')).toBe('MED');
    expect(text(root, 'hud-budget')).toBe('37 / 40');
    expect(root.querySelectorAll('[data-testid="hud-pip"]')).toHaveLength(5);
    expect(root.querySelector('[data-testid="hud-state"]')).toHaveProperty('hidden', true);
  });

  it('shows the medium compound, the cap of a move, the heavy tank and the pace to the flag', () => {
    renderHud(root, snap({ cars: [car(2, { compound: 'medium', cap: 8, heavy: true, pace: 7 })] }));
    expect(text(root, 'hud-compound')).toBe('MED');
    expect(root.querySelector('[data-testid="hud-compound"]')!.className).toContain('is-medium');
    const pace = root.querySelector<HTMLElement>('[data-testid="hud-pace"]')!;
    expect(pace.hidden).toBe(false);
    expect(pace.textContent).toBe('Max 8 a move · HEAVY (-1 pace) · pace to the flag: 7');
    expect(pace.classList.contains('is-heavy')).toBe(true);
    renderHud(root, snap({ cars: [car(2, { cap: 9, heavy: false, pace: 9 })] }));
    expect(pace.textContent).toBe('Max 9 a move · pace to the flag: 9');
    expect(pace.classList.contains('is-heavy')).toBe(false);
  });

  it('flags low resources as crit and shows the hard compound and pit state', () => {
    renderHud(
      root,
      snap({
        cars: [car(2, { fuel: 12, tire: 55, compound: 'hard', state: 'PITTING', pitTurns: 2 })]
      })
    );
    expect(root.querySelector('[data-testid="hud-fuel"]')!.className).toBe('hud-crit');
    expect(root.querySelector('[data-testid="hud-fuel-bar"]')!.className).toBe('hud-crit');
    expect(root.querySelector('[data-testid="hud-tire"]')!.className).toBe('hud-ok');
    expect(text(root, 'hud-compound')).toBe('HARD');
    expect(text(root, 'hud-state')).toBe('PITTING 2 turns');
    expect(resourceLevel('fuel', 19.9)).toBe('crit');
    expect(resourceLevel('fuel', 30)).toBe('warn');
  });

  it('[worn-tires] the tire bar has a notch at each mark, its color follows them, and the card says the cap', () => {
    renderHud(root, snap({ cars: [car(2, { tire: 24, cap: 7, pace: 7 })] }));
    const notches = [...root.querySelectorAll<HTMLElement>('.hud-notch')].map((n) => n.style.left);
    expect(notches).toEqual(['10%', '17%', '25%']);
    expect(root.querySelector('[data-testid="hud-tire"]')!.className).toBe('hud-warn');
    expect(text(root, 'hud-pace')).toBe('Max 7 a move (worn tires) · pace to the flag: 7');
    expect([25, 24.9, 10, 9.9].map((tire) => resourceLevel('tire', tire))).toEqual([
      'ok',
      'warn',
      'warn',
      'crit'
    ]);
    // an empty tank is not the tires' doing
    renderHud(root, snap({ cars: [car(2, { tire: 24, fuel: 0, cap: 4, pace: 4 })] }));
    expect(text(root, 'hud-pace')).toBe('Max 4 a move · pace to the flag: 4');
  });

  it('[worn-tires] the card of a move says the lower limit it is given, and its level is rounded as the engine does', () => {
    const base = { x: 1, y: 2, distance: 8, moveSpend: 7, fuelCost: 4, isPit: false };
    const tip = (tireBefore: number, tireCost: number, wornCap?: number) => {
      renderHud(
        root,
        snap({
          hover: {
            ...base,
            tireBefore,
            tireCost,
            fuelBefore: 80,
            ...(wornCap ? { wornCap } : {})
          }
        })
      );
      return text(root, 'hud-tooltip');
    };
    expect(tip(27, 5, 7)).toContain('Wears your tires: max 7 a move next');
    expect(tip(27, 5)).not.toContain('Wears');
    expect(tip(4, 5, 4)).not.toContain('Wears'); // empty has its own line
    // 33.3 - 8.3 is 24.999... in floating point, and 25% in the race
    tip(33.3, 8.3);
    expect(root.querySelector('[data-testid="hud-tooltip"] span')!.className).toBe('hud-ok');
  });

  it('picks the banner for each turn situation', () => {
    expect(bannerText(snap())).toBe('Your turn - drag your car');
    expect(bannerText(snap({ canControl: false }))).toBe('Waiting for the server');
    // the race is ahead of the board: it is the player's turn, but the cars before it are still gliding
    expect(bannerText(snap({ canControl: false, carsMoving: true }))).toBe(
      'The other cars are moving'
    );
    expect(bannerText(snap({ activeCarId: 3 }))).toBe('Car 3 (bot) is playing');
    const humans = snap({ activeCarId: 4, cars: [car(2), car(4, { name: 'Alice' })] });
    expect(bannerText(humans)).toBe('Waiting for Alice');
    expect(bannerText(snap({ finished: true, winnerCarId: 1 }))).toBe('Race finished - Car 1 wins');
    expect(bannerText(snap({ sandbox: 'edit' }))).toBe(
      'Sandbox: editing - drag any car, E to play'
    );
    expect(bannerText(snap({ sandbox: 'play' }))).toBe('Your turn - drag your car');
    renderHud(root, snap({ activeCarId: 1 }));
    expect(text(root, 'hud-banner')).toBe('Car 1 (bot) is playing');
  });

  it('the banner says when you play, and cars that already played are dimmed (#138)', () => {
    const toPlay = [3, 1, 2];
    expect(bannerText(snap({ activeCarId: 3, toPlay, myCarId: 2 }))).toBe(
      'Car 3 (bot) is playing - you play in 2'
    );
    expect(bannerText(snap({ activeCarId: 1, toPlay: [1, 2], myCarId: 2 }))).toBe(
      'Car 1 (bot) is playing - you play next'
    );
    // my car has already played this round
    expect(bannerText(snap({ activeCarId: 3, myCarId: 2 }))).toBe('Car 3 (bot) is playing');
    renderHud(root, snap({ activeCarId: 3, toPlay, myCarId: 2 }));
    const rows = [...root.querySelectorAll('[data-testid="hud-standing-row"]')];
    expect(rows.map((r) => r.classList.contains('is-played'))).toEqual([false, false, false]);
    renderHud(root, snap({ activeCarId: 2, toPlay: [2], myCarId: 2 }));
    const after = [...root.querySelectorAll('[data-testid="hud-standing-row"]')];
    expect(after.map((r) => r.classList.contains('is-played'))).toEqual([true, false, true]);
  });

  it('lists standings with me and the active car highlighted', () => {
    renderHud(root, snap({ activeCarId: 3 }));
    const rows = [...root.querySelectorAll('[data-testid="hud-standing-row"]')];
    expect(rows.map((r) => r.getAttribute('data-car-id'))).toEqual(['1', '2', '3']);
    expect(rows[1]!.classList.contains('is-me')).toBe(true);
    expect(rows[2]!.classList.contains('is-active')).toBe(true);
    expect(rows[0]!.textContent).toContain('1/2');
    expect(gapLabel(car(2, { progress: 4 }), car(1, { progress: 9 }), 28)).toBe('+5');
    expect(gapLabel(car(2, { progress: 4 }), car(1, { progress: 40 }), 28)).toBe('+1L');
    // progress is a lap position in fractions of a cell (#114): the label is whole cells
    expect(gapLabel(car(2, { progress: 4.1 }), car(1, { progress: 8.9 }), 28)).toBe('+5');
    expect(gapLabel(car(2, { progress: 4.6 }), car(1, { progress: 4.9 }), 28)).toBe('+0');
    expect(gapLabel(car(2), undefined, 28)).toBe('-');
  });

  it("shows a bot's style next to its name in the standings, and nothing for a car without one", () => {
    renderHud(root, snap({ cars: [car(1, { isBot: true, style: 'Loner' }), car(2)] }));
    const rows = [...root.querySelectorAll('[data-testid="hud-standing-row"]')];
    expect(rows[0]!.textContent).toContain('Car 1 · Loner');
    expect(rows[0]!.querySelector('.hud-style')!.textContent).toBe(' · Loner');
    expect(rows[1]!.querySelector('.hud-style')).toBeNull();
    expect(rows[1]!.textContent).not.toContain('·');
  });

  it('shows the lap you are in, a hint behind the line, and Finished at the end', () => {
    // pole car: Lap 1 straight away, no hint
    renderHud(root, snap({ myCarId: 1 }));
    expect(text(root, 'hud-lap')).toBe('Lap 1 / 2');
    expect(root.querySelector('[data-testid="hud-lap-hint"]')).toHaveProperty('hidden', true);
    // behind the line: Lap 0 / N and the hint; the standings column says 0/N and the gap stays small
    const behind = car(2, { lap: 0, progress: -2, fwd: 26 });
    renderHud(root, snap({ cars: [car(1, { progress: 0 }), behind], myCarId: 2 }));
    expect(text(root, 'hud-lap')).toBe('Lap 0 / 2');
    expect(root.querySelector('[data-testid="hud-lap-hint"]')).toHaveProperty('hidden', false);
    expect(text(root, 'hud-lap-hint')).toBe('Cross the start line to begin lap 1');
    const rows = [...root.querySelectorAll('[data-testid="hud-standing-row"]')];
    expect(rows[1]!.textContent).toContain('0/2');
    expect(rows[1]!.textContent).toContain('+2');
    expect(rows[1]!.textContent).not.toContain('L');
    // finished
    renderHud(root, snap({ cars: [car(2, { lap: 2, finished: true })], myCarId: 2 }));
    expect(text(root, 'hud-lap')).toBe('Finished');
    expect(root.querySelector('[data-testid="hud-lap-hint"]')).toHaveProperty('hidden', true);
    expect(root.querySelector('[data-testid="hud-standing-row"]')!.textContent).toContain('Fin');
  });

  it('the tower says for each plate what its row of the table shows, and has the lap in bulbs', () => {
    const cars = [
      car(3, { isBot: true, style: 'Loner', lap: 2, progress: 40, state: 'PITTING' }),
      car(2, { name: 'Zoe', lap: 2, progress: 35 }),
      car(1, { isBot: true, progress: 5, state: 'DNF' })
    ];
    renderHud(root, snap({ cars, toPlay: [2, 1] }));
    const labels = () =>
      [...root.querySelectorAll('[data-testid="tower-car"]')].map((el) =>
        el.getAttribute('aria-label')
      );
    expect(labels()).toEqual([
      'P1: Car 3 · Loner, Lap 2 / 2, in the pits, has played this round',
      'P2: Zoe, your car, Lap 2 / 2, gap +5, playing now',
      'P3: Car 1, Lap 1 / 2, gap +1L, out of the race'
    ]);
    const lap = root.querySelector('[data-testid="tower-lap"]')!;
    expect(lap.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
    // nobody's car (a race only watched): the leader's lap
    renderHud(
      root,
      snap({ cars: [car(3, { finished: true, lap: 2 })], myCarId: null, finished: true })
    );
    expect(text(root, 'hud-lap')).toBe('Finished');
    expect(lap.classList.contains('is-finished')).toBe(true);
    expect(labels()).toEqual(['P1: Car 3, Finished']);
  });

  it('shows tooltip, debug text and feed only when given', () => {
    renderHud(root, snap());
    expect(root.querySelector('[data-testid="hud-tooltip"]')).toHaveProperty('hidden', true);
    expect(root.querySelector('[data-testid="hud-debug"]')).toHaveProperty('hidden', true);
    renderHud(
      root,
      snap({
        hover: {
          x: 10,
          y: 20,
          distance: 4,
          moveSpend: 5,
          tireCost: 3,
          fuelCost: 2,
          isPit: true,
          tireBefore: 50,
          fuelBefore: 60
        },
        debugText: 'cell: z1'
      })
    );
    expect(text(root, 'hud-tooltip')).toBe('Move 5 - PIT stop: tire and fuel refilled');
    expect(text(root, 'hud-debug')).toBe('cell: z1');
    expect(root.querySelectorAll('[data-testid="hud-feed-list"] li')).toHaveLength(1);
  });

  it("marks each feed line with its kind and your own car's lines, and opens the feed", () => {
    renderHud(
      root,
      snap({
        log: [
          { text: 'Car 1 passes Car 3 for P1', kind: 'pass', mine: false },
          { text: 'You starts lap 2/5', kind: 'lap', mine: true }
        ]
      })
    );
    const items = [...root.querySelectorAll('[data-testid="hud-feed-list"] li')];
    expect(items.map((li) => li.className)).toEqual(['is-pass', 'is-lap is-mine']);
    expect(items.map((li) => li.textContent)).toEqual([
      'Car 1 passes Car 3 for P1',
      'You starts lap 2/5'
    ]);
    expect((root.querySelector('[data-testid="hud-feed"]') as HTMLDetailsElement).open).toBe(true);
  });

  it('shows the stint estimate under the bars and hides the chips when nothing is due', () => {
    renderHud(root, snap());
    expect(text(root, 'hud-stint')).toBe(
      '≈ 2.0 laps inside, 2.3 outside (~17 moves), worn after 1.4'
    );
    expect(root.querySelector('[data-testid="hud-advice"]')).toHaveProperty('hidden', true);
    expect(root.querySelector('[data-testid="hud-warning"]')).toHaveProperty('hidden', true);
    expect(formatStint({ moves: 0.8, lapsInside: 0.04, lapsOutside: 0.04, lapsToWorn: 0 })).toBe(
      '≈ <0.1 laps inside, <0.1 outside (~1 moves)'
    );
    expect(formatStint({ moves: 0, lapsInside: 0, lapsOutside: 0, lapsToWorn: 0 })).toBe(
      'Empty: no stint left'
    );
  });

  it('shows the pit chips, and the zero-resource cap when a resource is gone', () => {
    renderHud(root, snap({ cars: [car(2, { advice: 'pit-soon' })] }));
    expect(text(root, 'hud-advice')).toBe('Pit this lap');
    renderHud(root, snap({ cars: [car(2, { advice: 'pit-now', fuel: 0 })] }));
    expect(text(root, 'hud-advice')).toBe('Pit now');
    expect(root.querySelector('[data-testid="hud-advice"]')!.className).toContain('is-pit-now');
    expect(text(root, 'hud-warning')).toBe('Out of fuel: max 4 moves');
    expect(resourceWarning({ tire: 0, fuel: 0 })).toBe('Out of tire and fuel: max 4 moves');
    expect(resourceWarning({ tire: 1, fuel: 1 })).toBeNull();
  });

  it('tooltip shows tire and fuel before and after, coloured by the level they land on', () => {
    const hover = {
      x: 1,
      y: 2,
      distance: 8,
      moveSpend: 7,
      tireCost: 5,
      fuelCost: 4,
      isPit: false,
      tireBefore: 63,
      fuelBefore: 30
    };
    renderHud(root, snap({ hover }));
    expect(text(root, 'hud-tooltip')).toBe('Move 7 - tire 63% → 58% - fuel 30% → 26%');
    const spans = root.querySelectorAll('[data-testid="hud-tooltip"] span');
    expect([...spans].map((s) => s.className)).toEqual(['hud-ok', 'hud-warn']);
  });

  it('tooltip warns when the move empties tire or fuel, but not when it already was empty', () => {
    const base = { x: 1, y: 2, distance: 8, moveSpend: 7, tireCost: 5, fuelCost: 4, isPit: false };
    renderHud(root, snap({ hover: { ...base, tireBefore: 4, fuelBefore: 80 } }));
    expect(text(root, 'hud-tooltip')).toContain('tire 4% → 0%');
    expect(text(root, 'hud-tooltip')).toContain('Empties your tire: max 4 moves next');
    renderHud(root, snap({ hover: { ...base, tireBefore: 0, fuelBefore: 80 } }));
    expect(text(root, 'hud-tooltip')).not.toContain('Empties');
  });

  it('shows the draft on the car card: turns so far, then slingshot ready, and nothing when not drafting', () => {
    const draft = () => root.querySelector<HTMLElement>('[data-testid="hud-draft"]')!;
    renderHud(root, snap({ cars: [car(2, { drafting: true, draftTurns: 1 })] }));
    expect(draft().hidden).toBe(false);
    // the card's line, and the short chip of the phone's top bar (CSS shows one of the two)
    expect(text(root, 'hud-draft-long')).toBe('In the tow 1/2');
    expect(text(root, 'hud-draft-short')).toBe('» DRAFT 1/2');
    expect(draft().classList.contains('is-ready')).toBe(false);
    renderHud(root, snap({ cars: [car(2, { drafting: true, draftTurns: 2 })] }));
    expect(text(root, 'hud-draft-long')).toBe('In the tow - slingshot ready');
    expect(text(root, 'hud-draft-short')).toBe('» SLINGSHOT');
    expect(draft().classList.contains('is-ready')).toBe(true);
    // a run longer than the slingshot needs still reads 2/2 once it is not ready (e.g. the sandbox's 9)
    renderHud(root, snap({ cars: [car(2, { drafting: true, draftTurns: 5 })] }));
    expect(text(root, 'hud-draft-short')).toBe('» SLINGSHOT');
    renderHud(root, snap({ cars: [car(2, { drafting: false, draftTurns: 0 })] }));
    expect(draft().hidden).toBe(true);
  });

  it('pulses the draft chip when it appears and when its count goes up, not on a repeated snapshot', () => {
    const draft = () => root.querySelector<HTMLElement>('[data-testid="hud-draft"]')!;
    const pulses = () => draft().classList.contains('is-pulse');
    renderHud(root, snap({ cars: [car(2, { drafting: false, draftTurns: 0 })] }));
    expect(pulses()).toBe(false);
    renderHud(root, snap({ cars: [car(2, { drafting: true, draftTurns: 1 })] }));
    expect(pulses()).toBe(true);
    draft().classList.remove('is-pulse'); // the animation ended
    renderHud(root, snap({ cars: [car(2, { drafting: true, draftTurns: 1 })] }));
    expect(pulses()).toBe(false);
    renderHud(root, snap({ cars: [car(2, { drafting: true, draftTurns: 2 })] }));
    expect(pulses()).toBe(true);
  });

  it('tooltip says what running through a corner costs, and how to save it [corners]', () => {
    const hover = {
      x: 1,
      y: 2,
      distance: 8,
      moveSpend: 8,
      tireCost: 11.2,
      fuelCost: 3,
      isPit: false,
      tireBefore: 90,
      fuelBefore: 90
    };
    renderHud(root, snap({ hover }));
    expect(text(root, 'hud-tooltip')).not.toContain('bend:');
    renderHud(root, snap({ hover: { ...hover, cornerTire: 1 } }));
    expect(text(root, 'hud-tooltip')).toContain(
      'Runs through the bend: +1.0% tire. Stop in it to save it.'
    );
  });

  it('tooltip and card button say the odds of a push [push]', () => {
    const hover = {
      x: 1,
      y: 2,
      distance: 10,
      moveSpend: 10,
      tireCost: 5,
      fuelCost: 3,
      isPit: false,
      tireBefore: 90,
      fuelBefore: 90,
      pushRisk: 25
    };
    renderHud(root, snap({ hover }));
    expect(text(root, 'hud-tooltip')).toContain('Push: 25% lock-up (3 cells short, -3% tire)');
    renderHud(root, snap({ selection: hover }));
    expect(text(root, 'hud-select-confirm')).toBe('Push here (25% lock-up)');
    const bend = { ...hover, pushRisk: 40, pushBend: true };
    renderHud(root, snap({ hover: bend }));
    expect(text(root, 'hud-tooltip')).toContain('Push in a bend: 40% lock-up (3 cells short');
    renderHud(root, snap({ selection: bend }));
    expect(text(root, 'hud-select-confirm')).toBe('Push here (40% lock-up, bend)');
  });

  it('tooltip says when a move is drafted, and when it is a slingshot', () => {
    const hover = {
      x: 1,
      y: 2,
      distance: 3,
      moveSpend: 4,
      tireCost: 2,
      fuelCost: 2,
      isPit: false,
      tireBefore: 90,
      fuelBefore: 90
    };
    renderHud(root, snap({ hover }));
    expect(text(root, 'hud-tooltip')).not.toContain('Draft');
    renderHud(root, snap({ hover: { ...hover, drafted: true } }));
    expect(text(root, 'hud-tooltip')).toContain('Draft: less wear');
    renderHud(root, snap({ hover: { ...hover, drafted: true, slingshot: true } }));
    expect(text(root, 'hud-tooltip')).toContain('Slingshot: one free lane change. Uses it up.');
    renderHud(
      root,
      snap({ hover: { ...hover, drafted: true, slingshot: true, slingshotCell: true } })
    );
    expect(text(root, 'hud-tooltip')).toContain(
      'Slingshot: free lane change, one cell further. Uses it up.'
    );
    // a move that ends 1-2 cells behind a car keeps the tow for the next one
    renderHud(root, snap({ hover: { ...hover, tucksIn: true } }));
    expect(text(root, 'hud-tooltip')).toContain('Ends in the tow: less wear next move');
    expect(text(root, 'hud-tooltip')).not.toContain('Draft:');
  });

  it('tooltip says how much of the tire a bend costs (#297), and formats the stint pair (#268)', () => {
    const hover = {
      x: 1,
      y: 2,
      distance: 3,
      moveSpend: 4,
      tireCost: 2,
      fuelCost: 2,
      isPit: false,
      tireBefore: 90,
      fuelBefore: 90
    };
    renderHud(root, snap({ hover: { ...hover, fuelPerCell: 0.4, bendTire: 0.8 } }));
    expect(text(root, 'hud-tooltip')).toContain('uses 2.0 tire (0.8 from the bend), 2.0 fuel');
    expect(formatStint({ moves: 18.4, lapsInside: 4.5, lapsOutside: 5.1, lapsToWorn: 0 })).toBe(
      '≈ 4.5 laps inside, 5.1 outside (~18 moves)'
    );
  });

  it('marks every value of a move card, the drag one and the tap one, and leaves the sentence as it reads', () => {
    const move = {
      x: 1,
      y: 2,
      distance: 7,
      moveSpend: 7,
      tireCost: 4.3,
      fuelCost: 3.1,
      fuelPerCell: 0.44,
      bendTire: 1.2,
      isPit: false,
      squeezePassed: 2,
      tireBefore: 100,
      fuelBefore: 95
    };
    renderHud(root, snap({ hover: move, selection: move }));
    for (const id of ['hud-tooltip', 'hud-select-info']) {
      const card = root.querySelector(`[data-testid="${id}"]`)!;
      const marked = (selector: string) =>
        [...card.querySelectorAll(selector)].map((value) => value.textContent);
      expect(marked('.val')).toEqual([
        '2',
        '-14%',
        '7',
        '100%',
        '96%',
        '95%',
        '92%',
        '4.3',
        '1.2',
        '3.1',
        '0.44'
      ]);
      expect(marked('.is-result')).toEqual(['96%', '92%']);
      expect(card.textContent).toContain('tire 100% → 96% - fuel 95% → 92%');
      expect(card.textContent).toContain(
        'uses 4.3 tire (1.2 from the bend), 3.1 fuel (0.44 fuel a cell)'
      );
    }
  });

  it('tooltip names the lane changes of a route that changes lane 2 or more times', () => {
    const hover = {
      x: 1,
      y: 2,
      distance: 7,
      moveSpend: 9,
      tireCost: 5,
      fuelCost: 4,
      isPit: false,
      tireBefore: 63,
      fuelBefore: 30
    };
    renderHud(root, snap({ hover }));
    expect(text(root, 'hud-tooltip')).toBe('Move 9 - tire 63% → 58% - fuel 30% → 26%');
    renderHud(root, snap({ hover: { ...hover, laneChanges: 2 } }));
    expect(text(root, 'hud-tooltip')).toBe(
      'Move 9 (2 lane changes) - tire 63% → 58% - fuel 30% → 26%'
    );
  });

  it('[squeeze] the tooltip and the banner say it is a push, past how many cars and for how much tire', () => {
    const hover = {
      x: 1,
      y: 2,
      distance: 3,
      moveSpend: 3,
      tireCost: 16,
      fuelCost: 4,
      isPit: false,
      squeezePassed: 2,
      tireBefore: 63,
      fuelBefore: 30
    };
    renderHud(root, snap({ hover, boxedIn: true }));
    expect(text(root, 'hud-tooltip')).toBe(
      'Push past 2 cars (-14% tire) - Move 3 - tire 63% → 47% - fuel 30% → 26%'
    );
    expect(text(root, 'hud-banner')).toBe('Boxed in - push past (-7% tire per car) or skip');
    renderHud(root, snap({ hover: { ...hover, squeezePassed: 1 } }));
    expect(text(root, 'hud-tooltip')).toContain('Push past 1 car (-7% tire) - Move 3');
    renderHud(root, snap({ pitOrSkip: true }));
    expect(text(root, 'hud-banner')).toBe('Boxed in - skip, or go into the pits');
    renderHud(root, snap({ pitLaneBlocked: true }));
    expect(text(root, 'hud-banner')).toBe('Pit lane blocked - skip and wait a turn');
    renderHud(root, snap({ boxedIn: true, pitExitBlocked: true }));
    expect(text(root, 'hud-banner')).toBe('Pit exit blocked - push out (-7% tire per car) or skip');
  });

  it('a picked target shows its card in the infield, or beside the cell once zoomed in; Move here and Cancel ask the scene', () => {
    const card = () => root.querySelector<HTMLElement>('[data-testid="hud-select"]')!;
    renderHud(root, snap());
    expect(card().hidden).toBe(true);

    const pick = {
      x: 700,
      y: 100,
      distance: 6,
      moveSpend: 6,
      tireCost: 4,
      fuelCost: 3,
      isPit: false,
      tireBefore: 80,
      fuelBefore: 90
    };
    // a short phone, the HUD 20 px down the page; the card is 400 x 110
    root.getBoundingClientRect = () => new DOMRect(0, 20, 874, 288);
    Object.defineProperty(card(), 'offsetWidth', { value: 400 });
    Object.defineProperty(card(), 'offsetHeight', { value: 110 });
    renderHud(root, snap({ selection: pick, zoomedIn: true }));
    expect(card().hidden).toBe(false);
    expect(root.classList.contains('is-picking')).toBe(false); // not in the infield's place
    expect(text(root, 'hud-select-info')).toBe('Move 6 - tire 80% → 76% - fuel 90% → 87%');
    expect(text(root, 'hud-select-confirm')).toBe('Move here');
    const inScreen = () => {
      const left = Number(card().style.left.replace('px', ''));
      const top = Number(card().style.top.replace('px', ''));
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left + 400).toBeLessThanOrEqual(866);
      expect(top).toBeGreaterThanOrEqual(8);
      expect(top + 110).toBeLessThanOrEqual(280);
      return { left, top };
    };
    // the cell is 80 px down the HUD, too near the top for the card above it: it stands at the side
    expect(inScreen().left + 400).toBeLessThan(700);
    // the whole track again: the infield is style.css's to place, nothing of the old spot stays
    renderHud(root, snap({ selection: pick }));
    expect(card().getAttribute('style')).toBeNull();
    expect(root.classList.contains('is-floating')).toBe(false);
    expect(root.classList.contains('is-picking')).toBe(true);
    // an infield too low for this card, then one that has room but with a move under the card
    root.style.cssText = '--infield-w: 300px; --infield-h: 60px; --infield-kerb: 5px';
    renderHud(root, snap({ selection: pick }));
    expect(inScreen().left).toBeGreaterThan(0);
    expect(root.classList.contains('is-picking')).toBe(false);
    root.style.setProperty('--infield-h', '140px');
    card().getBoundingClientRect = () => new DOMRect(200, 100, 400, 110);
    renderHud(root, snap({ selection: pick, movesAt: [{ x: 700, y: 100 }] }));
    expect(card().getAttribute('style')).toBeNull();
    renderHud(root, snap({ selection: pick, movesAt: [{ x: 300, y: 215 }] }));
    expect(inScreen().left).toBeGreaterThan(0);
    root.removeAttribute('style');

    const commands: string[] = [];
    const listener = (event: Event) =>
      commands.push((event as CustomEvent<{ type: string }>).detail.type);
    window.addEventListener('srp:hud-command', listener);
    root.querySelector<HTMLButtonElement>('[data-testid="hud-select-confirm"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-testid="hud-select-cancel"]')!.click();
    window.removeEventListener('srp:hud-command', listener);
    expect(commands).toEqual(['confirm-move', 'cancel-move']);

    renderHud(root, snap({ selection: { ...pick, x: 100, y: 300, isPit: true }, zoomedIn: true }));
    expect(text(root, 'hud-select-confirm')).toBe('Pit here');
    // near the bottom: above the cell
    expect(inScreen().top + 110).toBeLessThan(280);

    // the tooltip of a dragged car has the same care: the owner's phone cut its last lines off (#348)
    const tip = root.querySelector<HTMLElement>('[data-testid="hud-tooltip"]')!;
    Object.defineProperty(tip, 'offsetHeight', { value: 110 });
    renderHud(root, snap({ hover: { ...pick, x: 406, y: 262 } }));
    expect(Number(tip.style.top.replace('px', '')) + 110).toBeLessThanOrEqual(280);
  });

  it('follows a car: its last-lap moves newest first, its row marked, the feed titled with its name (#135)', () => {
    const panel = () => root.querySelector<HTMLElement>('[data-testid="hud-follow"]')!;
    const rows = () =>
      [...root.querySelectorAll('[data-testid="hud-follow-row"]')].map((tr) =>
        [...tr.children].map((td) => td.textContent)
      );
    const followed = () =>
      [...root.querySelectorAll('[data-testid="hud-standing-row"].is-followed')].map(
        (tr) => (tr as HTMLElement).dataset.carId
      );
    renderHud(root, snap());
    expect(panel().hidden).toBe(true);
    expect(root.querySelector('.hud-feed summary')!.textContent).toBe('Race feed');
    expect(followed()).toEqual([]);

    const move = { lap: 1, cells: 5, moveSpend: 6, tireUsed: 3.6, fuelUsed: 2.2, pit: false };
    renderHud(
      root,
      snap({
        follow: {
          carId: 3,
          moves: [
            move,
            { ...move, cells: 1, moveSpend: null, tireUsed: 0, fuelUsed: 0, pit: true },
            { ...move, lap: 2, cells: 4 }
          ]
        }
      })
    );
    expect(panel().hidden).toBe(false);
    expect(text(root, 'hud-follow-name')).toBe('Car 3');
    expect(rows()).toEqual([
      ['2', '+4', '6', '-4%', '-2%'],
      ['1', '+1', '-', 'Pit stop'],
      ['1', '+5', '6', '-4%', '-2%']
    ]);
    expect(followed()).toEqual(['3']);
    expect(root.querySelector('.hud-feed summary')!.textContent).toBe('Race feed · Car 3');
    expect(root.querySelector('[data-testid="hud-drawer-toggle"]')!.classList).toContain(
      'is-following'
    );

    expect(text(root, 'hud-follow-driver')).toBe('');

    renderHud(root, snap({ follow: { carId: 1, moves: [] } }));
    expect(rows()).toEqual([['No moves yet']]);

    // a bot's driver, and what to expect of it (#347)
    const bot = car(1, { isBot: true, style: 'Loner', styleLine: 'Hates traffic.' });
    renderHud(root, snap({ cars: [bot, car(2)], follow: { carId: 1, moves: [] } }));
    expect(text(root, 'hud-follow-driver')).toBe('Loner: Hates traffic.');
  });

  it('a click on a standings row or a plate of the tower asks the scene to follow that car, All cars to follow none', () => {
    const commands: unknown[] = [];
    const listener = (event: Event) => commands.push((event as CustomEvent).detail);
    window.addEventListener('srp:hud-command', listener);
    renderHud(root, snap());
    renderHud(root, snap()); // the rows are new on every render: the click still reaches the HUD
    root
      .querySelector<HTMLElement>('[data-testid="hud-standing-row"][data-car-id="3"] td')!
      .click();
    root.querySelector<HTMLElement>('[data-testid="tower-car"][data-car-id="1"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-testid="hud-follow-clear"]')!.click();
    window.removeEventListener('srp:hud-command', listener);
    expect(commands).toEqual([
      { type: 'follow-car', carId: 3 },
      { type: 'follow-car', carId: 1 },
      { type: 'follow-car', carId: null }
    ]);
  });

  it('the Standings button opens and closes the drawer of the compact layout', () => {
    const toggle = root.querySelector<HTMLButtonElement>('[data-testid="hud-drawer-toggle"]')!;
    toggle.click();
    expect(root.classList.contains('is-drawer-open')).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    toggle.click();
    expect(root.classList.contains('is-drawer-open')).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('renders the mute toggle label', () => {
    renderMute(root, true);
    expect(text(root, 'hud-mute')).toBe('Sound: off');
    expect(root.querySelector('[data-testid="hud-mute"]')!.getAttribute('aria-pressed')).toBe(
      'true'
    );
    renderMute(root, false);
    expect(text(root, 'hud-mute')).toBe('Sound: on');
  });

  it('renders the frame-rate readout and its toggle', () => {
    expect(root.querySelector<HTMLElement>('[data-testid="hud-fps"]')!.hidden).toBe(true);
    renderFps(root, true, 'fps 58 \u00b7 worst frame 40 ms');
    const line = root.querySelector<HTMLElement>('[data-testid="hud-fps"]')!;
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe('fps 58 \u00b7 worst frame 40 ms');
    expect(text(root, 'hud-fps-toggle')).toBe('FPS: on');
    expect(root.querySelector('[data-testid="hud-fps-toggle"]')!.getAttribute('aria-pressed')).toBe(
      'true'
    );
    renderFps(root, false, 'stale text');
    expect(line.hidden).toBe(true);
    expect(line.textContent).toBe('');
    expect(text(root, 'hud-fps-toggle')).toBe('FPS: off');
  });

  it('has the buttons of the board: Skip turn is off while not allowed, Setup and Fit only show when they apply', () => {
    const button = (id: string) =>
      root.querySelector<HTMLButtonElement>(`[data-testid="hud-${id}"]`)!;
    renderHud(root, snap());
    expect(button('skip').disabled).toBe(true);
    expect([button('setup').hidden, button('fit').hidden]).toEqual([true, true]);
    renderHud(root, snap({ canSkip: true, canSetup: true, zoomedIn: true }));
    expect(button('skip').disabled).toBe(false);
    expect([button('setup').hidden, button('fit').hidden]).toEqual([false, false]);
  });

  it('sends what its buttons and the menu ask for, one command each', () => {
    const sent: string[] = [];
    const listen = (e: Event) => sent.push((e as CustomEvent<{ type: string }>).detail.type);
    window.addEventListener('srp:hud-command', listen);
    renderHud(root, snap({ canSkip: true, canSetup: true, zoomedIn: true }));
    const ids = ['skip', 'setup', 'fit', 'copy-debug', 'copy-bot-debug', 'copy-bot-debug-short'];
    for (const id of ids) {
      root.querySelector<HTMLButtonElement>(`[data-testid="hud-${id}"]`)!.click();
    }
    window.removeEventListener('srp:hud-command', listen);
    expect(sent).toEqual(ids);
  });

  it('the menu closes on a press outside and on Escape, and stays open for its own buttons', () => {
    const menu = root.querySelector<HTMLDetailsElement>('[data-testid="hud-menu"]')!;
    const press = (el: Element) =>
      el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    menu.open = true;
    press(menu.querySelector('[data-testid="hud-mute"]')!);
    menu.querySelector<HTMLElement>('[data-testid="hud-mute"]')!.click();
    expect(menu.open).toBe(true);
    // a copy closes it: the toast that says so would be under it
    menu.querySelector<HTMLElement>('[data-testid="hud-copy-debug"]')!.click();
    expect(menu.open).toBe(false);
    menu.open = true;
    press(document.body);
    expect(menu.open).toBe(false);
    menu.open = true;
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(menu.open).toBe(false);
  });

  describe('toast', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('shows, replaces and hides itself', () => {
      const toast = root.querySelector('[data-testid="hud-toast"]') as HTMLElement;
      expect(toast.hidden).toBe(true);
      showToast(root, 'Lap 1 / 3', 'lap');
      expect(toast.hidden).toBe(false);
      vi.advanceTimersByTime(2000);
      showToast(root, 'Final lap', 'final');
      vi.advanceTimersByTime(2000); // the first timer must not hide the second toast
      expect(toast.hidden).toBe(false);
      expect(toast.textContent).toBe('Final lap');
      expect(toast.className).toContain('is-final');
      vi.advanceTimersByTime(600);
      expect(toast.hidden).toBe(true);
    });
  });

  it('renders the final standings into the results table', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<table data-testid="results-standings"><tbody></tbody></table>'
    );
    renderResults(document.body, snap({ finished: true, winnerCarId: 2 }));
    const rows = document.querySelectorAll('[data-testid="results-row"]');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Car 1');
    expect(rows[0]!.querySelector('.car-plate')).not.toBeNull();
    renderResults(document.body, snap({ finished: true, follow: { carId: 1, moves: [] } }));
    expect(document.querySelectorAll('[data-testid="results-row"].is-followed')).toHaveLength(0);
  });
});

describe('formatCountdown', () => {
  it('formats m:ss and rounds up', () => {
    expect(formatCountdown(120_000)).toBe('2:00');
    expect(formatCountdown(59_001)).toBe('1:00');
    expect(formatCountdown(9_400)).toBe('0:10');
    expect(formatCountdown(1)).toBe('0:01');
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(-5)).toBe('0:00');
  });
});
