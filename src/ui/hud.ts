// Race HUD as a DOM overlay. `renderHud` is pure over the snapshot RaceScene emits as `srp:hud`.
import {
  DRAFT_SLINGSHOT_TURNS,
  LOCKUP_SHORT,
  LOCKUP_TIRE,
  MOVE_BUDGET,
  SQUEEZE_TIRE_PER_CAR,
  WORN_TIRES,
  type Compound,
  type WingLevel
} from '../game/constants';
import { must } from '../game/must';
import { roundWear, wornTireCap } from '../game/systems/resource_system';
import type { PitAdvice, StintEstimate } from '../game/systems/strategy';
import type { FeedKind } from '../game/systems/race_feed';
import {
  fitsInfield,
  infieldOf,
  isCompactHud,
  placeCard,
  placeInfieldPanel,
  type Box,
  type KeepClear
} from './layout';
import { carPlate } from './car_plate';
import { renderPodium } from './podium';
import { bulbs, onPlatePress, renderTower } from './tower';
import { withValues } from './values';

export interface HudCar {
  carId: number;
  name: string;
  /** CSS colour of the car sprite. */
  color: string;
  isBot: boolean;
  /** A bot's driver (#347), shown next to its name; absent for humans. */
  style?: string;
  /** What to expect of that driver, shown when the car is followed. */
  styleLine?: string;
  /** The lap the car is in (1-based); 0 while it is still behind the start line. */
  lap: number;
  /** Crossed the line after the last lap. */
  finished: boolean;
  /** Cells covered from the start line (negative behind it): laps completed * spineLen + lap position (a fraction on the outer lanes). */
  progress: number;
  /** forwardIndex of the cell the car stands on. */
  fwd: number;
  tire: number;
  fuel: number;
  compound: Compound;
  wing: WingLevel;
  state: 'ACTIVE' | 'PITTING' | 'WAITING' | 'DNF';
  pitTurns: number;
  /** Distance spent in each move of the current cycle, and which one is next. */
  cycle: number[];
  cycleIndex: number;
  /** Move budget left in the cycle, and the whole budget of this car's setup (Low wing and soft add, High takes). */
  remaining: number;
  budget: number;
  /** A pit stop is done (and not repeatable until the car is back on the main lanes). */
  pitServiced: boolean;
  /** In the tow: the car's last move ended tucked in behind a car, so its next move wears less. `draftTurns` is how
   * many moves in a row did (the slingshot needs 2). */
  drafting: boolean;
  draftTurns: number;
  /** Racing left on the current tire and fuel at this car's setup (see strategy.ts). */
  stint: Omit<StintEstimate, 'cells'>;
  advice: PitAdvice;
  /** The most move points one move may spend now, whether the tank is heavy (-1 pace), and the move size the car can
   * keep to the flag. */
  cap: number;
  heavy: boolean;
  pace: number;
}

export interface HudHover {
  /** Page coordinates of the target cell. */
  x: number;
  y: number;
  distance: number;
  moveSpend: number;
  tireCost: number;
  fuelCost: number;
  isPit: boolean;
  /** Set for a squeeze target: cars pushed past (each adds SQUEEZE_TIRE_PER_CAR to the tire cost). */
  squeezePassed?: number;
  /** Set when the route changes lane 2 or more times (every lane change costs a move point). */
  laneChanges?: number;
  /** The car is in the tow for this move: its tire and fuel cost carry the discount. */
  drafted?: boolean;
  /** A lane change of a car tucked in twice in a row: the surcharge was waived. */
  slingshot?: boolean;
  /** ... that also gives a cell (`TargetInfo.slingshotCell`). */
  slingshotCell?: boolean;
  /** The move ends 1-2 cells behind a car in its lane: the car is in the tow for its next move too. */
  tucksIn?: boolean;
  /** The active car's tire and fuel (percent) before the move, to show what is left after it. */
  tireBefore: number;
  fuelBefore: number;
  /** The car's limit after this move, when the wear on its tires lowers it (#283). */
  wornCap?: number;
  /** Fuel burnt per cell walked by this move (its size changes it: a 9 burns more than an 8). Absent for a stop. */
  fuelPerCell?: number;
  /** The part of `tireCost` a bend on the way costs (absent on a straight) (#297). */
  bendTire?: number;
  /** The part of `tireCost` running through a whole corner costs (#267). */
  cornerTire?: number;
  /** Set for a push target (#271): its lock-up odds in percent. */
  pushRisk?: number;
  pushBend?: boolean;
}

/** A point on the page. */
export interface ScreenPos {
  x: number;
  y: number;
}

