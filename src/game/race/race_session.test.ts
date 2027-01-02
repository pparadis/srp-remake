import { afterEach, describe, expect, it, vi } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import type { TrackData } from '../types/track';
import type { PublicLobby } from '../../net/backend_api';
import type { Car } from '../types/car';
import { resourcesOf } from '../systems/resource_system';
import type { PersonalityKey } from '../systems/bot_style';
import { stintEstimate } from '../systems/strategy';
import {
  applyAction,
  computeTargets,
  createRace,
  getActiveCar,
  type RaceAction,
  type RaceSeat,
  type RaceState
} from './race_engine';
import { raceRecap } from '../systems/race_recap';
import { replayRace } from './race_log';
import { bannerText } from '../../ui/hud';
import { RaceSession, SERVER_WAIT_MS, type HudView, type RaceSessionSetup } from './race_session';

const TRACK = track as unknown as TrackData;
const AT = { x: 120, y: 340 };

function solo(over: Partial<RaceSessionSetup> = {}): RaceSession {
  const botCars = over.botCars ?? 2;
  return new RaceSession(TRACK, {
    totalCars: 1 + botCars,
    humanCars: 1,
    botCars,
    raceLaps: 2,
    seed: 0,
    ...over
  });
}

// The resource rules of the session's own race (its length decides the tank and the tires).
const rulesFor = (session: RaceSession) => resourcesOf(session.race, session.ctx.trackIndex);

function view(over: Partial<HudView> = {}): HudView {
  return {
    hoverCell: null,
    showCarsAndMoves: true,
    showForwardIndex: false,
    cellScreenPos: () => AT,
    ...over
  };
}

const hud = (session: RaceSession, over: Partial<HudView> = {}) => session.hudSnapshot(view(over))!;

// What a player would drag: the furthest target that is not a pit stop (the e2e helper's choice).
function furthestMove(session: RaceSession): RaceAction {
  const best = [...session.validTargets]
    .filter(([, t]) => !t.isPitTrigger)
    .sort((a, b) => b[1].distance - a[1].distance)[0];
  return best ? { type: 'move', targetCellId: best[0] } : { type: 'skip' };
}

// The scene's turn: the player's action, then the bots until the player is on turn again, then the new targets.
function playMyTurn(session: RaceSession) {
  session.recomputeTargets();
  expect(session.applyLocal(furthestMove(session))).toBe(true);
  session.runBots();
  session.recomputeTargets();
}

describe('RaceSession: grid setup', () => {
  const lowSoft = {
    compound: 'soft' as const,
    psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
    wing: 'low' as const
  };

  it('offers the setup to the player until the first move, and the HUD shows the wing and the budget', () => {
    const session = solo();
    session.recomputeTargets();
    expect(session.canSetup()).toBe(true);
    expect(hud(session)).toMatchObject({ canSetup: true, canSkip: false });
    expect(hud(session).cars.find((c) => c.carId === 1)).toMatchObject({
      compound: 'soft', // the setup suggested for a 2-lap race
      wing: 'medium',
      budget: 42,
      remaining: 42
    });

    expect(session.applyLocal({ type: 'setup', setup: lowSoft })).toBe(true);
    session.recomputeTargets();
    expect(session.activeCar.carId).toBe(1);
    expect(hud(session).cars.find((c) => c.carId === 1)).toMatchObject({
      compound: 'soft',
      wing: 'low',
      budget: 42,
      remaining: 42
    });

    playMyTurn(session);
    expect(session.canSetup()).toBe(false);
    expect(hud(session).canSetup).toBe(false);
    expect(session.applyLocal({ type: 'setup', setup: { ...lowSoft, wing: 'high' } })).toBe(false);
  });

  it("is not offered to a bot's turn", () => {
    const session = solo();
    session.recomputeTargets();
    playMyTurn(session);
    const bot = session.cars.find((c) => c.isBot)!;
    expect(bot.setupLocked).toBe(true);
    expect(session.canSetup()).toBe(false);
  });
});

describe('RaceSession: drafting', () => {
  it('the HUD says who is drafting and for how many turns, and marks drafted and slingshot targets', () => {
    const session = solo();
    session.recomputeTargets();
    const me = session.activeCar;
    const other = session.cars.find((c) => c.carId !== me.carId)!;
    Object.assign(me, { cellId: 'Z05_L1_00', draftTurns: 2 });
    Object.assign(other, { cellId: 'Z07_L1_00' });
    session.recomputeTargets();

    const card = hud(session).cars.find((c) => c.carId === me.carId)!;
    expect(card).toMatchObject({ drafting: true, draftTurns: 2 });
    expect([...session.validTargets.values()].some((t) => t.slingshot)).toBe(true);
    expect(hud(session).cars.find((c) => c.carId === other.carId)).toMatchObject({
      drafting: false
    });
  });

  // The test that was missing (issue #98): nothing here puts a car anywhere. A player who ends each move tucked in
  // behind a car whenever one is within reach gets the tow, the chip and the slingshot in a real race with real bots.
  it('a player who tucks in behind a car gets the tow and the slingshot in a real solo race', () => {
    const session = solo({ botCars: 3, raceLaps: 5 });
    let tows = 0;
    let readyTurns = 0;
    let fedBack = false;
    for (let turn = 0; turn < 60 && !session.finished; turn += 1) {
      session.recomputeTargets();
      const moves = [...session.validTargets].filter(([, t]) => !t.isPitTrigger);
      // The player starts on pole with every bot behind, so there is no car to tuck in behind: the first move is a short
      // one (4 cells), the bots pass and are then within one move. After that: a slingshot lane change when one is
      // open, else a move that ends tucked in behind a car, else the furthest.
      const byDistance = [...moves].sort((a, b) => b[1].distance - a[1].distance);
      const tucked = moves
        .filter(([id]) => session.endsTucked(id))
        .sort((a, b) => b[1].distance - a[1].distance);
      const short = [...moves].sort(
        (a, b) => Math.abs(a[1].distance - 4) - Math.abs(b[1].distance - 4)
      )[0];
      const pick =
        turn === 0 ? short : (moves.find(([, t]) => t.slingshot) ?? tucked[0] ?? byDistance[0]);
      if (!pick) break;
      const me = session.localCar()!;
      const card = hud(session).cars.find((c) => c.carId === me.carId)!;
      if (card.drafting) tows += 1;
      if (card.draftTurns >= 2) readyTurns += 1;
      expect(session.applyLocal({ type: 'move', targetCellId: pick[0] })).toBe(true);
      // right after a move that ended tucked in the leader is still there: the tow is on the board, in the list
      fedBack ||= session.draftLinks().some((l) => l.carId === me.carId);
      session.runBots();
    }
    expect(tows, 'turns that began in the tow').toBeGreaterThanOrEqual(2);
    expect(fedBack).toBe(true);
    expect(readyTurns, 'turns with the slingshot open').toBeGreaterThan(0);
    expect(session.localCar()!.slingshots ?? 0).toBeGreaterThan(0);
  });

  it('draftLinks lists the cars in a tow whose leader is still there, with the cells to it; none once it has gone', () => {
    const session = solo({ botCars: 2 });
    const [me, bot, other] = session.cars as [Car, Car, Car];
    Object.assign(me, { cellId: 'Z05_L1_00', draftTurns: 1 });
    Object.assign(bot, { cellId: 'Z06_L1_00', draftTurns: 2 });
    Object.assign(other, { cellId: 'Z20_L1_00' });
    // me is 1 behind the bot; the bot has nobody within the range ahead, so it has nothing to draw
    expect(session.draftLinks()).toEqual([{ carId: me.carId, gap: 1, ready: false }]);
    Object.assign(bot, { cellId: 'Z07_L1_00' });
    expect(session.draftLinks()).toEqual([{ carId: me.carId, gap: 2, ready: false }]);
    Object.assign(bot, { cellId: 'Z12_L1_00' }); // the leader has moved on: nothing leads anywhere
    expect(session.draftLinks()).toEqual([]);
    // the tow itself is still on the card for the next move
    expect(hud(session).cars.find((c) => c.carId === me.carId)).toMatchObject({ drafting: true });
    Object.assign(bot, { cellId: 'Z07_L1_00' });
    Object.assign(me, { draftTurns: 0 });
    expect(session.draftLinks()).toEqual([]); // a car with no run has no tow
  });

  it("endsTucked says which cells keep or start the tow, in the car's own lane only", () => {
    const session = solo({ botCars: 1 });
    const [me, bot] = session.cars as [Car, Car];
    Object.assign(me, { cellId: 'Z05_L1_00' });
    Object.assign(bot, { cellId: 'Z09_L1_00' });
    expect(session.endsTucked('Z07_L1_00')).toBe(true); // 2 behind
    expect(session.endsTucked('Z08_L1_00')).toBe(true); // 1 behind
    expect(session.endsTucked('Z06_L1_00')).toBe(false); // 3 behind
    expect(session.endsTucked('Z08_L2_00')).toBe(false); // beside it, another lane
    session.recomputeTargets();
    const [id] = [...session.validTargets.keys()];
    expect(session.selectTarget(id!)).toBe(true);
  });
});

