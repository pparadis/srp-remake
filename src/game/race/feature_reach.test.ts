import { describe, expect, it } from 'vitest';
import { bigCtx, ctx, pct, play, type Reach } from './feature_reach_races';

// Reachability: a rule that is never exercised in play passes every test that builds its own position, and the player
// never sees it (drafting did exactly that, issue #98: 0 of 498 turns began in a draft). So these play whole races with
// bots only, nobody placing cars, and count how often each rule with an effect the player can see comes up.
//
// The bands are wide on purpose: they fail when a rule becomes unreachable or runs all the time, not on balance noise.
// The numbers are printed so a drift inside the band is still visible in the test output.
//
// Split over files so they run on several cores. This one: what moves do in short races. The others: _wear (tire, fuel,
// race options), _stops (bots pitting), _traffic (full fields, play order, bends and lanes). _races holds what they share.
describe.each([
  { name: 'the oval', raceCtx: ctx },
  { name: 'the big oval', raceCtx: bigCtx }
])('rules come up in play on $name', ({ name, raceCtx }) => {
  // 3 laps; 4 and 8 cars (a thin field and a crowded one); 10 seeds: more than the 4 that once hid a failure.
  const seeds = Array.from({ length: 10 }, (_slot, i) => i + 1);
  const reach = play(raceCtx, [4, 8], seeds, 3);

  it('prints what the bots did, so a drift inside the bands is visible', () => {
    console.log(
      `${name}: reach over ${reach.races} races, ${reach.moves} moves: ` +
        `in tow ${pct(reach.inTow, reach.moves).toFixed(1)}%, ended tucked ${pct(reach.endedTucked, reach.moves).toFixed(1)}%, ` +
        `slingshots ${(reach.slingshots / reach.races).toFixed(1)}/race (${(reach.slingshotOnly / reach.races).toFixed(1)} to a cell only it reaches), squeezes ${(reach.squeezes / reach.races).toFixed(1)}/race (${reach.squeezesByChoice} of ${reach.squeezes} by choice), only a push or the pit entry ${reach.pitOrSkips}, ` +
        `multi lane change ${reach.multiLaneChange}, passes 2+ cars ${reach.passesTwoOrMore}, lane changes ${pct(reach.laneChanges, reach.moves).toFixed(1)}%, ` +
        `pit stops ${(reach.pitStops / reach.races).toFixed(1)}/race`
    );
    expect(reach.moves).toBeGreaterThan(500);
  });

  it('drafting: a real share of moves start in a tow, and the slingshot is played [drafting] [slingshot]', () => {
    // Before #98 this was 0.4% of turns and 0 slingshots: the rule was judged at a moment no car could satisfy it.
    expect(pct(reach.inTow, reach.moves), 'moves that started in a tow, %').toBeGreaterThanOrEqual(
      10
    );
    expect(pct(reach.inTow, reach.moves), 'moves that started in a tow, %').toBeLessThanOrEqual(95);
    expect(
      pct(reach.endedTucked, reach.moves),
      'moves that ended tucked in, %'
    ).toBeGreaterThanOrEqual(10);
    expect(reach.slingshots / reach.races, 'slingshots per race').toBeGreaterThanOrEqual(1);
    // the extra cell of #345: 5.5 a race on the small oval, 13.6 on the big one
    expect(
      reach.slingshotOnly / reach.races,
      'slingshots per race to a cell only they reach'
    ).toBeGreaterThanOrEqual(1);
  });

  it('a car with other moves pushes past the one ahead now and then, not all the time (#331) [squeeze]', () => {
    // A push by choice is rare on the big oval (about 0.4 a race, #39): 20 races are too few to count it, so 80 there.
    const counted = [reach];
    if (raceCtx === bigCtx) {
      const more = Array.from({ length: 30 }, (_slot, i) => i + 11);
      counted.push(play(raceCtx, [4, 8], more, 3));
    }
    const sum = (count: (r: Reach) => number) => counted.reduce((total, r) => total + count(r), 0);
    expect(
      sum((r) => r.squeezesByChoice) / sum((r) => r.races),
      'pushes by choice per race'
    ).toBeGreaterThan(0.3);
    expect(
      pct(
        sum((r) => r.squeezes),
        sum((r) => r.moves)
      ),
      'moves that are a push, %'
    ).toBeLessThanOrEqual(20);
  }, 180_000); // 60 more races: about 30 s plain, several times that with coverage on

  it('lane changes and multi-lane-change routes come up', () => {
    expect(pct(reach.laneChanges, reach.moves), 'moves that change lane, %').toBeGreaterThanOrEqual(
      5
    );
    expect(reach.multiLaneChange, 'go-rounds and zig-zags').toBeGreaterThan(0);
  });

  it('[route-search] a move may pass two or more cars (#102), and it is not the usual move', () => {
    // Before #102 a lane change stopped at the second car of its lane and a go-around at the second of the start lane.
    expect(reach.passesTwoOrMore, 'moves that pass 2+ cars').toBeGreaterThan(0);
    expect(
      pct(reach.passesTwoOrMore, reach.moves),
      'moves that pass 2+ cars, %'
    ).toBeLessThanOrEqual(50);
  });

  it('no move on the track runs through the pit lane (#329) [pit-entry]', () => {
    expect(reach.pitDriveThroughs, 'turns offered a move through the pit lane').toBe(0);
  });

  it('pit stops come up in a race long enough to need one (3 laps is a sprint with no stop) [pit-stop]', () => {
    const long = play(raceCtx, [4], [1, 2, 3, 4], 12);
    console.log(
      `${name}: reach over ${long.races} 12-lap races: pit stops ${(long.pitStops / long.races).toFixed(1)}/race`
    );
    expect(long.pitStops / long.races, 'pit stops per race').toBeGreaterThanOrEqual(1);
  }, 30_000); // four 12-lap races: about 1.3 s plain, over 5 s with coverage on
});
