// The race start (#388): five lights come on, go out, then the green flag. Only a picture over the board: it takes
// no pointer and nothing waits for it. When it plays is `RaceSession.takeStart`'s.
import { play } from './sound';

const LIGHTS = 5;
/** Every time of the sequence in ms: 2.4 s in all, to tune by eye. */
const STEP_MS = 220;
const OUT_MS = 1400;
const GREEN_MS = 1600;
const END_MS = 2400;

/**
 * Plays the start in `root` and returns what takes it down. A tap or a key ends it too. `still` (the device asks for
 * less motion) shows only the green flag, for as long as it would have flown. `go` is called once, at the green flag
 * or at the tap or key that ends the lights before it; taking them down with the returned function does not call it.
 */
export function showStartLights(root: Element, still: boolean, go: () => void): () => void {
  const box = document.createElement('div');
  box.className = 'start-lights';
  box.dataset.testid = 'start-lights';
  box.setAttribute('role', 'status');
  const row = document.createElement('div');
  row.className = 'start-row';
  row.setAttribute('aria-hidden', 'true');
  const lamps = Array.from({ length: LIGHTS }, () => document.createElement('i'));
  row.append(...lamps);
  root.append(box);

  let gone = false;
  const signal = () => {
    if (gone) return;
    gone = true;
    go();
  };
  const timers: Array<ReturnType<typeof setTimeout>> = [];
  const after = (ms: number, what: () => void) => timers.push(setTimeout(what, ms));
  const stop = () => {
    for (const timer of timers) clearTimeout(timer);
    window.removeEventListener('pointerdown', end, true);
    window.removeEventListener('keydown', onKey, true);
    box.remove();
  };
  const end = () => {
    stop();
    signal();
  };
  // a held key (Enter on the setup's Confirm) is not a new press
  const onKey = (event: KeyboardEvent) => {
    if (!event.repeat) end();
  };
  const green = () => {
    const flag = document.createElement('b');
    flag.textContent = 'GO!';
    box.replaceChildren(flag);
    play('green');
    signal();
  };

  window.addEventListener('pointerdown', end, true);
  window.addEventListener('keydown', onKey, true);
  if (still) {
    green();
    after(END_MS - GREEN_MS, stop);
    return stop;
  }
  box.append(row);
  lamps.forEach((lamp, i) =>
    after(i * STEP_MS, () => {
      lamp.className = 'is-on';
      play('light');
    })
  );
  after(OUT_MS, () => {
    for (const lamp of lamps) lamp.className = '';
  });
  after(GREEN_MS, green);
  after(END_MS, stop);
  return stop;
}