describe('RaceSession: the marker of a target', () => {
  function markers(me: Partial<Car>, bot: Partial<Car>) {
    const session = solo({ botCars: 1 });
    Object.assign(session.cars[0]!, me);
    Object.assign(session.cars[1]!, bot);
    session.recomputeTargets();
    return new Map(
      [...session.validTargets].map(([id, info]) => [
        id,
        session.markerOf(session.cellMap.get(id)!, info)
      ])
    );
  }

  it('tells an ordinary move, a slingshot, a push past a car and the way into the pits apart', () => {
    const inTow = markers({ cellId: 'Z05_L1_00', draftTurns: 2 }, { cellId: 'Z07_L1_00' });
    expect(inTow.get('Z06_L1_00')).toEqual({
      shape: 'move',
      tow: true,
      risk: 'none',
      plusOne: false
    });
    expect(inTow.get('Z06_L2_00')).toMatchObject({ shape: 'slingshot', tow: false });
    // "+1" only on the cells the slingshot opens: the last ones it reaches, not one that was in reach anyway (#345)
    const plusOne = [...inTow].filter(([, m]) => m.plusOne);
    expect(plusOne.length).toBeGreaterThan(0);
    // ... and not one past the car ahead in the own lane, which a push reaches too
    expect(plusOne.every(([id]) => id.includes('_L2_'))).toBe(true);
    expect(plusOne.every(([, m]) => m.shape === 'slingshot')).toBe(true);
    expect(inTow.get('Z06_L2_00')!.plusOne).toBe(false);
    // two cars side by side leave only the way straight through
    const session = solo({ botCars: 2 });
    const [me, a, b] = session.cars as [Car, Car, Car];
    Object.assign(me, { cellId: 'Z05_L1_00' });
    Object.assign(a, { cellId: 'Z06_L1_00' });
    Object.assign(b, { cellId: 'Z06_L2_00' });
    session.recomputeTargets();
    const [push, info] = [...session.validTargets].find(([, t]) => t.squeezePassed)!;
    expect(session.markerOf(session.cellMap.get(push)!, info).shape).toBe('push');
    const pit = markers({ cellId: 'Z20_L1_00', tire: 1 }, { cellId: 'Z05_L1_00' });
    expect(pit.get('PIT_00')).toEqual({ shape: 'pit', tow: false, risk: 'none', plusOne: false });
  });

  it('gives no warning in the pit lane, which is driven for free, however low the car', () => {
    const inPits = markers({ cellId: 'PIT_01', tire: 0, fuel: 1 }, { cellId: 'Z20_L1_00' });
    const lane = [...inPits].filter(([id]) => id.startsWith('PIT_'));
    expect(lane.length).toBeGreaterThan(0);
    expect(new Set(lane.map(([, m]) => m.risk))).toEqual(new Set(['none']));
  });

  it('warns when the move leaves the tire under 10% or the fuel under 20%, and more when it leaves none', () => {
    const far = { cellId: 'Z20_L1_00' };
    const at = { cellId: 'Z04_L1_00' };
    const risks = (me: Partial<Car>) =>
      new Set([...markers({ ...at, ...me }, far).values()].map((m) => m.risk));
    expect(risks({ tire: 100, fuel: 100 })).toEqual(new Set(['none']));
    expect(risks({ tire: 100, fuel: 19 })).toEqual(new Set(['low']));
    // the tires' own marks (#283): red below 10%
    expect(risks({ tire: 19, fuel: 100 })).toEqual(new Set(['none']));
    expect(risks({ tire: 10, fuel: 100 })).toEqual(new Set(['low']));
    expect(risks({ tire: 0.1, fuel: 100 })).toEqual(new Set(['empty']));
  });
});

describe('RaceSession: what a move leaves [worn-tires]', () => {
  /** The first target of a car alone at `Z04`, with the tires `spare` percent above what the move costs. */
  const at = (spare: number, over: Partial<Car> = {}) => {
    const session = solo({ botCars: 1 });
    Object.assign(session.cars[0]!, { cellId: 'Z04_L1_00', ...over });
    Object.assign(session.cars[1]!, { cellId: 'Z20_L1_00' });
    session.recomputeTargets();
    const [id] = [...session.validTargets].find(([, t]) => t.tireCost > 0)!;
    const cost = session.validTargets.get(id)!.tireCost;
    session.cars[0]!.tire = Math.round((spare + cost) * 10) / 10;
    session.recomputeTargets();
    const cell = session.cellMap.get(id)!;
    const info = session.validTargets.get(id)!;
    const hover = hud(session, { hoverCell: cell }).hover!;
    return { wornCap: hover.wornCap, risk: session.markerOf(cell, info).risk, session, info };
  };

  it('warns below a mark, not exactly on it, and not when an empty tank is the limit', () => {
    expect(at(25).wornCap).toBeUndefined();
    expect(at(24.9).wornCap).toBe(7);
    expect(at(24.9, { fuel: 0 }).wornCap).toBeUndefined();
    expect(at(10).risk).toBe('none');
    expect(at(9.9).risk).toBe('low');
  });

  it('rounds as the engine does, so a tenth lost in floating point is no warning', () => {
    const { session, info } = at(25);
    session.activeCar.tire = 33.3;
    expect(33.3 - 8.3).toBeLessThan(25);
    expect(session.resourcesAfter({ ...info, tireCost: 8.3 }).tire).toBe(25);
  });
});

describe('RaceSession: the frame round a car', () => {
  it('fills and pulses on your turn only, and does not pulse with less motion', () => {
    const session = solo({ botCars: 2 });
    const [me, bot, other] = session.cars as [Car, Car, Car];
    expect([me, bot, other].map((c) => session.frameOf(c.carId))).toEqual(['turn', null, null]);
    expect(session.framePulses(me.carId, false)).toBe(true);
    expect(session.framePulses(me.carId, true)).toBe(false);
    expect(session.framePulses(bot.carId, false)).toBe(false);
    // waiting (cars still gliding): your car keeps a thin frame
    session.setCarsMoving(true);
    expect(session.frameOf(me.carId)).toBe('mine');
    expect(session.framePulses(me.carId, false)).toBe(false);
  });

  it('marks a rival on turn, next to your own car', () => {
    const session = solo({ botCars: 1 });
    const [me, bot] = session.cars as [Car, Car];
    session.recomputeTargets();
    const [target] = [...session.validTargets.keys()];
    expect(session.applyLocal({ type: 'move', targetCellId: target! })).toBe(true);
    expect(session.activeCar.carId).toBe(bot.carId);
    session.setCarsMoving(true); // the bot is on turn while the board still plays your move
    expect([me, bot].map((c) => session.frameOf(c.carId))).toEqual(['mine', 'other']);
  });

  it('marks no rival once the race is over', () => {
    const session = solo({ botCars: 2, raceLaps: 1, botLevel: 'hard' });
    for (let turn = 0; turn < 60 && !session.finished; turn += 1) playMyTurn(session);
    const rival = session.cars[1]!;
    session.race.turn.index = session.race.turn.order.indexOf(rival.carId);
    expect([session.finished, session.activeCar.carId]).toEqual([true, rival.carId]);
    expect(session.cars.map((c) => session.frameOf(c.carId))).toEqual(['mine', null, null]);
  });
});

