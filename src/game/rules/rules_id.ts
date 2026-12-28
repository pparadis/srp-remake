/**
 * Which rules a race was played under. Stored with every race (the `rulesVersion` field of its log, `rules_version` in
 * the database) and sent by a page that plays online. Never shown to a player, and no code asks which id it is, only
 * whether it is this one. A change to the rules sets it to that day's date; see "Changing a rule" in AGENTS.md.
 */
export const RULES_ID = '2026-12-27c';

/** What a page is told when it and the server play other rules: one of the two is older, and a reload fixes the page. */
export const OTHER_RULES_MESSAGE =
  'the game was updated. Reload the page to play online (if this stays, try again in a few minutes)';

/** Why a race cannot be replayed, or null when it can: the engine only rebuilds a race played under its own rules. */
export function replayBlock(rulesId: string): string | null {
  return rulesId === RULES_ID
    ? null
    : 'This race was played before the rules changed: its result is kept, but it has no recap or replay any more.';
}
