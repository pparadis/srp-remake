import { describe, expect, it } from 'vitest';
import indexHtml from '../../../index.html?raw';
import track from '../../../public/tracks/oval16_3lanes.json';
import type { TrackData } from '../types/track';
import { MAX_CARS } from './limits';
import { RaceSession } from './race_session';

describe('the most cars in a race (#340) [race-size]', () => {
  it('the lobby offers up to that many people, and one bot fewer', () => {
    const page = new DOMParser().parseFromString(indexHtml, 'text/html');
    const numbers = (id: string) =>
      [...page.querySelectorAll<HTMLOptionElement>(`#${id} option`)].map((o) => Number(o.value));
    const upTo = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_n, i) => from + i);
    expect(numbers('lobbyHumans')).toEqual(upTo(1, MAX_CARS));
    expect(numbers('lobbyBots')).toEqual(upTo(0, MAX_CARS - 1));
  });

  it('a full field starts, each car on its own cell', () => {
    const session = new RaceSession(track as unknown as TrackData, {
      totalCars: MAX_CARS,
      humanCars: 1,
      botCars: MAX_CARS - 1,
      raceLaps: 5
    });
    expect(new Set(session.cars.map((car) => car.cellId)).size).toBe(MAX_CARS);
  });
});