describe('RaceSession: solo', () => {
  it('starts with the human on pole and the bots behind, on turn when the race opens', () => {
    const session = solo({ botCars: 3 });
    expect(session.cars.map((c) => c.isBot)).toEqual([false, true, true, true]);
    expect(session.cars.map((c) => c.lapCount)).toEqual([0, 0, 0, -1]); // the last row starts behind the line
    expect(session.localCar()?.carId).toBe(1);
    expect(session.activeCar.carId).toBe(1);
    expect(session.localCanControl()).toBe(true);
    const snap = hud(session);
    expect(snap).toMatchObject({
      raceLaps: 2,
      myCarId: 1,
      activeCarId: 1,
      canControl: true,
      finished: false,
      winnerCarId: null
    });
    expect(snap.cars.map((c) => c.lap)).toEqual([1, 1, 1, 0]);
    expect(snap.cars.find((c) => c.carId === 1)?.name).toBe('You');
    expect(snap.cars.find((c) => c.carId === 2)?.name).toBe('Car 2');
  });

  it('waits for the board: the bots have played at once, but the player acts once their cars have arrived (#189)', () => {
    // 5 laps: over 2 the bots are on softs, one passes the player in the first round and plays twice
    const session = solo({ botCars: 3, raceLaps: 5 });
    session.recomputeTargets();
    expect(session.applyLocal(furthestMove(session))).toBe(true);
    expect(session.recomputeTargets()).toBe(3); // the bots play in the state straight away
    expect(session.localCanControl()).toBe(true);
    // the scene sets this while their tokens glide
    session.setCarsMoving(true);
    expect(session.localCanControl()).toBe(false);
    expect(session.canControlActiveCar()).toBe(false);
    expect(session.canSkip()).toBe(false);
    session.setCarsMoving(false);
    expect(session.localCanControl()).toBe(true);
  });

  it('the HUD numbers follow the state after a move: lap, tire, fuel, move cycle and standings', () => {
    const session = solo();
    session.recomputeTargets();
    const before = hud(session).cars.find((c) => c.carId === 1)!;
    const { fuel: fuel0 } = session.cars.find((c) => c.carId === 1)!;
    expect(before).toMatchObject({ tire: 100, fuel: fuel0, cycleIndex: 0, cycle: [0, 0, 0, 0, 0] });

    playMyTurn(session);
    const car = session.cars.find((c) => c.carId === 1)!;
    const snap = hud(session);
    const mine = snap.cars.find((c) => c.carId === 1)!;
    expect(mine.tire).toBe(car.tire);
    expect(mine.tire).toBeLessThan(100);
    expect(mine.fuel).toBe(car.fuel);
    expect(mine.fuel).toBeLessThan(fuel0);
    expect(mine.cycleIndex).toBe(1);
    expect(mine.cycle[0]).toBeGreaterThan(0);
    expect(mine.remaining).toBe(mine.budget - mine.cycle[0]!);
    expect(mine.lap).toBe((car.lapCount ?? 0) + 1);
    // the bots played too, and the standings are in race order
    expect(session.activeCar.carId).toBe(1);
    expect(snap.cars).toHaveLength(3);
    const progress = snap.cars.map((c) => c.progress);
    expect([...progress].sort((a, b) => b - a)).toEqual(progress);
    expect(snap.log.some((line) => /^Car 2 /.test(line.text))).toBe(true);
    expect(snap.log.filter((line) => line.mine).every((line) => line.text.startsWith('You'))).toBe(
      true
    );
  });

  it('the standings rank neighbours of an outer lane by lap position, and the gap is in whole cells (#113)', () => {
    const session = solo({ botCars: 1 });
    const [me, bot] = session.cars as [Car, Car];
    // Z12_L3 and Z13_L3 share forwardIndex 10, and the car ids would have put car 1 ahead
    Object.assign(me, { cellId: 'Z12_L3_00' });
    Object.assign(bot, { cellId: 'Z13_L3_00' });
    const snap = hud(session);
    expect(snap.cars.map((c) => c.carId)).toEqual([2, 1]);
    const [lead, chaser] = snap.cars as [(typeof snap.cars)[number], (typeof snap.cars)[number]];
    expect(lead.progress).toBeGreaterThan(chaser.progress);
    expect(Math.round(lead.progress - chaser.progress)).toBe(1);
  });

  it('level cars keep their places in the standings as the turn passes (#339) [standings]', () => {
    const session = solo({ botCars: 1 });
    const [me, bot] = session.cars as [Car, Car];
    Object.assign(me, { cellId: 'Z05_L1_00', lapCount: 1 });
    Object.assign(bot, { cellId: 'Z05_L2_00', lapCount: 1 });
    const { turn } = session.race;
    for (const index of [0, 1]) {
      turn.index = index;
      expect(hud(session).cars.map((c) => c.carId)).toEqual(turn.order);
    }
  });

  it('logs and keeps the state when the engine rejects an action', () => {
    const session = solo();
    const cells = session.cars.map((c) => c.cellId);
    expect(session.applyLocal({ type: 'move', targetCellId: 'nowhere' })).toBe(false);
    expect(session.cars.map((c) => c.cellId)).toEqual(cells);
    expect(session.logLines.at(-1)?.text).toMatch(/^Action rejected/);
  });

  it('estimates the stint from tire and fuel, and shows no pit chip early in a short race', () => {
    const session = solo({ botCars: 1 });
    const stintOf = () =>
      stintEstimate(
        session.cars.find((c) => c.carId === 1)!,
        session.ctx.trackIndex.spineLen,
        rulesFor(session)
      );
    expect(hud(session).cars.find((c) => c.carId === 1)).toMatchObject({
      stint: stintOf(),
      advice: 'no-need' // 2 laps: the tires and the tank reach the flag
    });
    playMyTurn(session);
    const mine = hud(session).cars.find((c) => c.carId === 1)!;
    expect(mine.stint).toEqual(stintOf());
    expect(mine.stint.lapsInside).toBeGreaterThan(1);
    expect(mine.advice).toBe('no-need');
  });

  it("the pit stop menu's stints are for a full refill at the chosen setup", () => {
    const session = solo();
    const setup = session.activeCar.setup;
    const stints = session.pitStints(setup);
    expect(stints.soft.cells).toBeLessThan(stints.hard.cells);
    expect(stints.hard).toEqual(
      stintEstimate(
        { tire: 100, fuel: setup.fuelLoad ?? 100, setup: { ...setup, compound: 'hard' } },
        session.ctx.trackIndex.spineLen,
        rulesFor(session)
      )
    );
  });

  it("the hover tooltip carries the target's cost, and only while cars and moves are shown", () => {
    const session = solo();
    session.recomputeTargets();
    const [cellId, target] = [...session.validTargets].find(([, t]) => !t.isPitTrigger)!;
    const hoverCell = session.cellMap.get(cellId)!;
    const car = session.activeCar;
    expect(hud(session, { hoverCell }).hover).toEqual({
      ...AT,
      distance: target.distance,
      moveSpend: target.moveSpend ?? session.moveSpendOf(target, hoverCell.laneIndex),
      tireCost: target.tireCost,
      fuelCost: target.fuelCost,
      fuelPerCell: expect.any(Number),
      isPit: false,
      ...(target.laneChanges ? { laneChanges: target.laneChanges } : {}),
      tireBefore: car.tire,
      fuelBefore: car.fuel
    });
    expect(session.resourcesAfter(target)).toEqual({
      tire: car.tire - target.tireCost,
      fuel: car.fuel - target.fuelCost
    });
    expect(hud(session, { hoverCell, showCarsAndMoves: false }).hover).toBeNull();
    expect(hud(session, { hoverCell: session.cellMap.get(car.cellId)! }).hover).toBeNull(); // not a target
    expect(hud(session).boxedIn).toBe(false);
  });

  it('a blocked car whose only move is the pit entry may skip, and the HUD says so (#338)', () => {
    const session = solo();
    expect(hud(session).pitOrSkip).toBe(false);
    ['Z20_L1_00', 'Z21_L1_00', 'Z22_L2_00'].forEach((cellId, i) => {
      session.cars[i]!.cellId = cellId;
    });
    const car = session.activeCar;
    car.moveCycle.spent = [rulesFor(session).cycleBudget(car) - 1, 0, 0, 0, 0];
    car.moveCycle.index = 1;
    session.recomputeTargets();
    expect([...session.validTargets.keys()]).toEqual(['PIT_00']);
    expect(session.canSkip()).toBe(true);
    expect(hud(session)).toMatchObject({ boxedIn: false, pitOrSkip: true, canSkip: true });
    expect(session.applyLocal({ type: 'skip' })).toBe(true);
    expect(car.cellId).toBe('Z20_L1_00');
  });

  it('[squeeze] a boxed-in car may push past or skip, and the HUD says so; next to a normal move it says nothing', () => {
    const session = solo();
    const place = (cells: string[]) => {
      cells.forEach((cellId, i) => (session.cars[i]!.cellId = cellId));
      session.recomputeTargets();
    };
    session.activeCar.setup.compound = 'medium'; // a cap of 8: Z12 is out of reach of a normal move
    place(['Z05_L1_00', 'Z06_L1_00', 'Z06_L2_00']);
    expect(session.canSkip()).toBe(true);
    expect(hud(session)).toMatchObject({ boxedIn: true, pitOrSkip: false });
    expect(session.previewFor('Z08_L1_00')).toMatchObject({
      kind: 'squeeze',
      cells: ['Z05_L1_00', 'Z06_L1_00', 'Z07_L1_00', 'Z08_L1_00']
    });
    expect(hud(session, { hoverCell: session.cellMap.get('Z08_L1_00')! }).hover).toMatchObject({
      squeezePassed: 1
    });
    place(['Z05_L1_00', 'Z07_L1_00', 'Z06_L2_00']);
    expect(session.validTargets.get('Z12_L1_00')?.squeezePassed).toBe(1);
    expect(session.canSkip()).toBe(false);
    expect(hud(session)).toMatchObject({ boxedIn: false, pitOrSkip: false });
  });

  it('a car with another one right ahead of it in the pits can only wait, and the HUD says so (#332)', () => {
    const session = solo();
    expect(hud(session).pitLaneBlocked).toBe(false);
    const car = session.activeCar;
    Object.assign(car, { cellId: 'BOX_01', pitServiced: true });
    session.cars[1]!.cellId = 'PIT_06'; // in front of box 2
    session.recomputeTargets();
    expect(session.canSkip()).toBe(true);
    expect(hud(session).pitLaneBlocked).toBe(true);
    session.cars[1]!.cellId = 'PIT_05'; // beside its own box: in nobody's way
    session.recomputeTargets();
    expect(hud(session).pitLaneBlocked).toBe(false);
  });

  it('leaves the fuel per cell out for a car driving out of the pits, whose pit cells are free (#332)', () => {
    const session = solo();
    Object.assign(session.activeCar, { cellId: 'PIT_18', pitServiced: true });
    session.recomputeTargets();
    const { hover } = hud(session, { hoverCell: session.cellMap.get('Z14_L1_00')! });
    expect(hover).toMatchObject({ distance: 4, moveSpend: 1 });
    expect(hover!.fuelCost).toBeGreaterThan(0);
    expect(hover).not.toHaveProperty('fuelPerCell');
  });

  it('the F overlay adds the cell debug text', () => {
    const session = solo();
    session.recomputeTargets();
    expect(hud(session).debugText).toBeNull();
    expect(hud(session, { showForwardIndex: true }).debugText).toMatch(/^Active: Car 1\nLap: 1\/2/);
    const [cellId] = [...session.validTargets].find(([, t]) => !t.isPitTrigger)!;
    const text = hud(session, {
      showForwardIndex: true,
      hoverCell: session.cellMap.get(cellId)!
    }).debugText!;
    expect(text).toContain(`cell: ${cellId}`);
    expect(text).toMatch(/\ntarget: d\d+ {2}tire-/);
    expect(text).toMatch(/\nfactors: aeroT x/);
  });

  it('lap and final-lap feel events are for my car only, and never on the first snapshot', () => {
    const session = solo({ botCars: 1, raceLaps: 3 });
    expect(session.drainFeel()).toEqual([]); // the first snapshot only seeds
    const laps: Array<{ lap: number; final: boolean; mine: number }> = [];
    for (let turn = 0; turn < 60 && !session.finished; turn += 1) {
      playMyTurn(session);
      for (const event of session.drainFeel()) {
        if (event.type === 'move') expect(event).toEqual({ type: 'move' });
        if (event.type === 'lap') {
          laps.push({
            lap: event.lap,
            final: event.final,
            mine: session.localCar()!.lapCount ?? 0
          });
        }
      }
    }
    // the bot crossed the line as well; only my crossings toast, and the race-ending one is the finish instead
    expect(laps).toEqual([
      { lap: 2, final: false, mine: 1 },
      { lap: 3, final: true, mine: 2 }
    ]);
  });

  it('tells the board which cars moved, in the order they moved: the player first, then the bots in turn order', () => {
    const session = solo({ botCars: 3 });
    expect(session.drainMoves()).toEqual([]);
    playMyTurn(session);
    // car 1 is on pole and plays first; the bots follow in turn order
    expect(session.drainMoves()).toEqual([1, 2, 3, 4]);
    expect(session.drainMoves()).toEqual([]); // drained
    // a setup is not a move
    session.recomputeTargets();
    const before = session.activeCar.cellId;
    session.applyLocal({ type: 'setup', setup: { ...session.activeCar.setup, wing: 'low' } });
    expect(session.activeCar.cellId).toBe(before);
    expect(session.drainMoves()).toEqual([]);
  });

  it('previews the path of the picked target, else the hovered one, and nothing for a cell that is no target', () => {
    const session = solo({ botCars: 2 });
    session.recomputeTargets();
    const start = session.activeCar.cellId;
    const targets = [...session.validTargets.keys()];
    const [a, b] = [targets[0]!, targets[targets.length - 1]!];
    expect(a).not.toBe(b);

    expect(session.previewFor(null)).toBeNull();
    expect(session.previewFor('Z20_L3_00')).toBeNull(); // not one of its targets
    const hovered = session.previewFor(a)!;
    expect(hovered).toMatchObject({ cellId: a, kind: 'move' });
    expect(hovered.cells[0]).toBe(start);
    expect(hovered.cells.at(-1)).toBe(a);

    // a tapped target wins over what the pointer is on
    expect(session.selectTarget(b)).toBe(true);
    expect(session.previewFor(a)!.cellId).toBe(b);
    session.clearSelection();
    expect(session.previewFor(a)!.cellId).toBe(a);
  });

  it('previews a pit stop as a pit path, a slingshot as a slingshot, and nothing off turn or in edit mode', () => {
    const session = solo({ botCars: 1 });
    const [me, bot] = session.cars as [Car, Car];
    Object.assign(me, { cellId: 'Z05_L1_00', draftTurns: 2 });
    Object.assign(bot, { cellId: 'Z07_L1_00' });
    session.recomputeTargets();
    const sling = [...session.validTargets].find(([, t]) => t.slingshot)!;
    expect(session.previewFor(sling[0])).toMatchObject({ cellId: sling[0], kind: 'slingshot' });
    // the walk goes round the car it passes, never through it
    expect(session.previewFor(sling[0])!.cells).not.toContain('Z07_L1_00');

    Object.assign(me, { cellId: 'Z27_L1_00' });
    Object.assign(bot, { cellId: 'Z20_L3_00' });
    session.recomputeTargets();
    const pit = [...session.validTargets].find(([, t]) => t.isPitTrigger);
    if (pit) expect(session.previewFor(pit[0])?.kind).toBe('pit');

    session.setEditing(true);
    expect(session.previewFor(sling[0])).toBeNull();
  });

  it("remembers each car's last path until it moves again: the player first, then the bots, round the cars in the way", () => {
    const session = solo({ botCars: 2, raceLaps: 5 }); // one move a bot, as above
    expect(session.lastMovePath(1)).toEqual([]);
    const before = new Map(session.cars.map((c) => [c.carId, c.cellId]));
    playMyTurn(session);
    for (const car of session.cars) {
      const path = session.lastMovePath(car.carId);
      expect(path[0], `car ${car.carId}`).toBe(before.get(car.carId));
      expect(path.at(-1), `car ${car.carId}`).toBe(car.cellId);
      expect(path.length, `car ${car.carId}`).toBeGreaterThanOrEqual(2);
    }
    // a setup is not a move: the trail stays
    const mine = session.lastMovePath(1);
    playMyTurn(session);
    expect(session.lastMovePath(1)).not.toEqual(mine);
    expect(session.lastMovePath(1)[0]).toBe(mine.at(-1));
  });

  it('[squeeze] a push drives straight through the cars, on the board and in the followed lap (#331)', () => {
    const session = solo({ botCars: 3 });
    ['Z05_L1_00', 'Z07_L1_00', 'Z08_L2_00', 'Z09_L1_00'].forEach((cellId, i) =>
      Object.assign(session.cars[i]!, { cellId, lapCount: 1 })
    );
    session.recomputeTargets();
    expect(session.validTargets.get('Z11_L1_00')?.squeezePassed).toBe(2);
    const lane = ['05', '06', '07', '08', '09', '10', '11'].map((z) => `Z${z}_L1_00`);
    expect(session.glidePath(1, 'Z05_L1_00', 'Z11_L1_00')).toEqual(lane);
    session.applyLocal({ type: 'move', targetCellId: 'Z11_L1_00' });
    expect(session.lastMovePath(1)).toEqual(lane);
    expect(session.glidePath(1, 'Z05_L1_00', 'Z11_L1_00')).toEqual(lane);
    expect(session.lastLapMoves(1).at(-1)?.path).toEqual(lane);
    // [#388] the rubber follows the way the car drove, and waits for the car to get there
    expect(session.carArrived(1)?.marks).toEqual([{ kind: 'push', cells: lane }]);
  });

  it('an ordinary move leaves no tire mark (#388)', () => {
    const session = solo({ botCars: 0 });
    session.recomputeTargets();
    session.applyLocal(furthestMove(session));
    expect(session.carArrived(1)?.marks).toEqual([]);
  });

  it('a slingshot: the target says the tow puts it in reach, and playing it toasts once and logs it', () => {
    const session = solo({ botCars: 1 });
    const [me, bot] = session.cars as [Car, Car];
    Object.assign(me, { cellId: 'Z05_L1_00', draftTurns: 2 });
    Object.assign(bot, { cellId: 'Z07_L1_00' });
    me.setup.compound = 'medium';
    session.recomputeTargets();
    session.drainFeel();
    // the furthest cell of lane 2 costs 10 without the slingshot: past the 8-move cap, so only the draft opens it
    const only = [...session.validTargets].find(
      ([id, t]) => t.slingshotOnly && t.moveSpend === 8 && id.includes('_L2_')
    );
    expect(only).toBeDefined();
    expect(session.selectTarget(only![0])).toBe(true);
    expect(hud(session).selection).toMatchObject({
      slingshot: true,
      slingshotCell: true,
      moveSpend: 8
    });

    expect(session.applyLocal({ type: 'move', targetCellId: only![0] })).toBe(true);
    expect(hud(session).cars.find((c) => c.carId === me.carId)).toMatchObject({ draftTurns: 0 });
    expect(session.drainFeel().filter((e) => e.type === 'slingshot')).toHaveLength(1);
    expect(session.logLines.filter((line) => /^You .*slingshot$/.test(line.text))).toHaveLength(1);
    expect(session.drainFeel().filter((e) => e.type === 'slingshot')).toHaveLength(0);
    expect(session.carArrived(me.carId)?.marks).toMatchObject([{ kind: 'slingshot' }]);
  });

  it('says what each moved car sounds like: its size, the tires it set off on, and which one is mine (#286)', () => {
    const session = solo({ botCars: 1 });
    const me = session.localCar()!;
    expect(session.moveSoundOf(me.carId)).toBeNull();
    session.recomputeTargets();
    me.tire = 12;
    session.recomputeTargets();
    const action = furthestMove(session);
    const target = session.validTargets.get((action as { targetCellId: string }).targetCellId)!;
    const points = session.moveSpendOf(
      target,
      session.cellMap.get((action as { targetCellId: string }).targetCellId)!.laneIndex
    );
    expect(session.applyLocal(action)).toBe(true);
    session.runBots();
    expect(session.moveSoundOf(me.carId)).toEqual({ points, tire: 12, mine: true });
    const bot = session.cars.find((car) => car.isBot)!;
    expect(session.moveSoundOf(bot.carId)).toMatchObject({ mine: false });
  });

  it('marks a push target with its odds, and a locked-up move says so in its sound [push]', () => {
    const session = solo({ botCars: 1, options: ['push_limit'] });
    session.recomputeTargets();
    const me = session.localCar()!;
    const [cellId, info] = [...session.validTargets].find(([, t]) => t.push !== undefined)!;
    const cell = session.cellMap.get(cellId)!;
    expect(session.markerOf(cell, info).lockup).toBe(info.pushRisk);
    session.selectTarget(cellId);
    expect(hud(session).selection).toMatchObject({ pushRisk: info.pushRisk });

    expect(session.applyLocal({ type: 'move', targetCellId: cellId, roll: 0 })).toBe(true);
    expect(session.moveSoundOf(me.carId)).toMatchObject({ lockup: true });
    expect(session.carArrived(me.carId)?.marks).toMatchObject([{ kind: 'lockup' }]);
  });

  it('keeps a race log that replays to the race it played, and drops it once the sandbox edits the race (#169)', () => {
    const session = solo({ botCars: 3, raceLaps: 2, botLevel: 'normal' });
    for (let turn = 0; turn < 120 && !session.finished; turn += 1) playMyTurn(session);
    expect(session.finished).toBe(true);
    const log = session.raceLog()!;
    expect(log.actions.length).toBeGreaterThan(10);
    expect(replayRace(session.ctx, log).at(-1)).toEqual(session.race);

    const edited = solo({ botCars: 1, raceLaps: 2, sandbox: true });
    expect(edited.raceLog()).not.toBeNull();
    edited.sandboxEdit(edited.activeCar.carId, { tire: 50 });
    expect(edited.raceLog()).toBeNull();
  });

  it('a season race (#273): the pinned names, styles and grid reach the cars, the log and the HUD, and it replays', () => {
    const session = solo({
      botCars: 3,
      raceLaps: 2,
      seed: 9,
      names: ['', 'Ada', 'Bo', 'Cy'],
      styles: ['balanced', 'roamer', 'shadow', 'loner'],
      grid: [3, 2, 1, 0]
    });
    expect(session.cars.map((c) => c.style)).toEqual([undefined, 'roamer', 'shadow', 'loner']);
    expect(session.race.turn.order[0]).toBe(4);
    const cars = [...hud(session).cars].sort((a, b) => a.carId - b.carId);
    expect(cars.map((c) => c.name)).toEqual(['You', 'Ada', 'Bo', 'Cy']);
    expect(cars.map((c) => c.style)).toEqual([undefined, 'Roamer', 'Shadow', 'Loner']);

    for (let turn = 0; turn < 120 && !session.finished; turn += 1) playMyTurn(session);
    expect(session.finished).toBe(true);
    const info = session.recapInfo()!;
    expect(info.log.seats.map((s) => s.style)).toEqual([undefined, 'roamer', 'shadow', 'loner']);
    expect(info.log.grid).toEqual([3, 2, 1, 0]);
    expect(info.names).toEqual({ 1: 'You', 2: 'Ada', 3: 'Bo', 4: 'Cy' });
    expect(replayRace(session.ctx, info.log).at(-1)).toEqual(session.race);
  });

  it('a season from before #347: the old styles show and drive as the new drivers, and its race replays', () => {
    const race = (styles: string[]) => {
      const session = solo({
        botCars: 3,
        raceLaps: 1,
        seed: 9,
        styles: styles as PersonalityKey[]
      });
      for (let turn = 0; turn < 60 && !session.finished; turn += 1) playMyTurn(session);
      expect(session.finished).toBe(true);
      return session;
    };
    const old = race(['balanced', 'pusher', 'steady', 'racer']);
    const cars = [...hud(old).cars].sort((a, b) => a.carId - b.carId);
    expect(cars.map((c) => c.style)).toEqual([undefined, 'Roamer', 'Shadow', 'Loner']);
    expect(cars[2]!.styleLine).toBe('Sits in your tow, then slings past.');
    const log = old.recapInfo()!.log;
    expect(log.seats.map((s) => s.style)).toEqual([undefined, 'pusher', 'steady', 'racer']);
    expect(replayRace(old.ctx, log).at(-1)).toEqual(old.race);
    const now = race(['balanced', 'roamer', 'shadow', 'loner']);
    expect(log.actions).toEqual(now.recapInfo()!.log.actions);
  });

  it('recapInfo().order is the recap places, winner first (#273)', () => {
    const session = solo({ botCars: 3, raceLaps: 2, seed: 4 });
    for (let turn = 0; turn < 120 && !session.finished; turn += 1) playMyTurn(session);
    const info = session.recapInfo()!;
    const places = raceRecap(session.ctx, info.log).cars.map((car) => car.carId);
    expect(info.order).toEqual(places);
    expect(info.order[0]).toBe(session.winnerCarId);
  });

  it('a full race against bots plays to the end through the session and announces the finish once', () => {
    const session = solo({ botCars: 2, raceLaps: 1, botLevel: 'hard' });
    expect(session.cars.map((c) => c.botLevel ?? null)).toEqual([null, 'hard', 'hard']);
    session.drainFeel();
    expect(session.takeFinish()).toBe(false);
    let finishEvents = 0;
    for (let turn = 0; turn < 60 && !session.finished; turn += 1) {
      playMyTurn(session);
      finishEvents += session.drainFeel().filter((e) => e.type === 'finish').length;
    }
    expect(session.finished).toBe(true);
    expect(finishEvents).toBe(1);
    expect(session.takeFinish()).toBe(true);
    expect(session.takeFinish()).toBe(false);
    const snap = hud(session);
    expect(snap.finished).toBe(true);
    expect(snap.canControl).toBe(false);
    expect(snap.winnerCarId).toBe(session.winnerCarId);
    expect(snap.cars[0]).toMatchObject({ carId: session.winnerCarId, finished: true });
    // no more moves once it is over
    session.recomputeTargets();
    expect(session.validTargets.size).toBe(0);
    expect(session.canSkip()).toBe(false);
    expect(session.runBots()).toBe(0);
    // every bot turn is in the decision log
    expect(session.botDecisionLog.length).toBeGreaterThan(0);
    expect(session.botDecisionSnapshot(true)).toMatchObject({
      shortMode: true,
      botDecisionCount: session.botDecisionLog.length
    });
  });

  it("the debug snapshot is the e2e hook's view of the race", () => {
    const session = solo();
    session.recomputeTargets();
    const snap = session.debugSnapshot();
    expect(snap.activeCarId).toBe(1);
    expect(snap.cars).toHaveLength(3);
    expect(snap.movement.validTargets).toHaveLength(session.validTargets.size);
    expect(snap.seed).toBe(0);
  });

  it("shows a bot's seeded style, and nothing for seed 0", () => {
    expect(hud(solo()).cars.every((c) => c.style === undefined)).toBe(true);
    const seeded = hud(solo({ seed: 7 }));
    expect(seeded.cars.filter((c) => c.style).map((c) => c.isBot)).toEqual([true, true]);
    expect(hud(solo({ botLevel: 'hard' })).cars.filter((c) => c.style)).toHaveLength(2);
  });

  it('keeps the last 30 log lines', () => {
    const session = solo();
    for (let i = 0; i < 40; i += 1) session.addLog(`line ${i}`);
    expect(session.logLines).toHaveLength(30);
    expect(session.logLines[0]?.text).toBe('line 10');
  });
});

