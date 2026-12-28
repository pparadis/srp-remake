import track from '../../../public/tracks/oval16_3lanes.json';
import type { TrackData } from '../types/track';
import { resourcesOf } from './resource_system';
import { buildTrackIndex } from './track_index';

// The resource rules of a 5-lap race on the small oval, for tests that need a `ResourceRules` and not a race.
export const resources = resourcesOf(
  { raceLaps: 5 },
  buildTrackIndex(track as unknown as TrackData)
);
