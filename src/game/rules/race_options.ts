// The named options a player switches on for one race (#267), off by default. Chosen when the race is made, never changed
// during it, and absent from the race when nothing is on. A new option is a name here and its text below.
export const RACE_OPTIONS = ['corners', 'push_limit'] as const;
export type RaceOption = (typeof RACE_OPTIONS)[number];

export const RACE_OPTION_TEXT: Record<
  RaceOption,
  { label: string; hint: string; noEffect?: { trackIds: readonly string[]; note: string } }
> = {
  corners: {
    label: 'Corner tire wear',
    hint: 'Driving through a whole bend in one move costs extra tire. Stop in it to save it.',
    noEffect: {
      trackIds: ['oval32_3lanes'],
      note: 'No effect on this track: its bends are too gentle.'
    }
  },
  // not "push": a contract test uses that as a name nobody knows
  push_limit: {
    label: 'Push',
    hint: 'Go 1 or 2 points over your move limit, at the risk of locking up.'
  }
};

/** The known names of `input`, each once, in the list's order; undefined when there is none. */
export function raceOptions(input: readonly unknown[] | undefined): RaceOption[] | undefined {
  const on = RACE_OPTIONS.filter((name) => input?.includes(name));
  return on.length > 0 ? on : undefined;
}