// ---- online --------------------------------------------------------------------------------------------------------

const PLAYERS = [
  { playerId: 'host', name: 'Host' },
  { playerId: 'guest', name: 'Guest' }
];
const SEATS: RaceSeat[] = PLAYERS.map((p) => ({ isBot: false, ownerId: p.playerId }));

// What the server sends: its engine race as a lobby (carId = seatIndex + 1).
function lobbyOf(race: RaceState, over: Partial<PublicLobby> = {}): PublicLobby {
  const active = getActiveCar(race);
  return {
    lobbyId: 'L1',
    status: race.winnerCarId === null ? 'IN_RACE' : 'FINISHED',
    hostPlayerId: 'host',
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    settings: {
      trackId: 'oval16_3lanes',
      totalCars: race.cars.length,
      humanCars: race.cars.filter((c) => !c.isBot).length,
      botCars: race.cars.filter((c) => c.isBot).length,
      raceLaps: race.raceLaps,
      turnTimerSec: 60,
      botLevel: 'normal',
      season: false
    },
    players: PLAYERS.map((p, seatIndex) => ({
      ...p,
      connected: true,
      seatIndex,
      isHost: p.playerId === 'host'
    })),
    raceState: {
      trackId: 'oval16_3lanes',
      raceLaps: race.raceLaps,
      turnIndex: 0,
      activeSeatIndex: active.carId - 1,
      winnerCarId: race.winnerCarId,
      seed: race.seed,
      cars: race.cars.map((car) => ({
        ...structuredClone(car),
        seatIndex: car.carId - 1,
        playerId: car.isBot ? null : car.ownerId,
        name: PLAYERS[car.carId - 1]?.name ?? `Bot ${car.carId}`
      }))
    },
    ...over
  };
}