export interface HudSnapshot {
  raceLaps: number;
  /** Cells in one lap, to turn a progress difference into laps. */
  spineLen: number;
  finished: boolean;
  winnerCarId: number | null;
  /** The local player's car (online: their seat; solo: the first human). */
  myCarId: number | null;
  activeCarId: number;
  /** The local player may drag the active car right now. */
  canControl: boolean;
  /** What the buttons under the board offer: Skip turn (always there, off while not allowed), Setup and Fit. */
  canSkip?: boolean;
  canSetup?: boolean;
  zoomedIn?: boolean;
  /** The board still plays earlier moves (cars gliding): the race is ahead of it and input waits. */
  carsMoving: boolean;
  /** Solo bots wait for the start lights (#388): nobody is playing yet. */
  getReady?: boolean;
  /** All cars in standings order. */
  cars: HudCar[];
  /** While cars glide: the ids in the order the tower shows, which follows the board and lags `cars`. */
  tower?: number[];
  /** The tower changes order without a slide. */
  still?: boolean;
  hover: HudHover | null;
  /** Tap to move: the target the local player picked, with Move here / Cancel. */
  selection?: HudHover | null;
  /** While a move's card shows: where the cells to choose from are on the page, for the card to keep off them. */
  movesAt?: ScreenPos[];
  /** The cars still to play this round, the active one first (the order changes every round, #138). */
  toPlay: number[];
  /** The active car is boxed in: it can only push past cars (or take the pit entry), so it may skip (#331). */
  boxedIn?: boolean;
  /** The pit entry is the active car's only move, so it may skip instead (#338). */
  pitOrSkip?: boolean;
  /** The active car is in the pits and a car stands on the cell ahead of it: it can only wait (#332). */
  pitLaneBlocked?: boolean;
  /** With boxedIn: the car is stuck at the pit exit (pushes out onto lane 1). */
  pitExitBlocked?: boolean;
  /** Sandbox races only: editing (cars can be dragged anywhere) or playing from the edited position. */
  sandbox?: 'edit' | 'play';
  /** Full cell debug, only while the F overlay is on. */
  debugText: string | null;
  /** The race feed, oldest first (only the followed car's lines while one is). `mine`: about the local player's car. */
  log: Array<{ text: string; kind: FeedKind; mine: boolean }>;
  /** The car the player follows (a standings row or its token clicked, #135) and its moves over its last lap. */
  follow?: { carId: number; moves: HudMove[] } | null;
}

/** One move of a followed car. */
export interface HudMove {
  /** The lap it ended in (as HudCar.lap). */
  lap: number;
  /** Cells gained (lap position, as the standings). */
  cells: number;
  /** Move points spent; null when not known (online, the car's move cycle rolled over on that move). */
  moveSpend: number | null;
  tireUsed: number;
  fuelUsed: number;
  /** A pit stop: tire and fuel refilled. */
  pit: boolean;
}

const HEAD =
  '<thead><tr><th>#</th><th></th><th>Car</th><th>Lap</th><th>Gap</th><th></th></tr></thead>';

const TEMPLATE = `
<section class="hud-tower" data-testid="hud-tower" aria-label="Standings">
  <div class="tower-cap"><span class="tower-name">SRP</span>
    <span class="visually-hidden" data-testid="hud-lap"></span><span class="tower-lap" data-testid="tower-lap"></span></div>
  <ol data-testid="tower-list"></ol>
</section>
<div class="hud-infield" data-testid="hud-infield">
  <div class="hud-banner" data-testid="hud-banner"></div>
  <div class="hud-turnbar">
    <span class="hud-timer" data-testid="hud-timer" hidden></span>
    <button type="button" class="hud-force-skip" data-testid="hud-force-skip" hidden>Skip their turn</button>
  </div>
  <div class="hud-status" data-testid="hud-status"><span class="hud-state" data-testid="hud-state" hidden></span>
    <div class="hud-lap-hint" data-testid="hud-lap-hint" hidden>Cross the start line to begin lap 1</div>
    <div class="hud-draft" data-testid="hud-draft" hidden><span class="hud-draft-long" data-testid="hud-draft-long"></span><span class="hud-draft-short" data-testid="hud-draft-short"></span></div>
    <div class="hud-advice" data-testid="hud-advice" hidden></div>
    <div class="hud-warning" data-testid="hud-warning" hidden></div></div>
  <div class="hud-actions">
    <button type="button" data-testid="hud-setup" hidden>Setup</button>
    <button type="button" data-testid="hud-skip" disabled>Skip turn</button>
    <button type="button" data-testid="hud-fit" hidden>Fit</button>
  </div>
</div>
<div class="hud-left">
  <section class="hud-card" data-testid="hud-card">
    <div class="hud-card-head">
      <span class="hud-chip" data-testid="hud-chip"></span>
      <span class="hud-name" data-testid="hud-name"></span></div>
    <div class="hud-pos" data-testid="hud-position"></div>
    <div class="hud-meter is-tire"><span data-testid="hud-tire"></span><span class="hud-compound" data-testid="hud-compound"></span><span class="hud-wing" data-testid="hud-wing"></span>
      <div class="hud-bar"><i data-testid="hud-tire-bar"></i>${WORN_TIRES.map(
        ({ below }) => `<span class="hud-notch" style="left: ${below}%"></span>`
      ).join('')}</div></div>
    <div class="hud-meter is-fuel"><span data-testid="hud-fuel"></span>
      <div class="hud-bar"><i data-testid="hud-fuel-bar"></i></div></div>
    <div class="hud-stint" data-testid="hud-stint"></div>
    <div class="hud-pace" data-testid="hud-pace" hidden></div>
    <div class="hud-meter is-moves"><span>Moves</span><span data-testid="hud-budget"></span>
      <div class="hud-pips" data-testid="hud-pips"></div></div>
  </section>
  <details class="hud-menu" data-testid="hud-menu">
    <summary data-testid="hud-menu-toggle">Menu</summary>
    <div class="hud-menu-body">
      <button type="button" data-testid="hud-mute" aria-pressed="false">Sound: on</button>
      <button type="button" data-testid="hud-copy-debug">Copy debug</button>
      <button type="button" data-testid="hud-copy-bot-debug">Copy bot debug</button>
      <button type="button" data-testid="hud-copy-bot-debug-short">Copy bot debug (short)</button>
      <button type="button" data-testid="hud-fps-toggle" aria-pressed="false">FPS: off</button>
      <div class="hud-menu-keys">Keys: M sound, P frame rate,<br>F cell numbers, C hide the cars</div>
    </div>
  </details>
</div>
<div class="hud-replay-room"></div>
<button type="button" class="hud-drawer-toggle" data-testid="hud-drawer-toggle" aria-expanded="false">Standings<span class="hud-drawer-dot" data-testid="hud-drawer-dot" aria-label="Unread chat" hidden></span></button>
<div class="hud-right">
  <table class="hud-standings" data-testid="hud-standings">${HEAD}<tbody></tbody></table>
  <section class="hud-follow" data-testid="hud-follow" hidden>
    <div class="hud-follow-head"><span class="hud-chip" data-testid="hud-follow-chip"></span><span class="hud-follow-name" data-testid="hud-follow-name"></span><span class="hud-follow-sub">last lap</span>
      <button type="button" class="hud-follow-clear" data-testid="hud-follow-clear">All cars</button></div>
    <div class="hud-style" data-testid="hud-follow-driver"></div>
    <div class="hud-follow-scroll"><table class="hud-follow-moves" data-testid="hud-follow-moves"><thead><tr><th>Lap</th><th>Cells</th><th>Pts</th><th>Tire</th><th>Fuel</th></tr></thead><tbody></tbody></table></div>
  </section>
  <details class="hud-feed" data-testid="hud-feed"><summary>Race feed<span data-testid="hud-feed-filter"></span></summary><ol data-testid="hud-feed-list"></ol></details>
  <details class="hud-chat" data-testid="hud-chat" hidden>
    <summary>Chat<span class="hud-chat-unread" data-testid="hud-chat-unread" hidden></span></summary>
    <div class="hud-chat-body" data-testid="hud-chat-body"></div>
  </details>
</div>
<div class="hud-fps" data-testid="hud-fps" hidden></div>
<div class="hud-toast" data-testid="hud-toast" role="status" hidden></div>
<div class="hud-tooltip" data-testid="hud-tooltip" hidden></div>
<div class="hud-select" data-testid="hud-select" hidden>
  <div class="hud-select-info" data-testid="hud-select-info"></div>
  <div class="hud-select-actions">
    <button type="button" class="primary" data-testid="hud-select-confirm">Move here</button>
    <button type="button" data-testid="hud-select-cancel">Cancel</button>
  </div>
</div>
<pre class="hud-debug" data-testid="hud-debug" hidden></pre>
<div class="hud-rotate" data-testid="hud-rotate">Turn your phone sideways to race</div>
`;

