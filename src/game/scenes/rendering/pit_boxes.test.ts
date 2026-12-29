import { describe, expect, it } from 'vitest';
import small from '../../../../public/tracks/oval16_3lanes.json';
import big from '../../../../public/tracks/oval32_3lanes.json';
import type { TrackData } from '../../types/track';
import { pitBoxViews } from './pit_boxes';

describe('pitBoxViews', () => {
  it.each([small, big])(
    '$trackId: lights the boxes of the cars in the race, and marks mine',
    (t) => {
      const boxes = pitBoxViews(t as unknown as TrackData, 4, 3);
      expect(boxes.map((b) => b.carId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      expect(boxes.filter((b) => b.used).map((b) => b.carId)).toEqual([1, 2, 3, 4]);
      expect(boxes.filter((b) => b.mine).map((b) => b.carId)).toEqual([3]);
    }
  );

  it('paints each number in the middle of its box, where its car stands', () => {
    const track = small as unknown as TrackData;
    for (const { carId, label } of pitBoxViews(track, 11, null)) {
      const { pos } = track.cells.find((c) => c.box === carId)!;
      expect(Math.hypot(label.x - pos.x, label.y - pos.y), `box ${carId}`).toBeLessThan(5);
    }
  });
});