// The server applies the active player's furthest move.
function serverMove(server: { race: RaceState; ctx: RaceSession['ctx'] }) {
  const targets = computeTargets(server.ctx, server.race, getActiveCar(server.race));
  const best = [...targets]
    .filter(([, t]) => !t.isPitTrigger)
    .sort((a, b) => b[1].distance - a[1].distance)[0]!;
  const result = applyAction(server.ctx, server.race, { type: 'move', targetCellId: best[0] });
  expect(result.ok).toBe(true);
}

function online(localPlayerId: string) {
  // The page starts the scene from the lobby settings, then takes the server's state.
  const session = new RaceSession(TRACK, {
    totalCars: 2,
    humanCars: 2,
    botCars: 0,
    raceLaps: 2,
    seed: 0
  });
  const server = { ctx: session.ctx, race: createRace(session.ctx, SEATS, 2, 0) };
  expect(session.applyServerState(lobbyOf(server.race), localPlayerId)).toEqual({
    respawned: false,
    applied: true
  });
  return { session, server };
}

describe('RaceSession: overtakes (#388)', () => {
  // The guest's page (car 2): the server puts the cars on lane 1 cells, then moves some of them.
  function watching(cells: [string, string]) {
    const { session, server } = online('guest');
    const send = (next: [string, string]) => {
      server.race = structuredClone(server.race);
      server.race.cars.forEach((car, i) => Object.assign(car, { cellId: next[i], lapCount: 0 }));
      session.applyServerState(lobbyOf(server.race), 'guest');
    };
    send(cells);
    for (const id of session.drainMoves()) session.carArrived(id);
    return { session, send };
  }
  const tower = (session: RaceSession, over: Partial<HudView> = {}) => hud(session, over).tower;

  it('my move past a car is an overtake, and the tower trades places only when it arrives', () => {
    const { session, send } = watching(['Z07_L1_00', 'Z05_L1_00']);
    send(['Z07_L1_00', 'Z09_L1_00']);
    session.setCarsMoving(true);
    expect(hud(session).cars.map((c) => c.carId)).toEqual([2, 1]); // the standings are right at once
    expect(tower(session)).toEqual([1, 2]);
    expect(tower(session, { still: true })).toBeUndefined();
    expect(session.carArrived(2)).toEqual({ pass: 'overtake', marks: [] });
    expect(tower(session)).toBeUndefined();
    expect(session.carArrived(2)).toBeNull();
  });

  it('a pit stop arrives with the compound put on, once', () => {
    const { session, server } = online('guest');
    session.applyServerState(lobbyOf(server.race), 'guest');
    const car = server.race.cars[0]!;
    Object.assign(car, { cellId: 'BOX_01', pitServiced: true });
    car.setup = { ...car.setup, compound: 'soft' };
    session.applyServerState(lobbyOf(structuredClone(server.race)), 'guest');
    expect(session.carArrived(car.carId)?.pit).toBe('soft');
    car.cellId = 'PIT_18';
    session.applyServerState(lobbyOf(structuredClone(server.race)), 'guest');
    expect(session.carArrived(car.carId)?.pit).toBeUndefined();
  });

  it('a car that goes past me is heard as being overtaken', () => {
    const { session, send } = watching(['Z05_L1_00', 'Z07_L1_00']);
    send(['Z09_L1_00', 'Z07_L1_00']);
    expect(session.carArrived(1)).toEqual({ pass: 'overtaken', marks: [] });
  });

  it('a move that passes nobody has nothing to play, and a settled board holds nothing', () => {
    const { session, send } = watching(['Z07_L1_00', 'Z03_L1_00']);
    send(['Z07_L1_00', 'Z05_L1_00']);
    expect(session.carArrived(2)).toEqual({ pass: undefined, marks: [] });
    send(['Z07_L1_00', 'Z09_L1_00']);
    session.setCarsMoving(false);
    expect(session.carArrived(2)).toBeNull();
  });

  it('several cars going past me in one go are heard once', () => {
    const session = solo({ botCars: 3 });
    const cells = ['Z07_L1_00', 'Z06_L1_00', 'Z06_L2_00', 'Z05_L1_00'];
    session.cars.forEach((car, i) => Object.assign(car, { cellId: cells[i], lapCount: 0 }));
    session.race.turn = { order: [1, 2, 3, 4], index: 0 };
    session.recomputeTargets();
    // my shortest move, then the three bots behind me drive on
    const [shortest] = [...session.validTargets].sort((a, b) => a[1].distance - b[1].distance);
    expect(session.applyLocal({ type: 'move', targetCellId: shortest![0] })).toBe(true);
    session.runBots();
    expect(hud(session).cars.at(-1)!.carId).toBe(1); // all three went by
    const passes = session.drainMoves().map((id) => session.carArrived(id)?.pass);
    expect(passes.filter((pass) => pass === 'overtaken')).toHaveLength(1);
  });

  it('a place gained on a car in its pit box is an overtake, as the race feed says', () => {
    const { session, send } = watching(['BOX_05', 'PIT_08']);
    send(['BOX_05', 'PIT_12']);
    expect(session.carArrived(2)).toEqual({ pass: 'overtake', marks: [] });
    expect(hud(session).log.some((l) => l.text.includes('passes Host'))).toBe(true);
  });
});