export function mountHud(root: HTMLElement) {
  root.innerHTML = TEMPLATE;
  // The feed is the record of what the others did: open by default, except on a phone, where the drawer holds it (#92).
  if (!isCompactHud()) (q(root, 'hud-feed') as HTMLDetailsElement).open = true;
  // The full table of names, laps and gaps, one tap away. On a phone or a narrow window the race feed and the chat are in
  // that drawer too (DRAWER_QUERY).
  const toggle = q(root, 'hud-drawer-toggle');
  toggle.addEventListener('click', () => {
    const open = root.classList.toggle('is-drawer-open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  const send = (detail: HudCommand) =>
    window.dispatchEvent(new CustomEvent<HudCommand>('srp:hud-command', { detail }));
  // Buttons that only ask the scene for something: the picked target's card (tap to move), the board's own buttons and
  // the menu's tools for a problem report.
  const buttons = {
    'hud-select-confirm': 'confirm-move',
    'hud-select-cancel': 'cancel-move',
    'hud-skip': 'skip',
    'hud-setup': 'setup',
    'hud-fit': 'fit',
    'hud-copy-debug': 'copy-debug',
    'hud-copy-bot-debug': 'copy-bot-debug',
    'hud-copy-bot-debug-short': 'copy-bot-debug-short'
  } as const;
  for (const [id, type] of Object.entries(buttons)) {
    q(root, id).addEventListener('click', () => send({ type }));
  }
  // The menu closes like a menu: on a press anywhere else, and on Escape (the focus goes back to its button).
  const menu = q(root, 'hud-menu') as HTMLDetailsElement;
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (!menu.contains(event.target as Node)) menu.open = false;
    },
    true
  );
  // a copy answers with a toast, which the open menu would cover
  menu.addEventListener('click', (event) => {
    const id = (event.target as HTMLElement).dataset.testid;
    if (id?.startsWith('hud-copy')) menu.open = false;
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu.open) return;
    menu.open = false;
    q(root, 'hud-menu-toggle').focus();
  });
  // Follow a car (#135): a click on its plate or its standings row (rebuilt on every render), All cars to stop.
  onPlatePress(q(root, 'tower-list'), (carId) => send({ type: 'follow-car', carId }));
  q(root, 'hud-standings').addEventListener('click', (event) => {
    const row = (event.target as Element).closest<HTMLElement>('[data-car-id]');
    if (row) send({ type: 'follow-car', carId: Number(row.dataset.carId) });
  });
  q(root, 'hud-follow-clear').addEventListener('click', () =>
    send({ type: 'follow-car', carId: null })
  );
}

