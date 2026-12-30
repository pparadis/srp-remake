/**
 * The race screen's compact layout (a phone in landscape): the car card is a top bar, and the standings
 * table, the race feed and the chat are in a drawer.
 * `src/style.css` uses the same media query; keep the two in step.
 */
export const COMPACT_HUD_QUERY = '(max-height: 500px)';

export function isCompactHud(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(COMPACT_HUD_QUERY).matches;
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
  size: { width: number; height: number },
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
