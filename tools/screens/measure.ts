// The measuring every screen shares. `measure` runs inside the page, so it uses nothing from outside itself.

export interface Problem {
  kind: 'cut off' | 'covered' | 'covers' | 'small to tap' | 'small text box' | 'moved' | 'resized';
  element: string;
  numbers: string;
}

export interface Measure {
  /** The part of the page that is in front: a panel over the board, or the whole page. */
  root: string;
  /** A phone or a tablet: 44 px to tap, 16 px text boxes. */
  touch: boolean;
  /** The safe area the browser was told to pretend (a notch, the home bar). */
  safe: { top: number; right: number; bottom: number; left: number };
  /** The screen position of every track cell, and of the moves that can be picked. */
  cells: { id: string; x: number; y: number }[];
  moves: { id: string; x: number; y: number }[];
  /** The card of a move, when one should be up. */
  card?: string;
}

export function measure({ root, touch, safe, cells, moves, card }: Measure): Problem[] {
  const problems: Problem[] = [];
  const [width, height] = [window.innerWidth, window.innerHeight];
  const name = (el: Element) => {
    const id = el.getAttribute('data-testid') ?? (el.id || undefined);
    const text = el.textContent?.trim().replace(/\s+/g, ' ').slice(0, 30);
    const tag = `${el.tagName.toLowerCase()}${el.classList[0] ? `.${el.classList[0]}` : ''}`;
    return `${id ?? tag}${text ? ` "${text}"` : ''}`;
  };
  const box = (r: DOMRect) =>
    `x ${Math.round(r.left)}..${Math.round(r.right)}, y ${Math.round(r.top)}..${Math.round(r.bottom)}`;
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    return (
      r.width > 2 &&
      r.height > 2 &&
      !el.closest('.visually-hidden') &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  };
  const scrolls = (el: Element, axis: 'x' | 'y') => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const style = getComputedStyle(p);
      const overflow = axis === 'x' ? style.overflowX : style.overflowY;
      const more =
        axis === 'x' ? p.scrollWidth > p.clientWidth : p.scrollHeight > p.clientHeight + 1;
      if (more && /auto|scroll/.test(overflow)) return true;
    }
    const page = document.documentElement;
    const locked = [page, document.body].some((p) => getComputedStyle(p).overflowY === 'hidden');
    return axis === 'y' && !locked && page.scrollHeight > height + 1;
  };

  // the box that cuts an element off with `overflow: hidden`, which no one can scroll; asked before anything is scrolled
  const clipper = (el: Element) => {
    const r = el.getBoundingClientRect();
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (/auto|scroll/.test(`${style.overflowX} ${style.overflowY}`)) return null;
      const b = p.getBoundingClientRect();
      const x = style.overflowX !== 'visible' && (r.left < b.left - 1 || r.right > b.right + 1);
      const y = style.overflowY !== 'visible' && (r.top < b.top - 1 || r.bottom > b.bottom + 1);
      if (x || y) return p;
    }
    return null;
  };

  const front = document.querySelector(root);
  if (!front) return [{ kind: 'cut off', element: root, numbers: 'not on the page' }];
  const all = [front, ...front.querySelectorAll('*')].filter(shown);
  const isControl = (el: Element) =>
    el.matches('button, input:not([type=hidden]), select, textarea, summary, a[href]');
  const hasText = (el: Element) =>
    !el.closest('option, svg') &&
    [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
  // the frame-rate and error readouts are developer's tools
  const parts = all.filter(
    (el) => (isControl(el) || hasText(el)) && !el.closest('#crashReport, #renderProbe')
  );

  for (const el of parts) {
    const r = el.getBoundingClientRect();
    const cut = clipper(el);
    if (cut) {
      const numbers = `${box(r)}, by ${name(cut)} ${box(cut.getBoundingClientRect())}`;
      problems.push({ kind: 'cut off', element: name(el), numbers });
    }
    const outX = r.left < safe.left - 1 || r.right > width - safe.right + 1;
    const outY = r.top < safe.top - 1 || r.bottom > height - safe.bottom + 1;
    if ((outX && !scrolls(el, 'x')) || (outY && !scrolls(el, 'y'))) {
      const area = `${safe.left}..${width - safe.right} x ${safe.top}..${height - safe.bottom}`;
      problems.push({ kind: 'cut off', element: name(el), numbers: `${box(r)}, safe ${area}` });
    }
  }

  for (const el of parts.filter(isControl)) {
    // a checkbox is tapped on its label
    const target = el.matches('[type=checkbox], [type=radio]') ? (el.closest('label') ?? el) : el;
    const r = target.getBoundingClientRect();
    if (touch && Math.min(r.width, r.height) < 43.5) {
      const numbers = `${Math.round(r.width)}x${Math.round(r.height)} px`;
      problems.push({ kind: 'small to tap', element: name(el), numbers });
    }
    if (touch && el.matches('input, select, textarea')) {
      const size = Number(getComputedStyle(el).fontSize.replace('px', ''));
      const typed = !el.matches('[type=checkbox], [type=radio], [type=range], [type=button]');
      if (typed && size < 16) {
        problems.push({ kind: 'small text box', element: name(el), numbers: `${size} px font` });
      }
    }
    // what takes a tap in its middle: the control itself, unless something lies on it (a disabled one lets taps through)
    if (el.matches(':disabled')) continue;
    if (scrolls(el, 'y')) el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const now = el.getBoundingClientRect();
    const top = document.elementFromPoint(now.left + now.width / 2, now.top + now.height / 2);
    if (top && !target.contains(top) && !top.contains(el)) {
      problems.push({
        kind: 'covered',
        element: name(el),
        numbers: `by ${name(top)}, ${box(now)}`
      });
    }
  }

  const inside = (r: DOMRect, p: { x: number; y: number }) =>
    p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom;
  for (const cell of cells) {
    const offX = cell.x < safe.left || cell.x > width - safe.right;
    if (offX || cell.y < safe.top || cell.y > height - safe.bottom) {
      const numbers = `at ${Math.round(cell.x)},${Math.round(cell.y)}`;
      problems.push({ kind: 'cut off', element: `cell ${cell.id}`, numbers });
    }
  }

  // By where things are drawn, not by what takes the tap: a disabled button, a text or the gap between two buttons lets
  // a tap through and still hides what is under it. A card hides moves; the rest of the HUD hides no cell at all. Not by
  // a list of names, or the next thing added to the HUD is not looked at. A toast is up for a moment and may hide some.
  const drawn = (el: Element) =>
    (isControl(el) || hasText(el) || getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)') &&
    shown(el) &&
    !el.closest('.hud-toast, #renderProbe');
  const hud = card
    ? [...document.querySelectorAll(card)].filter(shown)
    : [...document.querySelectorAll('#hud *, #connectionBanner, #statusLine')].filter(drawn);
  // the outermost only: a panel, not also each text in it
  const over = hud.filter((el) => !hud.some((other) => other !== el && other.contains(el)));
  for (const el of over) {
    const r = el.getBoundingClientRect();
    const ids = (card ? moves : cells).filter((p) => inside(r, p)).map((p) => p.id);
    if (ids.length > 0) {
      const some =
        ids.length > 4 ? `${ids.slice(0, 4).join(' ')} and ${ids.length - 4} more` : ids.join(' ');
      const numbers = `${card ? 'moves' : 'cells'} ${some}, ${box(r)}`;
      problems.push({ kind: 'covers', element: name(el), numbers });
    }
  }

  if (card) {
    const el = document.querySelector(card);
    if (!el || !shown(el)) {
      return [...problems, { kind: 'cut off', element: card, numbers: 'no card' }];
    }
    const r = el.getBoundingClientRect();
    for (const other of document.querySelectorAll('#hud button, #hud summary, .hud-card')) {
      if (el.contains(other) || !shown(other)) continue;
      const o = other.getBoundingClientRect();
      const x = Math.min(r.right, o.right) - Math.max(r.left, o.left);
      const y = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
      if (x > 1 && y > 1) {
        const numbers = `${Math.round(x)}x${Math.round(y)} px, card ${box(r)}`;
        problems.push({ kind: 'covers', element: `${name(el)} on ${name(other)}`, numbers });
      }
    }
  }
  return problems;
}