/** What the HUD asks the race scene to do (`srp:hud-command` on window). */
export type HudCommand =
  | { type: 'confirm-move' | 'cancel-move' | 'skip' | 'setup' | 'fit' }
  /** Problem reports: the race's state, or how the bots decided, to the clipboard. */
  | { type: 'copy-debug' | 'copy-bot-debug' | 'copy-bot-debug-short' }
  /** Follow this car (the one already followed: stop), null: follow nobody. */
  | { type: 'follow-car'; carId: number | null };

function q(root: Element, id: string): HTMLElement {
  return must(root.querySelector<HTMLElement>(`[data-testid="${id}"]`), `HUD element ${id}`);
}

function tbodyOf(table: HTMLElement): HTMLElement {
  return must(table.querySelector('tbody'), 'table body');
}

/** How much is left. The tires change at the first and the last mark where they slow the car (#283), the fuel at 40 and 20%. */
export function resourceLevel(resource: 'tire' | 'fuel', percent: number): 'ok' | 'warn' | 'crit' {
  const [crit, warn] = resource === 'tire' ? [WORN_TIRES[0].below, WORN_TIRES[2].below] : [20, 40];
  if (percent < crit) return 'crit';
  if (percent < warn) return 'warn';
  return 'ok';
}

/** m:ss for a countdown; rounds up so it reads 0:01 until the very end. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * "≈ 4.8 laps inside, 5.1 outside (~18 moves)": racing left until tire or fuel is empty, the stint all in the inside
 * lane and all in the outside one (#268). ", worn after 3.4" when the tires start to slow the car before that (#283).
 */
export function formatStint(stint: Omit<StintEstimate, 'cells'>): string {
  if (stint.moves < 0.5) return 'Empty: no stint left';
  const laps = (n: number) => (n < 0.1 ? '<0.1' : n.toFixed(1));
  const moves = `(~${Math.round(stint.moves)} moves)`;
  const worn = stint.lapsToWorn > 0 ? `, worn after ${laps(stint.lapsToWorn)}` : '';
  return `≈ ${laps(stint.lapsInside)} laps inside, ${laps(stint.lapsOutside)} outside ${moves}${worn}`;
}

/** "Max 8 a move - HEAVY - pace to the flag 7", or "Max 7 a move (worn tires)". */
export function paceText(car: Pick<HudCar, 'cap' | 'heavy' | 'pace' | 'tire'>): string {
  return [
    `Max ${car.cap} a move${car.cap === wornTireCap(car.tire) ? ' (worn tires)' : ''}`,
    car.heavy ? 'HEAVY (-1 pace)' : null,
    `pace to the flag: ${car.pace}`
  ]
    .filter(Boolean)
    .join(' · ');
}

const ADVICE_LABEL: Partial<Record<PitAdvice, string>> = {
  'pit-soon': 'Pit this lap',
  'pit-now': 'Pit now'
};

/** The cap that applies once tire or fuel is gone (raceEngine: zeroResourceMax), or null. */
export function resourceWarning(car: Pick<HudCar, 'tire' | 'fuel'>): string | null {
  const gone = [car.tire <= 0 ? 'tire' : null, car.fuel <= 0 ? 'fuel' : null].filter(Boolean);
  if (gone.length === 0) return null;
  return `Out of ${gone.join(' and ')}: max ${MOVE_BUDGET.zeroResourceMax} moves`;
}

/** Tooltip content for a hovered target: the move and what tire and fuel are left after it. */
function renderTooltip(tip: HTMLElement, h: HudHover) {
  const part = (label: 'tire' | 'fuel', before: number, cost: number) => {
    const after = Math.max(0, roundWear(before - cost)); // as the engine does
    const span = document.createElement('span');
    span.className = `hud-${resourceLevel(label, after)}`;
    span.append(...withValues(`${label} ${Math.round(before)}% → ${Math.round(after)}%`));
    span.lastElementChild?.classList.add('is-result');
    return { span, after, empty: after <= 0 };
  };
  const squeeze = h.squeezePassed
    ? `Push past ${h.squeezePassed} car${h.squeezePassed > 1 ? 's' : ''} (-${h.squeezePassed * SQUEEZE_TIRE_PER_CAR}% tire) - Move ${h.moveSpend} - `
    : null;
  const lanes = h.laneChanges ? ` (${h.laneChanges} lane changes)` : '';
  const nodes = withValues(squeeze ?? `Move ${h.moveSpend}${lanes} - `);
  if (h.isPit) {
    nodes.push('PIT stop: tire and fuel refilled');
  } else {
    const tire = part('tire', h.tireBefore, h.tireCost);
    const fuel = part('fuel', h.fuelBefore, h.fuelCost);
    nodes.push(tire.span, ' - ', fuel.span);
    if (h.fuelPerCell !== undefined) {
      const rate = document.createElement('div');
      rate.className = 'hud-tooltip-rate';
      const bend = h.bendTire ? ` (${h.bendTire.toFixed(1)} from the bend)` : '';
      rate.append(
        ...withValues(
          `uses ${h.tireCost.toFixed(1)} tire${bend}, ${h.fuelCost.toFixed(1)} fuel (${h.fuelPerCell.toFixed(2)} fuel a cell)`
        )
      );
      nodes.push(rate);
    }
    if (h.cornerTire) {
      const note = document.createElement('div');
      note.className = 'hud-warn hud-tooltip-warn';
      note.append(
        ...withValues(
          `Runs through the bend: +${h.cornerTire.toFixed(1)}% tire. Stop in it to save it.`
        )
      );
      nodes.push(note);
    }
    if (h.pushRisk !== undefined) {
      const note = document.createElement('div');
      note.className = 'hud-warn hud-tooltip-warn';
      note.append(
        ...withValues(
          `${h.pushBend ? 'Push in a bend' : 'Push'}: ${h.pushRisk}% lock-up (${LOCKUP_SHORT} cells short, -${LOCKUP_TIRE}% tire)`
        )
      );
      nodes.push(note);
    }
    if (h.drafted || h.slingshot) {
      const note = document.createElement('div');
      note.className = 'hud-tooltip-draft';
      note.textContent = h.slingshotCell
        ? 'Slingshot: free lane change, one cell further. Uses it up.'
        : h.slingshot
          ? 'Slingshot: one free lane change. Uses it up.'
          : 'Draft: less wear';
      nodes.push(note);
    }
    if (h.tucksIn) {
      const note = document.createElement('div');
      note.className = 'hud-tooltip-draft';
      note.textContent = 'Ends in the tow: less wear next move';
      nodes.push(note);
    }
    const empties = [
      tire.empty && h.tireBefore > 0 ? 'tire' : null,
      fuel.empty && h.fuelBefore > 0 ? 'fuel' : null
    ].filter(Boolean);
    if (empties.length > 0) {
      const warn = document.createElement('div');
      warn.className = 'hud-crit hud-tooltip-warn';
      warn.textContent = `Empties your ${empties.join(' and ')}: max ${MOVE_BUDGET.zeroResourceMax} moves next`;
      nodes.push(warn);
    } else if (h.wornCap !== undefined) {
      const worn = document.createElement('div');
      worn.className = 'hud-warn hud-tooltip-warn';
      worn.append(...withValues(`Wears your tires: max ${h.wornCap} a move next`));
      nodes.push(worn);
    }
  }
  tip.replaceChildren(...nodes);
}

