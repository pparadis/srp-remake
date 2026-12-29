import { describe, expect, it } from 'vitest';
import type { CarSetup } from '../types/car';
import { createFeelMemory, detectFeel, type FeelView } from './feel_events';

const setup: CarSetup = {
  compound: 'soft',
  psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
  wing: 'medium'
};
const view = (
  over: Partial<FeelView> = {},
  mine: Partial<FeelView['cars'][number]> = {}
): FeelView => ({
  myCarId: 1,
  raceLaps: 3,
  finished: false,
  canControl: false,
  cars: [
    { carId: 1, lapCount: 0, cellId: 'a', tire: 90, fuel: 90, setup, ...mine },
    { carId: 2, lapCount: 0, cellId: 'b', tire: 90, fuel: 90, setup }
  ],
  ...over
});

describe('detectFeel', () => {
  it('fires nothing on the first view, even mid-race and mid-lap', () => {
    const mem = createFeelMemory();
    expect(detectFeel(mem, view({ canControl: true }, { lapCount: 2, tire: 5 }))).toEqual([]);
    expect(detectFeel(mem, view({ canControl: true }, { lapCount: 2, tire: 5 }))).toEqual([]);
  });

  it("reports my slingshot when my counter goes up, not another car's, and not on the first view", () => {
    const mem = createFeelMemory();
    expect(detectFeel(mem, view({}, { slingshots: 2 }))).toEqual([]);
    const other = view({}, { slingshots: 2 });
    other.cars[1]!.slingshots = 1;
    expect(detectFeel(mem, other)).toEqual([]);
    expect(detectFeel(mem, view({}, { slingshots: 3 }))).toEqual([{ type: 'slingshot' }]);
    expect(detectFeel(mem, view({}, { slingshots: 3 }))).toEqual([]);
  });

  it('reports the tow once per stint: entering it, then the slingshot opening; never on the first view', () => {
    const mem = createFeelMemory();
    expect(detectFeel(mem, view({}, { draftTurns: 2 }))).toEqual([]); // joining mid-stint is silent
    const fresh = createFeelMemory();
    detectFeel(fresh, view({}, { draftTurns: 0 }));
    expect(detectFeel(fresh, view({}, { draftTurns: 1 }))).toEqual([{ type: 'draft' }]);
    expect(detectFeel(fresh, view({}, { draftTurns: 1 }))).toEqual([]);
    expect(detectFeel(fresh, view({}, { draftTurns: 2 }))).toEqual([{ type: 'slingshotReady' }]);
    expect(detectFeel(fresh, view({}, { draftTurns: 3 }))).toEqual([]); // still ready: nothing new
    // out of the tow and back in: a new stint
    expect(detectFeel(fresh, view({}, { draftTurns: 0 }))).toEqual([]);
    expect(detectFeel(fresh, view({}, { draftTurns: 1 }))).toEqual([{ type: 'draft' }]);
    // another car's tow is not mine
    const other = view({}, { draftTurns: 1 });
    other.cars[1]!.draftTurns = 2;
    expect(detectFeel(fresh, other)).toEqual([]);
  });

  it('reports a move when any car changes cell', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view());
    expect(detectFeel(mem, view({}, { cellId: 'c' }))).toEqual([{ type: 'move' }]);
  });

  it("reports my laps, flags the last lap, and ignores other cars' laps", () => {
    const mem = createFeelMemory();
    detectFeel(mem, view());
    const other = view();
    other.cars[1]!.lapCount = 1;
    expect(detectFeel(mem, other)).toEqual([]);
    // lapCount 1 = lap 1 completed = lap 2 just started
    expect(detectFeel(mem, view({}, { lapCount: 1 }))).toEqual([
      { type: 'lap', lap: 2, laps: 3, final: false }
    ]);
    expect(detectFeel(mem, view({}, { lapCount: 2 }))).toEqual([
      { type: 'lap', lap: 3, laps: 3, final: true }
    ]);
  });

  it('the first crossing of a car that started behind the line (-1 to 0) is silent', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view({}, { lapCount: -1 }));
    expect(detectFeel(mem, view({}, { lapCount: 0 }))).toEqual([]);
    // the next crossing is a normal one
    expect(detectFeel(mem, view({}, { lapCount: 1 }))).toEqual([
      { type: 'lap', lap: 2, laps: 3, final: false }
    ]);
  });

  it('finishing is a finish, not a lap', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view({}, { lapCount: 2 }));
    expect(detectFeel(mem, view({ finished: true }, { lapCount: 3 }))).toEqual([
      { type: 'finish' }
    ]);
    expect(detectFeel(mem, view({ finished: true }, { lapCount: 3 }))).toEqual([]);
  });

  it('beeps once per drop below 20% and again when empty', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view());
    expect(detectFeel(mem, view({}, { fuel: 15 }))).toEqual([{ type: 'low', resource: 'fuel' }]);
    expect(detectFeel(mem, view({}, { fuel: 10 }))).toEqual([]);
    expect(detectFeel(mem, view({}, { fuel: 0 }))).toEqual([{ type: 'low', resource: 'fuel' }]);
    // a pit stop refills; running low again beeps again
    detectFeel(mem, view({}, { fuel: 100 }));
    expect(detectFeel(mem, view({}, { fuel: 19 }))).toEqual([{ type: 'low', resource: 'fuel' }]);
  });

  it('[worn-tires] says it once per mark the tires pass, and again after a stop (#283)', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view());
    expect(detectFeel(mem, view({}, { tire: 25 }))).toEqual([]);
    expect(detectFeel(mem, view({}, { tire: 24 }))).toEqual([{ type: 'worn', cap: 7 }]);
    expect(detectFeel(mem, view({}, { tire: 18 }))).toEqual([]);
    expect(detectFeel(mem, view({}, { tire: 9 }))).toEqual([{ type: 'worn', cap: 5 }]); // two marks, one message
    expect(detectFeel(mem, view({}, { tire: 0 }))).toEqual([{ type: 'worn', cap: 4 }]);
    // with an empty tank the car is at 4 already: the mark changes nothing
    detectFeel(mem, view({}, { tire: 26 }));
    expect(detectFeel(mem, view({}, { tire: 24, fuel: 0 }))).toEqual([
      { type: 'low', resource: 'fuel' }
    ]);
    expect(detectFeel(mem, view({}, { tire: 16, fuel: 0 }))).toEqual([]);
    detectFeel(mem, view({}, { tire: 100 }));
    expect(detectFeel(mem, view({}, { tire: 20 }))).toEqual([{ type: 'worn', cap: 7 }]);
  });

  it('pings when the turn becomes mine, not while it stays mine', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view());
    expect(detectFeel(mem, view({ canControl: true }))).toEqual([{ type: 'turn' }]);
    expect(detectFeel(mem, view({ canControl: true }))).toEqual([]);
  });

  it('without a local car only moves and the finish are reported', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view({ myCarId: null }));
    expect(
      detectFeel(mem, view({ myCarId: null, finished: true }, { cellId: 'z', lapCount: 3 }))
    ).toEqual([{ type: 'move' }, { type: 'finish' }]);
  });
});
