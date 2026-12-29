import { describe, expect, it } from 'vitest';
import { MAX_CARS } from '../game/race/limits';
import { carPaint } from '../game/systems/spawn_system';
import { carPlate } from './car_plate';

describe('carPlate', () => {
  it('shows the number of each car on its two colors, every car with a pattern of its own', () => {
    const patterns = new Set<string | null>();
    for (let carId = 1; carId <= MAX_CARS; carId += 1) {
      const plate = carPlate(carId);
      const { color, pattern } = carPaint(carId - 1);
      expect(plate.getAttribute('aria-label')).toBe(`Car ${carId}`);
      expect(plate.querySelector('text')!.textContent).toBe(String(carId));
      expect(plate.querySelector('rect')!.getAttribute('fill')).toBe(color);
      expect(plate.querySelector('path')!.getAttribute('fill')).toBe(pattern);
      patterns.add(plate.querySelector('path')!.getAttribute('d'));
    }
    expect(patterns.size).toBe(MAX_CARS);
  });
});
