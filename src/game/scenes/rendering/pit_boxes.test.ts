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

  it('writes each number on the infield side of its box, clear of the driving lane', () => {
    for (const { walls, label } of pitBoxViews(small as unknown as TrackData, 11, null)) {
      expect(label.y).toBeLessThan(Math.min(...walls.map((p) => p.y))); // the lane runs below the boxes on the screen
    }
  });
});