describe('RaceSession: online', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('knows the local car by seat and lets only its player control it', () => {
    const host = online('host').session;
    const guest = online('guest').session;
    expect(host.online).toBe(true);
    expect(hud(host)).toMatchObject({ myCarId: 1, activeCarId: 1, canControl: true });
    expect(hud(guest)).toMatchObject({ myCarId: 2, activeCarId: 1, canControl: false });
    expect(hud(guest).cars.map((c) => c.name)).toEqual(['Host', 'Guest']);
    // nothing to offer the guest while it is the host's turn
    guest.recomputeTargets();
    expect(guest.validTargets.size).toBe(0);
    expect(guest.canSkip()).toBe(false);
    host.recomputeTargets();
    expect(host.validTargets.size).toBeGreaterThan(0);
  });

  it('the turn banner fields switch when the other player moves', () => {
    const { session: guest, server } = online('guest');
    serverMove(server);
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(hud(guest)).toMatchObject({ myCarId: 2, activeCarId: 2, canControl: true });
    serverMove(server);
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(hud(guest)).toMatchObject({ activeCarId: 1, canControl: false });
  });

  it('online, the cars that changed cell since the last state come in turn order from the car that was on turn', () => {
    const { session: guest, server } = online('guest');
    expect(guest.drainMoves()).toEqual([]); // the joining state is not a move
    serverMove(server); // car 1
    serverMove(server); // car 2
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(guest.drainMoves()).toEqual([1, 2]);
    guest.applyServerState(lobbyOf(server.race), 'guest'); // the same state again
    expect(guest.drainMoves()).toEqual([]);
    serverMove(server); // car 1 again
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(guest.drainMoves()).toEqual([1]);
  });

  it("online, a car's last path comes from the diff of two server states, round the cars as they stood", () => {
    const { session: guest, server } = online('guest');
    const [c1] = server.race.cars as [Car, Car];
    const from = c1.cellId;
    serverMove(server); // car 1
    guest.applyServerState(lobbyOf(server.race), 'guest');
    const path = guest.lastMovePath(1);
    expect(path[0]).toBe(from);
    expect(path.at(-1)).toBe(c1.cellId);
    expect(guest.lastMovePath(2)).toEqual([]); // it has not moved
  });

  it('[squeeze] online, a push drives straight through the car, also when the state carries the turn before it (#331)', () => {
    const { session: guest, server } = online('guest');
    const [c1, c2] = server.race.cars as [Car, Car];
    Object.assign(c1, { cellId: 'Z05_L1_00', lapCount: 1 });
    Object.assign(c2, { cellId: 'Z03_L1_00', lapCount: 1, draftTurns: 0 });
    guest.applyServerState(lobbyOf(server.race), 'guest');
    const move = (targetCellId: string) =>
      expect(applyAction(server.ctx, server.race, { type: 'move', targetCellId })).toMatchObject({
        ok: true
      });
    move('Z06_L1_00'); // car 1 is one cell on when car 2 pushes past it
    expect(computeTargets(server.ctx, server.race, c2).get('Z11_L1_00')?.squeezePassed).toBe(1);
    move('Z11_L1_00');
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(guest.lastMovePath(2)).toEqual(
      ['03', '04', '05', '06', '07', '08', '09', '10', '11'].map((z) => `Z${z}_L1_00`)
    );
  });

  it('online, a normal move still goes round a car that moved into the way in the same state (#331)', () => {
    const { session: guest, server } = online('guest');
    const [c1, c2] = server.race.cars as [Car, Car];
    Object.assign(c1, { cellId: 'Z05_L2_00', lapCount: 1 });
    Object.assign(c2, { cellId: 'Z03_L1_00', lapCount: 1 });
    guest.applyServerState(lobbyOf(server.race), 'guest');
    applyAction(server.ctx, server.race, { type: 'move', targetCellId: 'Z06_L1_00' });
    expect(c1.cellId).toBe('Z06_L1_00');
    expect(
      computeTargets(server.ctx, server.race, c2).get('Z08_L1_00')?.squeezePassed
    ).toBeUndefined();
    applyAction(server.ctx, server.race, { type: 'move', targetCellId: 'Z08_L1_00' });
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(guest.lastMovePath(2).at(-1)).toBe('Z08_L1_00');
    expect(guest.lastMovePath(2)).not.toContain('Z06_L1_00');
  });

  it("logs another player's slingshot once from the server's counter", () => {
    const { session: guest, server } = online('guest');
    const [c1, c2] = server.race.cars as [Car, Car];
    Object.assign(c1, { cellId: 'Z05_L1_00', draftTurns: 2 });
    Object.assign(c2, { cellId: 'Z07_L1_00' });
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(
      applyAction(server.ctx, server.race, { type: 'move', targetCellId: 'Z08_L2_00' }).ok
    ).toBe(true);
    expect(c1.slingshots).toBe(1);
    guest.applyServerState(lobbyOf(server.race), 'guest');
    guest.applyServerState(lobbyOf(server.race), 'guest'); // a repeated state is not a second slingshot
    expect(guest.logLines.filter((line) => /slingshot$/.test(line.text))).toHaveLength(1);
    // the guest's own feel: someone else's slingshot is no toast
    expect(guest.drainFeel().some((e) => e.type === 'slingshot')).toBe(false);
  });

  it('waits for the board: while the cars of earlier turns still glide, nobody may act (#189)', () => {
    const { session } = online('host');
    expect(session.canControlActiveCar()).toBe(true);
    session.setCarsMoving(true);
    expect(session.carsMoving()).toBe(true);
    expect(session.canControlActiveCar()).toBe(false);
    expect(session.localCanControl()).toBe(false);
    expect(session.canSkip()).toBe(false);
    expect(session.canSetup()).toBe(false);
    expect(hud(session)).toMatchObject({ canControl: false, carsMoving: true });
    session.setCarsMoving(false);
    expect(session.canControlActiveCar()).toBe(true);
    expect(hud(session)).toMatchObject({ canControl: true, carsMoving: false });
  });

  it('without a seat (spectating) nobody controls anything', () => {
    const { session } = online('host');
    session.applyServerState(lobbyOf(createRace(session.ctx, SEATS, 2, 0)), null);
    expect(session.localCar()).toBeUndefined();
    expect(session.canControlActiveCar()).toBe(false);
  });

  it('holds the dropped car on its target cell while the server is slow, and lets go when it answers', () => {
    vi.useFakeTimers();
    const { session, server } = online('host');
    session.recomputeTargets();
    const action = furthestMove(session);
    const cells = session.cars.map((c) => c.cellId);

    expect(session.applyLocal(action)).toBe(true);
    // the server moves the car, not the page: the state is untouched, and the car is held where it was dropped
    expect(session.cars.map((c) => c.cellId)).toEqual(cells);
    expect(session.heldCarId()).toBe(1);
    expect(session.canControlActiveCar()).toBe(false);
    expect(hud(session).canControl).toBe(false);
    session.recomputeTargets();
    expect(session.validTargets.size).toBe(0);
    expect(session.runBots()).toBe(0); // online the server plays the bots

    vi.advanceTimersByTime(SERVER_WAIT_MS - 100);
    expect(session.heldCarId()).toBe(1);
    expect(session.releaseServerWait()).toBe(false);

    applyAction(server.ctx, server.race, action);
    session.applyServerState(lobbyOf(server.race), 'host');
    expect(session.heldCarId()).toBeNull();
    expect(session.cars[0]!.cellId).toBe(action.type === 'move' ? action.targetCellId : '');
    vi.advanceTimersByTime(200);
    expect(session.releaseServerWait()).toBe(false); // nothing left to release
  });

  it('unlocks by itself when the server never answers', () => {
    vi.useFakeTimers();
    const { session } = online('host');
    session.recomputeTargets();
    session.applyLocal(furthestMove(session));
    vi.advanceTimersByTime(SERVER_WAIT_MS);
    expect(session.releaseServerWait()).toBe(true);
    expect(session.heldCarId()).toBeNull();
    expect(session.canControlActiveCar()).toBe(true);
  });

  it('joining mid-race seeds the feel memory: no toast for laps already done', () => {
    const { session, server } = online('host');
    session.drainFeel();
    const rejoin = new RaceSession(TRACK, {
      totalCars: 2,
      humanCars: 2,
      botCars: 0,
      raceLaps: 2,
      seed: 0
    });
    rejoin.drainFeel(); // the scene's first render, before the server state
    server.race.cars[0]!.lapCount = 1;
    rejoin.applyServerState(lobbyOf(server.race), 'host');
    expect(rejoin.drainFeel()).toEqual([]);
    // a lap crossed while watching does toast
    session.applyServerState(lobbyOf(server.race), 'host');
    expect(session.drainFeel()).toContainEqual({ type: 'lap', lap: 2, laps: 2, final: true });
  });

  it("another player's lap is not my toast, even while their car is the active one", () => {
    const { session: guest, server } = online('guest');
    guest.drainFeel();
    server.race.cars[0]!.lapCount = 1;
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(guest.activeCar.carId).toBe(1);
    expect(guest.drainFeel()).toEqual([]);
  });

  it('logs the end of the race once, with the winner', () => {
    const { session, server } = online('guest');
    server.race.winnerCarId = 2;
    session.applyServerState(lobbyOf(server.race), 'guest');
    session.applyServerState(lobbyOf(server.race), 'guest');
    expect(session.logLines.filter((l) => l.kind === 'finish').map((l) => l.text)).toEqual([
      'Guest finishes P1',
      'Result: P2 Host'
    ]);
    expect(session.takeFinish()).toBe(true);
    expect(hud(session)).toMatchObject({ finished: true, winnerCarId: 2, canControl: false });
  });

  it('a new car composition rebuilds the local race; a lobby without a race leaves it there', () => {
    const session = solo({ botCars: 3 });
    const waiting = lobbyOf(createRace(session.ctx, SEATS, 2, 0), { status: 'WAITING' });
    expect(session.applyServerState(waiting, 'host')).toEqual({ respawned: true, applied: false });
    expect(session.cars).toHaveLength(2);
    expect(session.applyServerState(waiting, 'host')).toEqual({ respawned: false, applied: false });
  });

  it('says who was auto-played; what the turn did comes from the state', () => {
    const { session } = online('host');
    session.applyTurnApplied('L1', 'guest', { type: 'move', targetCellId: 'Z02_L1_00' }, 'timeout');
    session.applyTurnApplied('L1', 'host', { type: 'pit', targetCellId: 'BOX_01' });
    session.applyTurnApplied('L1', 'guest', { type: 'skip' }, 'force_skip');
    session.applyTurnApplied('other', 'host', { type: 'skip' }, 'timeout');
    session.applyTurnApplied('L1', 'nobody', { type: 'skip' }, 'timeout');
    expect(session.logLines.map((l) => l.text)).toEqual([
      'Guest was auto-played (timeout)',
      'Guest was auto-played (host skip)'
    ]);
  });

  it("says a server move with the driver's name and distance (the same feedLines as solo): no cell id, no 'to play'", () => {
    const { session: guest, server } = online('guest');
    serverMove(server);
    guest.applyServerState(lobbyOf(server.race), 'guest');
    expect(guest.logLines).toHaveLength(1);
    expect(guest.logLines[0]).toMatchObject({ kind: 'move', carId: 1 });
    expect(guest.logLines[0]!.text).toMatch(/^Host \+\d+ cells/);
    expect(hud(guest).log.map((l) => l.mine)).toEqual([false]); // the guest's car is 2
  });
});

