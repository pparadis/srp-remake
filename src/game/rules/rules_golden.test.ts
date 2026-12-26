import { describe, expect, it } from 'vitest';
import oval16 from '../../../public/tracks/oval16_3lanes.json';
import oval32 from '../../../public/tracks/oval32_3lanes.json';
import { must } from '../must';
import { createRaceContext } from '../race/race_engine';
import type { TrackData } from '../types/track';
import { changedEntries, plain, replayGoldenRace, replaySample, type Golden } from './golden';
import recorded from './golden.json';
import { replayBlock, RULES_ID } from './rules_id';

// The rules do not change by accident (#118): every recorded position must give the same targets (with prices) and the
// same car after the recorded move, and every recorded race the same turns and finish. After a change meant for players,
// see "Changing a rule" in AGENTS.md.
const golden = recorded as unknown as Golden;
const contexts = [oval16, oval32].map((track) => createRaceContext(track as unknown as TrackData));
const contextOf = (trackId: string) =>
  must(
    contexts.find((c) => c.track.trackId === trackId),
    'track of the golden file'
  );

describe('the rules answer what golden.json recorded', () => {
  it('the file is of the current rules id', () => {
    expect(golden.rulesId).toBe(RULES_ID);
  });

  it.each(golden.samples.map((s) => [s.name, s] as const))('%s', (_name, sample) => {
    const now = replaySample(contextOf(golden.trackId), sample);
    expect(now.targets).toEqual(sample.targets);
    expect(now.after).toEqual(sample.after);
  });

  it.each(golden.races.map((r) => [r.name, r] as const))('%s', (_name, race) => {
    const now = replayGoldenRace(contextOf(race.trackId), race.log);
    expect(now.turns).toEqual(race.turns);
    expect(now.end).toEqual(race.end);
    expect(now.end.winnerCarId).not.toBeNull();
  });

  it('the generator sees a changed and a missing entry, and lets new ones in', () => {
    const now = plain(golden);
    must(now.samples[0], 'sample').targets = [];
    must(now.races[0], 'race').turns.pop();
    const gone = must(now.samples.splice(1, 1)[0], 'sample').name;
    expect(changedEntries(golden, now)).toEqual([
      golden.samples[0]?.name,
      gone,
      golden.races[0]?.name
    ]);
    expect(changedEntries({ ...golden, samples: [], races: [] }, golden)).toEqual([]);
  });
});

describe('the rules id', () => {
  it('is a date, and only a race under it can be replayed (#311)', () => {
    expect(RULES_ID).toMatch(/^\d{4}-\d{2}-\d{2}[a-z]?$/);
    expect(replayBlock(RULES_ID)).toBeNull();
    for (const older of ['v1', 'v4', 'v6', '2020-01-01']) {
      expect(replayBlock(older)).toContain('its result is kept');
    }
  });
});
