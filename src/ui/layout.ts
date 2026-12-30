/**
 * The race screen's compact layout (a phone in landscape): the car card is a top bar, and the standings
 * table, the race feed and the chat are in a drawer.
 * `src/style.css` uses the same media query; keep the two in step.
 */
export const COMPACT_HUD_QUERY = '(max-height: 500px)';

export function isCompactHud(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(COMPACT_HUD_QUERY).matches;
}

/**
 * The screens where the standings table, the race feed and the chat are a drawer behind the Standings button, over the
 * track: the compact ones, and those too narrow for the tower, a track and a column. Keep it in step with `src/style.css`.
 */
export const DRAWER_QUERY = `${COMPACT_HUD_QUERY}, (max-width: 1000px)`;

export function hasDrawer(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DRAWER_QUERY).matches;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Whether something `needed` large can stand in the middle of the infield with no button on a cell: it may lie on the
 * `kerb` above and below, where the lanes and the pit boxes begin.
 */
export function fitsInfield(needed: Size, infield: Size & { kerb: number }): boolean {
  return needed.width <= infield.width && needed.height <= infield.height + 2 * infield.kerb;
}

/** The infield of the fitted track as RaceScene wrote it on `hud`; null before it has (and in jsdom). */
export function infieldOf(hud: HTMLElement): (Size & { kerb: number }) | null {
  const read = (name: string) =>
    Number(hud.style.getPropertyValue(`--infield-${name}`).replace('px', ''));
  const height = read('h');
  return height > 0 ? { width: read('w'), height, kerb: read('kerb') } : null;
}

/**
 * Puts "Your turn", the chips and the buttons in the infield when they fit there as they are now, else at the bottom of
 * the board (`is-low`), where they stand on a zoomed board too (`is-zoomed`). `is-floating`: at the bottom, whatever the
 * reason. Call it when the texts, the buttons or the infield change.
 * Once low they stay low while the window and the infield keep their size: online the texts change every turn, and the
 * panel jumped with them. A new race forgets it (`data-low-at`), and so does the race scene when the track had to shrink.
 */
export function placeInfieldPanel(hud: HTMLElement) {
  const infield = infieldOf(hud);
  const panel = hud.querySelector('.hud-infield');
  hud.classList.remove('is-floating'); // measured as it stands in the infield
  const at =
    infield && `${window.innerWidth}x${window.innerHeight} ${infield.width}x${infield.height}`;
  let low = hud.dataset.lowAt === at;
  if (!low && infield && panel) {
    const parts = [...panel.children]
      .filter((el) => getComputedStyle(el).position !== 'absolute')
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.height > 0);
    if (parts.length > 0) {
      const top = Math.min(...parts.map((r) => r.top));
      const height = Math.max(...parts.map((r) => r.bottom)) - top;
      low = !fitsInfield({ width: Math.max(...parts.map((r) => r.width)), height }, infield);
    }
  }
  if (low && at) hud.dataset.lowAt = at;
  else delete hud.dataset.lowAt;
  hud.classList.toggle('is-low', low);
  hud.classList.toggle('is-floating', low || hud.classList.contains('is-zoomed'));
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Something a card should not cover, and how bad it is when it does. */
export interface KeepClear {
  box: Box;
  weight: number;
}

/**
 * Where a card about the point `at` goes: always inside `area`, over as little of `keepClear` as possible, then as close
 * to the point as possible (above it when that is equal: a finger covers what is below).
 */
export function placeCard(
  size: Size,
  area: Box,
  at: { x: number; y: number },
  keepClear: readonly KeepClear[]
): { x: number; y: number } {
  const maxX = Math.max(area.left, area.right - size.width);
  const maxY = Math.max(area.top, area.bottom - size.height);
  const step = 8;
  let best = { x: area.left, y: area.top };
  let bestCost = Infinity;
  for (let gridY = area.top; gridY < maxY + step; gridY += step) {
    const y = Math.min(gridY, maxY);
    for (let gridX = area.left; gridX < maxX + step; gridX += step) {
      const x = Math.min(gridX, maxX);
      const right = x + size.width;
      const bottom = y + size.height;
      let covered = 0;
      for (const { box, weight } of keepClear) {
        if (x < box.right && right > box.left && y < box.bottom && bottom > box.top) {
          covered += weight;
        }
      }
      const gap = Math.hypot(
        Math.max(x - at.x, at.x - right, 0),
        Math.max(y - at.y, at.y - bottom, 0)
      );
      const cost = covered * 10_000 + gap + (y > at.y ? 10 : 0);
      if (cost < bestCost) {
        bestCost = cost;
        best = { x, y };
      }
    }
  }
  return best;
}

export type HudDock = 'left' | 'right' | 'top' | 'bottom';

/**
 * Space the DOM HUD takes from each side of the canvas, in canvas pixels. Each panel says where it docks with the
 * `--hud-dock` CSS property (style.css sets it per layout); panels without one (drawer, tooltip) float over the track.
 * The padding of `hud` is the safe area (a notch, the home bar): kept clear too.
 */
export function hudGutters(hud: Element, canvas: DOMRect, gap = 10): Record<HudDock, number> {
  const style = getComputedStyle(hud);
  const inset = (side: HudDock) =>
    Number(style.getPropertyValue(`padding-${side}`).replace('px', ''));
  const gutters = {
    left: inset('left'),
    right: inset('right'),
    top: inset('top'),
    bottom: inset('bottom')
  };
  for (const el of Array.from(hud.children)) {
    const dock = getComputedStyle(el).getPropertyValue('--hud-dock').trim();
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (dock === 'left') gutters.left = Math.max(gutters.left, r.right - canvas.left + gap);
    else if (dock === 'right') gutters.right = Math.max(gutters.right, canvas.right - r.left + gap);
    else if (dock === 'top') gutters.top = Math.max(gutters.top, r.bottom - canvas.top + gap);
    // half the gap: the buttons are short, and a phone needs the height for the track
    else if (dock === 'bottom') {
      gutters.bottom = Math.max(gutters.bottom, canvas.bottom - r.top + gap / 2);
    }
  }
  return gutters;
}