// ---- sandbox -------------------------------------------------------------------------------------------------------

describe('RaceSession: sandbox', () => {
  it("starts editing: the bots wait and the active car's targets show, bot or not", () => {
    const session = solo({ sandbox: true });
    expect(session.editing).toBe(true);
    expect(hud(session).sandbox).toBe('edit');
    expect(session.sandboxSelect(2)).toBe(true);
    expect(session.sandboxSelect(2)).toBe(false); // already active
    expect(session.runBots()).toBe(0);
    session.recomputeTargets();
    expect(session.activeCar.carId).toBe(2);
    expect(session.validTargets.size).toBeGreaterThan(0);
    expect(session.canSkip()).toBe(false);
    expect(session.sandboxSnapshot()).toMatchObject({
      editing: true,
      activeCarId: 2,
      carIds: [1, 2, 3],
      car: { isBot: true }
    });
  });

  it('edits, drops and loads positions without celebrating', () => {
    const session = solo({ sandbox: true });
    session.drainFeel();
    session.sandboxEdit(1, { lapCount: 1 });
    expect(session.cars[0]!.lapCount).toBe(1);
    expect(session.drainFeel()).toEqual([]); // the edit reseeded the memory
    session.drainFeel();

    const free = TRACK.cells.find(
      (c) => c.laneIndex === 2 && !session.cars.some((car) => car.cellId === c.id)
    )!;
    session.sandboxDrop(1, free.id);
    expect(session.cars[0]!.cellId).toBe(free.id);
    expect(session.drainFeel()).toEqual([]);
    session.sandboxDrop(1, null); // dropped away from any cell: nothing changes
    expect(session.cars[0]!.cellId).toBe(free.id);

    session.loadPosition('{nope');
    expect(session.logLines.at(-1)?.text).toBe('Load refused: not JSON.');
    session.loadPosition(JSON.stringify(session.debugSnapshot()));
    expect(session.logLines.at(-1)?.text).toBe('Position loaded.');

    session.setEditing(false);
    expect(hud(session).sandbox).toBe('play');
    expect(session.logLines.at(-1)?.text).toBe('Sandbox: playing from here.');
  });

  it('a position with `play` is played at once, with no grid setup', () => {
    const session = solo({ sandbox: true });
    const snapshot = session.debugSnapshot();
    session.loadPosition(JSON.stringify(snapshot));
    expect(session.editing).toBe(true);
    session.loadPosition(JSON.stringify({ ...snapshot, play: true }));
    expect(session.editing).toBe(false);
    expect(session.canSetup()).toBe(false);
    session.recomputeTargets();
    expect(session.localCanControl()).toBe(true);
  });
});

describe('RaceSession: tap to move', () => {
  const firstTarget = (session: RaceSession, pit = false) =>
    [...session.validTargets].find(([, t]) => t.isPitTrigger === pit)!;

  it('a picked target shows its card with the same numbers as the hover tooltip, and replaces the tooltip', () => {
    const session = solo();
    session.recomputeTargets();
    const [cellId] = firstTarget(session);
    const hoverCell = session.cellMap.get(cellId)!;
    const hover = hud(session, { hoverCell }).hover;

    expect(session.selectTarget(cellId)).toBe(true);
    const snap = hud(session, { hoverCell });
    expect(snap.selection).toEqual(hover);
    expect(snap.hover).toBeNull();
    expect(session.selectedTarget()?.cellId).toBe(cellId);
    expect(hud(session, { showCarsAndMoves: false }).selection).toBeNull();
  });

  it('a pit-box target is flagged, so the card offers a pit stop', () => {
    const session = solo();
    const car = session.activeCar;
    car.cellId = 'PIT_04'; // its own box is offered next
    session.recomputeTargets();
    const [cellId] = firstTarget(session, true);
    session.selectTarget(cellId);
    expect(hud(session).selection?.isPit).toBe(true);
  });

  it("only one of the player's own targets can be picked, and Cancel drops it", () => {
    const session = solo();
    session.recomputeTargets();
    expect(session.selectTarget(session.activeCar.cellId)).toBe(false); // not a target
    expect(hud(session).selection).toBeNull();
    const [cellId] = firstTarget(session);
    session.selectTarget(cellId);
    session.clearSelection();
    expect(session.selectedTarget()).toBeNull();
    expect(hud(session).selection).toBeNull();
  });

  it('the pick goes away when the turn is played, and does not come back on a later turn', () => {
    const session = solo();
    session.recomputeTargets();
    const [cellId] = firstTarget(session);
    session.selectTarget(cellId);
    playMyTurn(session);
    expect(session.selectedTarget()).toBeNull();
    expect(hud(session).selection).toBeNull();
  });

  it("online: nothing can be picked on the other player's turn, and the pick goes while the server answers", () => {
    vi.useFakeTimers();
    const guest = online('guest').session;
    guest.recomputeTargets();
    expect(guest.selectTarget('Z02_L1_00')).toBe(false);

    const { session: host, server } = online('host');
    host.recomputeTargets();
    const [cellId] = firstTarget(host);
    host.selectTarget(cellId);
    host.applyLocal({ type: 'move', targetCellId: cellId });
    expect(host.selectedTarget()).toBeNull();

    vi.advanceTimersByTime(SERVER_WAIT_MS); // no answer: the input unlocks again
    host.releaseServerWait();
    host.recomputeTargets();
    const [again] = firstTarget(host);
    host.selectTarget(again);
    host.applyServerState(lobbyOf(server.race), 'host');
    expect(host.selectedTarget()).toBeNull();
    vi.useRealTimers();
  });

  it('the sandbox editor never picks: dragging is how cars move there', () => {
    const session = solo({ sandbox: true });
    session.recomputeTargets();
    const [cellId] = firstTarget(session);
    expect(session.selectTarget(cellId)).toBe(false);
  });
});

describe('RaceSession: following a car (#135)', () => {
  it('follows a known car, the same car again or null stops, an unknown car is nobody', () => {
    const session = solo();
    expect(session.followCar(2)).toBe(2);
    expect(session.followed).toBe(2);
    expect(session.followCar(3)).toBe(3);
    expect(session.followCar(3)).toBeNull();
    expect(session.followCar(99)).toBeNull();
    session.followCar(2);
    expect(session.followCar(null)).toBeNull();
    expect(hud(session).follow).toBeNull();
  });

  it("shows only the followed car's lines, from a feed that keeps more than the 30 on screen", () => {
    const session = solo({ raceLaps: 5 });
    for (let i = 0; i < 12; i += 1) playMyTurn(session);
    session.addLog('Sandbox: editing.'); // about no car
    const all = session.logLines;
    expect(all).toHaveLength(30);
    session.followCar(2);
    const mine = session.logLines;
    expect(mine.every((line) => line.carId === 2)).toBe(true);
    // car 2 played 12 turns: its own lines go back further than the last 30 of everyone's
    expect(mine.length).toBeGreaterThan(all.filter((line) => line.carId === 2).length);
    expect(hud(session).log.map((l) => l.text)).toEqual(mine.map((l) => l.text));
    session.followCar(null);
    expect(session.logLines.at(-1)?.text).toBe('Sandbox: editing.');
  });

  it('records what each move did, the player and the bots alike', () => {
    const session = solo({ raceLaps: 5 }); // one move a bot
    const before = structuredClone(session.cars);
    playMyTurn(session);
    for (const prev of before) {
      const car = session.cars.find((c) => c.carId === prev.carId)!;
      const [move, ...more] = session.lastLapMoves(prev.carId);
      expect(more).toEqual([]);
      expect(move!.path[0]).toBe(prev.cellId);
      expect(move!.path.at(-1)).toBe(car.cellId);
      expect(move!.moveSpend).toBe(car.moveCycle.spent[0]);
      expect(move!.cells).toBeGreaterThan(0);
      expect(move!.tireUsed).toBeCloseTo(prev.tire - car.tire);
      expect(move!.fuelUsed).toBeCloseTo(prev.fuel - car.fuel);
      expect(move!).toMatchObject({ lap: 1, pit: false });
    }
    session.followCar(2);
    const { path: _path, progress: _progress, ...shown } = session.lastLapMoves(2)[0]!;
    expect(hud(session).follow).toEqual({ carId: 2, moves: [shown] });
  });

  it('keeps the moves of the last lap: those that ended less than a lap behind the car', () => {
    const session = solo({ botCars: 1 });
    let turns = 0;
    while ((session.cars[0]!.lapCount ?? 0) < 1 && !session.finished) {
      playMyTurn(session);
      turns += 1;
    }
    playMyTurn(session);
    turns += 1;
    const now = hud(session).cars.find((c) => c.carId === 1)!.progress;
    const moves = session.lastLapMoves(1);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.length).toBeLessThan(turns);
    expect(moves.every((m) => m.progress > now - session.ctx.trackIndex.spineLen)).toBe(true);
    // the path joins up: each move starts where the one before it ended
    for (let i = 1; i < moves.length; i += 1) {
      expect(moves[i]!.path[0]).toBe(moves[i - 1]!.path.at(-1));
    }
  });

  it("online, records a server move from the state, with the move points of the car's cycle", () => {
    const { session: guest, server } = online('guest');
    serverMove(server);
    guest.applyServerState(lobbyOf(server.race), 'guest');
    const host = server.race.cars[0]!;
    expect(guest.lastLapMoves(1)).toEqual([
      expect.objectContaining({ moveSpend: host.moveCycle.spent[0], lap: 1, pit: false })
    ]);
    expect(guest.lastLapMoves(1)[0]!.path.at(-1)).toBe(host.cellId);
    expect(guest.lastLapMoves(2)).toEqual([]);
  });

  it('a sandbox edit starts the history over; a new car composition forgets the followed car', () => {
    const session = solo({ sandbox: true, raceLaps: 5 }); // one move a bot
    session.setEditing(false);
    playMyTurn(session);
    session.followCar(2);
    expect(session.followedMoves()).toHaveLength(1);
    session.sandboxEdit(1, { lapCount: 0 });
    expect(session.followedMoves()).toEqual([]);
    expect(session.followed).toBe(2);

    const waiting = lobbyOf(createRace(session.ctx, SEATS, 2, 0), { status: 'WAITING' });
    session.applyServerState(waiting, 'host');
    expect(session.followed).toBeNull();
  });
});

