// The line under the Laps field of the race setup and the lobby (#297). The race engine is loaded here, on demand, so
// the home page stays without it.
import { MAX_RACE_LAPS } from '../game/race/limits';
import type { RaceOutlook } from '../game/race/race_outlook';
import { trackOfJson } from '../game/types/track';

/** One car on a clear track: in traffic a long race takes more turns and stops, hence "at least". */
export function outlookText({ turns, stops, compound }: RaceOutlook): string {
  const pits =
    stops === 0 ? `no stop on ${compound}` : `at least ${stops} stop${stops === 1 ? '' : 's'}`;
  return `Clear track: about ${turns} turns, ${pits}.`;
}

const known = new Map<string, string>();
/** The track and laps each line shows or is working out. */
const asked = new WeakMap<HTMLElement, string>();

/**
 * Writes the outlook of `laps` (the field's text) on `trackId` into `node`; nothing for a lap count the race would not
 * take, or when it cannot be worked out. `visible` stops the work once the page has gone elsewhere.
 */
export async function showLapsHint(
  node: HTMLElement,
  trackId: string,
  laps: string,
  visible: () => boolean = () => true
): Promise<void> {
  const count = Number(laps);
  const valid = Number.isInteger(count) && count >= 1 && count <= MAX_RACE_LAPS;
  const key = valid ? `${trackId}/${count}` : '';
  if (asked.get(node) === key) return;
  asked.set(node, key);
  // only a change of text is announced
  const write = (text: string) => {
    if (node.textContent !== text) node.textContent = text;
  };
  write(known.get(key) ?? '');
  if (!valid || known.has(key)) return;
  const wanted = () => asked.get(node) === key && visible();
  try {
    // not `importFresh`, unlike the other lazy chunks: its reload would wipe a half filled setup, for a line that only informs
    const { raceOutlook } = await import('../game/race/race_outlook');
    const url = `${import.meta.env.BASE_URL}tracks/${encodeURIComponent(trackId)}.json`;
    const track = trackOfJson(await (await fetch(url)).json());
    const outlook = wanted() ? await raceOutlook(track, count, wanted) : null;
    if (outlook) known.set(key, outlookText(outlook));
  } catch {
    // no line; the race itself says what is wrong
  }
  if (asked.get(node) !== key) return;
  const text = known.get(key);
  if (text) write(text);
  // asked again next time
  else asked.delete(node);
}