/**
 * Puts a move's card (the hover tooltip, or the picked target's with its buttons) near its cell, inside the part of the
 * screen that shows, and off the other moves and the buttons as far as that goes. The positions are the HUD's own: both
 * lie over the board, so a phone browser that shifts its viewport moves them together.
 */
function placeMoveCard(root: HTMLElement, card: HTMLElement, move: HudHover, movesAt: ScreenPos[]) {
  const hud = root.getBoundingClientRect();
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return {
      left: r.left - hud.left,
      top: r.top - hud.top,
      right: r.right - hud.left,
      bottom: r.bottom - hud.top
    };
  };
  const at = { x: move.x - hud.left, y: move.y - hud.top };
  card.style.left = `${at.x}px`;
  card.style.top = `${at.y}px`;
  if (hud.width === 0) return; // the race screen is not shown: nothing to measure
  // the padding of #hud is the safe area (the notch, the home bar)
  const style = getComputedStyle(root);
  const inset = (side: string) => 8 + Number(style.getPropertyValue(side).replace('px', ''));
  const compact = isCompactHud();
  const myCar = boxOf(q(root, 'hud-card')); // the phone's top bar, the wall under a desktop's track
  const area = {
    left: Math.max(inset('padding-left'), boxOf(q(root, 'hud-tower')).right + 8),
    top: Math.max(inset('padding-top'), compact ? myCar.bottom + 8 : 0),
    right: hud.width - inset('padding-right'),
    bottom: Math.min(hud.height - inset('padding-bottom'), compact ? Infinity : myCar.top - 8)
  };
  card.style.maxWidth = `${Math.max(0, area.right - area.left)}px`;
  const around = (p: ScreenPos, r: number, below = r): Box => ({
    left: p.x - r,
    top: p.y - r,
    right: p.x + r,
    bottom: p.y + below
  });
  const parts = (selector: string, weight: number): KeepClear[] =>
    [...root.querySelectorAll(selector)].map((el) => ({ box: boxOf(el), weight }));
  const spot = placeCard({ width: card.offsetWidth, height: card.offsetHeight }, area, at, [
    { box: around(at, 18, 30), weight: 100 }, // the cell itself, and the finger on it
    ...movesAt.map((p) => ({ box: around({ x: p.x - hud.left, y: p.y - hud.top }, 9), weight: 1 })),
    ...parts('.hud-infield button, .hud-right > *', 3),
    ...parts('.hud-status > *, .hud-banner', 0.5)
  ]);
  card.style.left = `${spot.x}px`;
  card.style.top = `${spot.y}px`;
}

export function renderMute(root: Element, muted: boolean) {
  const button = q(root, 'hud-mute');
  button.textContent = muted ? 'Sound: off' : 'Sound: on';
  button.setAttribute('aria-pressed', String(muted));
}

/** The frame-rate readout (P key, `?fps`): the line shows `text` while `on`; the touch button follows the state. */
export function renderFps(root: Element, on: boolean, text: string) {
  const line = q(root, 'hud-fps');
  line.hidden = !on;
  line.textContent = on ? text : '';
  const button = q(root, 'hud-fps-toggle');
  button.textContent = on ? 'FPS: on' : 'FPS: off';
  button.setAttribute('aria-pressed', String(on));
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export type ToastKind = 'lap' | 'final' | 'slingshot' | 'draft' | 'worn' | 'info';

/** A short banner in the middle of the race screen ("Lap 2 / 5", "Final lap", "Slingshot!"). */
export function showToast(root: Element, text: string, kind: ToastKind = 'lap', ms = 2500) {
  const toast = q(root, 'hud-toast');
  toast.textContent = text;
  toast.className = `hud-toast is-${kind}`;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), ms);
}