// The setup panel (#148): the three compounds, the fuel load, the Suggested setup.
describe('setup panel data', () => {
  const fiveLaps = () => solo({ botCars: 1, raceLaps: 5 });

  it('estimates a stint for each compound from the tank the load gives, not from a full one', () => {
    const session = fiveLaps();
    const setup = session.activeCar.setup;
    const stints = session.pitStints({ ...setup, fuelLoad: 60 });
    expect(stints.hard.cells).toBeGreaterThan(stints.medium.cells);
    expect(stints.medium.cells).toBeGreaterThan(stints.soft.cells);
    const full = session.pitStints({ ...setup, fuelLoad: 100 });
    expect(stints.hard.cells).toBeLessThan(full.hard.cells);
  });

  it('says how far the tank goes and how long it is heavy; a stop says where it tops up to', () => {
    const session = fiveLaps();
    const setup = { ...session.activeCar.setup, wing: 'medium' as const };
    expect(session.fuelNote({ ...setup, fuelLoad: 100 })).toMatch(
      /^8\.9 laps at 8s · heavy 2\.7 laps$/ // 250 cells, the first 75 of them heavy
    );
    expect(session.fuelNote({ ...setup, fuelLoad: 70 })).toMatch(/not heavy$/);
    // after the first move the setup is closed: a panel from here on is a stop, which tops up to the load
    session.activeCar.setupLocked = true;
    session.activeCar.fuel = 20;
    expect(session.fuelNote({ ...setup, fuelLoad: 80 })).toMatch(/^refuels to 80% · \d\.\d laps/);
    expect(session.fuelNote({ ...setup, fuelLoad: 60 })).toMatch(/^refuels to 60% · /);
    session.activeCar.fuel = 90;
    expect(session.fuelNote({ ...setup, fuelLoad: 60 })).toMatch(/^refuels to 90% · /);
  });

  it('suggests on the grid the setup every car starts on, from every row, and again after a change', () => {
    // each of 11 seats plays from its own cell; the rows behind the line have some cells more to go
    for (let raceLaps = 1; raceLaps <= 12; raceLaps += 1) {
      const session = solo({ totalCars: 11, humanCars: 11, botCars: 0, raceLaps });
      for (let i = 0; i < 11; i += 1) {
        session.race.turn.index = i;
        expect(session.canSetup()).toBe(true);
        expect(session.suggestedSetup(), `${raceLaps} laps`).toEqual(session.activeCar.setup);
      }
    }
    const session = fiveLaps();
    const start = structuredClone(session.activeCar.setup);
    session.applyLocal({ type: 'setup', setup: { ...start, compound: 'hard', fuelLoad: 100 } });
    expect(session.activeCar.setup.compound).toBe('hard');
    expect(session.suggestedSetup()).toEqual(start);
  });

  it('an online race shows its own fuel load on the HUD card', () => {
    const session = new RaceSession(TRACK, {
      totalCars: 2,
      humanCars: 2,
      botCars: 0,
      raceLaps: 8,
      seed: 0
    });
    const race = createRace(session.ctx, SEATS, 8, 0); // long enough to start on a heavy tank
    expect(session.applyServerState(lobbyOf(race), 'host')).toMatchObject({ applied: true });
    expect(session.canSetup()).toBe(true);
    const mine = session
      .hudSnapshot(view())!
      .cars.find((c) => c.carId === session.localCar()!.carId);
    expect(mine).toMatchObject({ compound: 'hard', cap: 8, heavy: true });
  });

  it('the pace of a setup follows the tank: one point less while it is heavy', () => {
    const session = fiveLaps();
    const setup = session.activeCar.setup;
    expect(session.paceOf({ ...setup, fuelLoad: 100 })).toBe(
      session.paceOf({ ...setup, fuelLoad: 70 }) - 1
    );
  });
});

describe('RaceSession: setup, then the start lights (#388)', () => {
  const closed = { offered: true, open: false };
  const lowSoft = {
    compound: 'soft' as const,
    psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
    wing: 'low' as const,
    fuelLoad: 70
  };
  // bots in grid slots 0 and 1, the player third
  const offPole = () => {
    const session = solo({ raceBegins: 'solo', grid: [2, 0, 1] });
    session.holdBots();
    return session;
  };
  const mine = (session: RaceSession) => hud(session).cars.find((c) => c.carId === 1)!;

  // what the scene does when the lights say go
  const go = (session: RaceSession) => {
    expect(session.takeStart(closed)).toBe(true);
    expect(session.releaseBots()).toBe(true);
    session.runBots();
    session.recomputeTargets();
    const planned = session.takePlannedSetup();
    if (planned) expect(session.applyLocal({ type: 'setup', setup: planned })).toBe(true);
  };

  it('on pole the lights wait for the panel, then play once; nothing is held', () => {
    const session = solo({ raceBegins: 'solo' });
    session.holdBots();
    expect(session.takeStart({ offered: false, open: false })).toBe(false);
    expect(session.takeStart({ offered: true, open: true })).toBe(false);
    expect(session.planSetup(lowSoft)).toBe(false); // on turn: played at once
    expect(session.takeStart(closed)).toBe(true);
    expect(session.takeStart(closed)).toBe(false);
    expect(session.releaseBots()).toBe(false);
  });

  it("off pole the panel is the player's, and no bot moves before the green", () => {
    const session = offPole();
    const cells = session.cars.map((car) => car.cellId);
    expect(session.canSetup()).toBe(true);
    expect(session.setupCar().carId).toBe(1);
    expect(session.planSetup(lowSoft)).toBe(true);
    expect(session.runBots()).toBe(0);
    session.recomputeTargets();
    expect(session.cars.map((car) => car.cellId)).toEqual(cells);
    expect(session.canControlActiveCar()).toBe(false);
    expect(bannerText(hud(session))).toBe('Get ready'); // no bot is playing yet
    expect(hud(session).canSetup).toBe(true);
    expect(mine(session)).toMatchObject({ compound: 'soft', wing: 'low' });
    expect(session.setupCar().setup).toEqual(lowSoft);
  });

  it('off pole the choice is the first logged action of the first turn, and the log replays', () => {
    const session = offPole();
    session.planSetup(lowSoft);
    go(session);
    const actions = session.raceLog()!.actions;
    expect(actions.map((a) => a.type)).toEqual(['move', 'move', 'setup']);
    expect(session.cars[0]).toMatchObject({ setup: lowSoft, fuel: 70 });
    expect(session.takePlannedSetup()).toBeNull();
    expect(session.canSetup()).toBe(true); // until the first move
    const replayed = replayRace(session.ctx, session.raceLog()!).at(-1);
    expect(replayed).toEqual(session.race);
  });

  it('off pole, Cancel keeps the dealt setup', () => {
    const session = offPole();
    const dealt = session.cars[0]!.setup;
    go(session);
    expect(session.raceLog()!.actions.map((a) => a.type)).toEqual(['move', 'move']);
    expect(session.cars[0]!.setup).toEqual(dealt);
  });

  it('online a player off turn chooses first, and the choice is handed out once, on their turn', () => {
    const server = solo({ botCars: 1 });
    const seats: RaceSeat[] = [
      { isBot: false, ownerId: 'host' },
      { isBot: false, ownerId: 'guest' }
    ];
    server.race = createRace(server.ctx, seats, 2, 0);
    const lobby = () => lobbyOf(server.race);
    const session = new RaceSession(TRACK, {
      totalCars: 2,
      humanCars: 2,
      botCars: 0,
      raceLaps: 2,
      raceBegins: 'online'
    });
    session.applyServerState(lobby(), 'guest');
    session.holdBots(); // online nothing waits
    expect(session.releaseBots()).toBe(false);
    expect(session.takeStart({ offered: false, open: false })).toBe(false);
    expect(session.planSetup(lowSoft)).toBe(true);
    expect(session.takeStart(closed)).toBe(true);
    expect(session.takePlannedSetup()).toBeNull();
    expect(bannerText(hud(session))).toBe('Waiting for Host - you play next');
    expect(session.setupStillOpen()).toBe(true); // an early menu stays while the others play

    applyAction(server.ctx, server.race, { type: 'skip' }, undefined);
    server.race.turn.index = 1;
    session.applyServerState(lobby(), 'guest');
    session.setCarsMoving(true); // and when their turn comes, cars still gliding
    expect(session.setupStillOpen()).toBe(true);
    expect(session.takePlannedSetup()).toEqual(lowSoft);
    expect(session.takePlannedSetup()).toBeNull();

    // the timer plays that turn: the setup is locked, the menu closes
    applyAction(server.ctx, server.race, { type: 'skip' }, undefined);
    server.race.cars[1]!.setupLocked = true;
    session.applyServerState(lobby(), 'guest');
    expect(session.setupStillOpen()).toBe(false);
  });

  it.each([
    ['a page that did not see the race begin', {}],
    ['the sandbox', { raceBegins: 'solo' as const, sandbox: true }]
  ])('no lights and no holding for %s', (_name, over) => {
    const session = solo({ ...over, grid: [2, 0, 1] });
    session.holdBots();
    expect(session.releaseBots()).toBe(false);
    expect(session.takeStart(closed)).toBe(false);
  });
});