/** "+5" cells behind the car ahead, or "+1L" once a whole lap or more behind. */
export function gapLabel(car: HudCar, ahead: HudCar | undefined, spineLen: number): string {
  if (!ahead) return '-';
  // progress is a lap position in fractions of a cell (#114); the label is whole cells
  const gap = Math.max(0, Math.round(ahead.progress - car.progress));
  return gap >= spineLen ? `+${Math.floor(gap / spineLen)}L` : `+${gap}`;
}

/** Lap column / card text: the lap the car is in, "Finished" once it crossed the line to end the race. */
function lapText(car: HudCar, raceLaps: number, short = false): string {
  if (car.finished) return short ? 'Fin' : 'Finished';
  return short ? `${car.lap}/${raceLaps}` : `Lap ${car.lap} / ${raceLaps}`;
}

export function bannerText(s: HudSnapshot): string {
  const winner = s.cars.find((c) => c.carId === s.winnerCarId);
  if (s.sandbox === 'edit') return 'Sandbox: editing - drag any car, E to play';
  if (s.finished) return `Race finished - ${winner ? winner.name : `Car ${s.winnerCarId}`} wins`;
  if (s.getReady) return 'Get ready';
  const active = s.cars.find((c) => c.carId === s.activeCarId);
  if (!active) return '';
  if (active.carId === s.myCarId && s.canControl && s.boxedIn) {
    if (s.pitExitBlocked) {
      return `Pit exit blocked - push out (-${SQUEEZE_TIRE_PER_CAR}% tire per car) or skip`;
    }
    return `Boxed in - push past (-${SQUEEZE_TIRE_PER_CAR}% tire per car) or skip`;
  }
  if (active.carId === s.myCarId && s.canControl && s.pitOrSkip) {
    return 'Boxed in - skip, or go into the pits';
  }
  if (active.carId === s.myCarId && s.canControl && s.pitLaneBlocked) {
    return 'Pit lane blocked - skip and wait a turn';
  }
  if (s.carsMoving && active.carId === s.myCarId) return 'The other cars are moving';
  if (active.carId === s.myCarId) {
    return s.canControl ? 'Your turn - drag your car' : 'Waiting for the server';
  }
  const who = active.isBot ? `Car ${active.carId} (bot) is playing` : `Waiting for ${active.name}`;
  const ahead = s.myCarId === null ? -1 : s.toPlay.indexOf(s.myCarId);
  if (ahead < 1) return who;
  return `${who} - you play ${ahead === 1 ? 'next' : `in ${ahead}`}`;
}

function setMeter(
  valueEl: HTMLElement,
  barEl: HTMLElement,
  resource: 'tire' | 'fuel',
  percent: number
) {
  const pct = Math.max(0, Math.min(100, percent));
  const label = resource === 'tire' ? 'Tire' : 'Fuel';
  valueEl.replaceChildren(...withValues(`${label} ${Math.round(pct)}%`));
  barEl.style.width = `${pct}%`;
  const level = resourceLevel(resource, pct);
  valueEl.className = `hud-${level}`;
  barEl.className = `hud-${level}`;
}

function nameCell(car: HudCar): string | HTMLElement {
  if (!car.style) return car.name;
  const span = document.createElement('span');
  span.className = 'hud-style';
  span.textContent = ` · ${car.style}`;
  const cell = document.createElement('span');
  cell.append(car.name, span);
  return cell;
}

function colorChip(car: HudCar): HTMLElement {
  const chip = document.createElement('span');
  chip.className = 'hud-chip';
  chip.style.background = car.color;
  return chip;
}

/** `badge` is what stands for the car beside its name: a color chip, or its number plate on the results. */
function fillStandings(
  tbody: Element,
  cars: HudCar[],
  s: HudSnapshot,
  rowId: string,
  badge: (car: HudCar) => Element = colorChip
) {
  tbody.replaceChildren(
    ...cars.map((car, i) => {
      const tr = document.createElement('tr');
      tr.dataset.testid = rowId;
      tr.dataset.carId = String(car.carId);
      tr.classList.toggle('is-me', car.carId === s.myCarId);
      tr.classList.toggle('is-followed', car.carId === s.follow?.carId);
      tr.classList.toggle('is-active', !s.finished && car.carId === s.activeCarId);
      tr.classList.toggle('is-played', !s.finished && !s.toPlay.includes(car.carId));
      tr.classList.toggle('is-out', car.state === 'DNF');
      const icon = car.state === 'DNF' ? 'DNF' : car.state === 'PITTING' ? 'PIT' : '';
      const cells: Array<string | Element> = [
        String(i + 1),
        badge(car),
        nameCell(car),
        lapText(car, s.raceLaps, true),
        gapLabel(car, cars[i - 1], s.spineLen),
        icon
      ];
      for (const content of cells) {
        const td = document.createElement('td');
        td.append(content);
        tr.append(td);
      }
      return tr;
    })
  );
}

/** The lap on top of the tower: my car's, or the leader's with no car of my own. */
function renderLap(root: Element, car: HudCar | undefined, raceLaps: number) {
  if (!car) return;
  const text = lapText(car, raceLaps);
  if (q(root, 'hud-lap').textContent === text) return;
  q(root, 'hud-lap').textContent = text;
  const sign = q(root, 'tower-lap');
  sign.replaceChildren(bulbs(`${car.lap}/${raceLaps}`));
  sign.classList.toggle('is-finished', car.finished);
}

/** A plate in words: what its row of the table shows, and what its marks mean. */
function carLabel(car: HudCar, place: number, s: HudSnapshot): string {
  return [
    `P${place + 1}: ${car.name}${car.style ? ` · ${car.style}` : ''}`,
    car.carId === s.myCarId ? 'your car' : null,
    lapText(car, s.raceLaps),
    place > 0 ? `gap ${gapLabel(car, s.cars[place - 1], s.spineLen)}` : null,
    car.state === 'DNF' ? 'out of the race' : car.state === 'PITTING' ? 'in the pits' : null,
    s.finished
      ? null
      : car.carId === s.activeCarId
        ? 'playing now'
        : s.toPlay.includes(car.carId)
          ? null
          : 'has played this round'
  ]
    .filter(Boolean)
    .join(', ');
}

export function renderHud(root: HTMLElement, s: HudSnapshot) {
  const me = s.cars.find((c) => c.carId === s.myCarId);
  root.classList.toggle('is-zoomed', Boolean(s.zoomedIn));
  const banner = q(root, 'hud-banner');
  // "Your turn - drag your car": what is going on in large letters, then the rest under it (style.css hides the dash)
  const [, title = '', dash = '', rest = ''] = /^(.*?)( - )(.*)$/.exec(bannerText(s)) ?? [
    '',
    bannerText(s)
  ];
  banner.replaceChildren(
    ...[title, dash, rest].filter(Boolean).map((part, i) => {
      const el = document.createElement(['b', 'i', 'span'][i] ?? 'span');
      el.textContent = part;
      return el;
    })
  );
  banner.className = `hud-banner${s.finished ? ' is-finished' : s.canControl ? (s.boxedIn || s.pitOrSkip || s.pitLaneBlocked ? ' is-mine is-boxed' : ' is-mine') : ''}`;

  (q(root, 'hud-skip') as HTMLButtonElement).disabled = !s.canSkip;
  q(root, 'hud-setup').hidden = !s.canSetup;
  q(root, 'hud-fit').hidden = !s.zoomedIn;

  renderLap(root, me ?? s.cars[0], s.raceLaps);
  renderTower(q(root, 'tower-list'), s, (car, place) => carLabel(car, place, s));
  q(root, 'hud-card').hidden = !me;
  q(root, 'hud-status').hidden = !me;
  if (me) {
    q(root, 'hud-chip').style.background = me.color;
    q(root, 'hud-name').textContent = me.name;
    q(root, 'hud-lap-hint').hidden = me.lap > 0 || me.finished;
    q(root, 'hud-position').textContent = `P${s.cars.indexOf(me) + 1} / ${s.cars.length}`;
    setMeter(q(root, 'hud-tire'), q(root, 'hud-tire-bar'), 'tire', me.tire);
    setMeter(q(root, 'hud-fuel'), q(root, 'hud-fuel-bar'), 'fuel', me.fuel);
    const compound = q(root, 'hud-compound');
    compound.textContent = me.compound === 'medium' ? 'MED' : me.compound.toUpperCase();
    compound.title = `${me.compound} tires`;
    compound.className = `hud-compound is-${me.compound}`;
    const wing = q(root, 'hud-wing');
    wing.textContent = me.wing === 'medium' ? 'MED' : me.wing.toUpperCase();
    wing.title = `${me.wing} wing`;
    q(root, 'hud-budget').replaceChildren(...withValues(`${me.remaining} / ${me.budget}`));
    q(root, 'hud-stint').replaceChildren(...withValues(formatStint(me.stint)));
    const pace = q(root, 'hud-pace');
    pace.hidden = me.cap === undefined;
    pace.replaceChildren(...withValues(paceText(me)));
    pace.classList.toggle('is-heavy', me.heavy === true);
    const draft = q(root, 'hud-draft');
    const ready = me.draftTurns >= DRAFT_SLINGSHOT_TURNS;
    draft.hidden = !me.drafting;
    // the long chip, and the short one of a phone (style.css picks one)
    const run = Math.min(me.draftTurns, DRAFT_SLINGSHOT_TURNS);
    q(draft, 'hud-draft-long').textContent = ready
      ? 'In the tow - slingshot ready'
      : `In the tow ${run}/${DRAFT_SLINGSHOT_TURNS}`;
    q(draft, 'hud-draft-short').textContent = ready
      ? '» SLINGSHOT'
      : `» DRAFT ${run}/${DRAFT_SLINGSHOT_TURNS}`;
    draft.classList.toggle('is-ready', me.drafting && ready);
    // a pulse when the chip appears or its count goes up (CSS: none under prefers-reduced-motion)
    const towState = me.drafting ? String(run) : '';
    if (towState !== '' && towState !== draft.dataset.state) {
      draft.classList.remove('is-pulse');
      void draft.offsetWidth; // restart the animation when it was still running
      draft.classList.add('is-pulse');
    }
    draft.dataset.state = towState;
    const advice = q(root, 'hud-advice');
    const label = ADVICE_LABEL[me.advice];
    advice.hidden = !label;
    advice.textContent = label ?? '';
    advice.className = `hud-advice is-${me.advice}`;
    const warning = q(root, 'hud-warning');
    const warn = resourceWarning(me);
    warning.hidden = warn === null;
    warning.textContent = warn ?? '';
    q(root, 'hud-pips').replaceChildren(
      ...me.cycle.map((spent, i) => {
        const pip = document.createElement('i');
        pip.dataset.testid = 'hud-pip';
        pip.textContent = String(spent);
        pip.className = i === me.cycleIndex ? 'is-current' : spent > 0 ? 'is-used' : '';
        return pip;
      })
    );
    const state = q(root, 'hud-state');
    state.hidden = me.state !== 'PITTING' && me.state !== 'DNF';
    state.textContent =
      me.state === 'DNF' ? 'DNF' : `PITTING ${me.pitTurns} turn${me.pitTurns === 1 ? '' : 's'}`;
  }

  fillStandings(tbodyOf(q(root, 'hud-standings')), s.cars, s, 'hud-standing-row');

  const feed = q(root, 'hud-feed-list');
  feed.replaceChildren(
    ...s.log.map((line) => {
      const li = document.createElement('li');
      li.textContent = line.text;
      li.className = `is-${line.kind}${line.mine ? ' is-mine' : ''}`;
      return li;
    })
  );
  feed.scrollTop = feed.scrollHeight; // newest line at the bottom, in view
  renderFollow(root, s);

  const tip = q(root, 'hud-tooltip');
  tip.hidden = !s.hover;
  if (s.hover) {
    const h = s.hover;
    renderTooltip(tip, h);
    placeMoveCard(root, tip, h, s.movesAt ?? []);
  }
  placeInfieldPanel(root); // its texts and buttons are up to date now
  const card = q(root, 'hud-select');
  card.hidden = !s.selection;
  root.classList.toggle('is-picking', Boolean(s.selection));
  if (s.selection) {
    renderTooltip(q(card, 'hud-select-info'), s.selection);
    const risk = s.selection.pushRisk;
    q(card, 'hud-select-confirm').textContent = s.selection.isPit
      ? 'Pit here'
      : risk !== undefined
        ? `Push here (${risk}% lock-up${s.selection.pushBend ? ', bend' : ''})`
        : 'Move here';
    // In the infield (style.css) when it fits there, clear of every move; else beside its cell. Its width is the infield's
    // to limit, and it may lie on the pit boxes nobody can pick now: it is gone after the choice.
    card.removeAttribute('style');
    const infield = infieldOf(root);
    const tooHigh =
      infield &&
      !fitsInfield({ width: 0, height: card.offsetHeight }, { ...infield, kerb: 3 * infield.kerb });
    const r = card.getBoundingClientRect();
    const onMove = (s.movesAt ?? []).some(
      (p) => p.x > r.left - 9 && p.x < r.right + 9 && p.y > r.top - 9 && p.y < r.bottom + 9
    );
    if (root.classList.contains('is-floating') || tooHigh || onMove) {
      root.classList.remove('is-picking');
      placeMoveCard(root, card, s.selection, s.movesAt ?? []);
    }
  }
  const dbg = q(root, 'hud-debug');
  dbg.hidden = s.debugText === null;
  dbg.textContent = s.debugText ?? '';
}

/** The followed car's panel: its moves over its last lap, newest first; the feed's title says whose lines it shows. */
function renderFollow(root: HTMLElement, s: HudSnapshot) {
  const followedId = s.follow?.carId;
  const car = s.cars.find((c) => c.carId === followedId);
  const panel = q(root, 'hud-follow');
  panel.hidden = !car;
  q(root, 'hud-feed-filter').textContent = car ? ` · ${car.name}` : '';
  q(root, 'hud-drawer-toggle').classList.toggle('is-following', car !== undefined);
  if (!car || !s.follow) return;
  q(root, 'hud-follow-chip').style.background = car.color;
  q(root, 'hud-follow-name').textContent = car.name;
  const driver = q(root, 'hud-follow-driver');
  driver.hidden = !car.styleLine;
  driver.textContent = car.styleLine ? `${car.style}: ${car.styleLine}` : '';
  const row = (...cells: Array<string | [string, number]>) => {
    const tr = document.createElement('tr');
    tr.dataset.testid = 'hud-follow-row';
    for (const cell of cells) {
      const td = document.createElement('td');
      const [text, span] = typeof cell === 'string' ? [cell, 1] : cell;
      td.textContent = text;
      td.colSpan = span;
      tr.append(td);
    }
    return tr;
  };
  const used = (percent: number) => `-${Math.round(percent)}%`;
  const rows = [...s.follow.moves]
    .reverse()
    .map((m) =>
      row(
        String(m.lap),
        `+${m.cells}`,
        m.moveSpend === null ? '-' : String(m.moveSpend),
        ...(m.pit ? [['Pit stop', 2] as [string, number]] : [used(m.tireUsed), used(m.fuelUsed)])
      )
    );
  tbodyOf(q(root, 'hud-follow-moves')).replaceChildren(
    ...(rows.length > 0 ? rows : [row(['No moves yet', 5])])
  );
}

/** Final standings for the results overlay. */
export function renderResults(root: HTMLElement, s: HudSnapshot) {
  const podium = root.querySelector<HTMLElement>('[data-testid="results-podium"]');
  if (podium) renderPodium(podium, s.cars, s.myCarId);
  fillStandings(
    tbodyOf(q(root, 'results-standings')),
    s.cars,
    { ...s, finished: true, follow: null },
    'results-row',
    (car) => carPlate(car.carId)
  );
}
