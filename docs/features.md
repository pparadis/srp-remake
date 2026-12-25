# Race rule features

Every rule of a race, one entry each (game modes such as the championship, bot levels, online play and replay are not
here). The id is what the guarding tests carry in their title: `git grep '\[drafting\]'` finds them.
`tools/features.test.ts` fails when an id has no tagged test, a tag has no entry here, a doc link is broken, or the
default rules version has no history line.

To add a rule: add its entry (id, one sentence, link to its doc section, issue), put `[id]` in the title of the tests
that guard it, and add it to the history line of the rules version that brings it.

"(v6 only)" and the like mark a feature that is not in every version still playable (v3, v4, v6).

## Movement

- `route-search`: A car may move to a free cell that a route along `next[]` over free cells reaches within the move cap. [Occupancy](movement-spec.md#occupancy), #102
- `lane-change-price`: A move costs the cells it walks, plus one point for each diagonal lane change. [Price of a lane change](movement-spec.md#price-of-a-lane-change), #35
- `no-sideways-change`: A lane change must end ahead of the start, never beside it in the same zone. [Lane change rules](movement-spec.md#lane-change-rules), #108
- `move-budget`: A car spends its move points from a budget that covers a cycle of five moves. [Step budget](movement-spec.md#step-budget), none found
- `squeeze`: A boxed-in car may pass through other cars to a free cell for two extra points per car passed. [Squeeze](movement-spec.md#squeeze-boxed-in), none found
- `pit-exit-squeeze`: A car blocked at the pit exit may squeeze out onto lane 1, up to three cells. [Pit exit squeeze](movement-spec.md#pit-exit-squeeze), none found
- `skip-only-when-stuck`: A car may skip only when it has no target, squeeze targets included. [Squeeze](movement-spec.md#squeeze-boxed-in), none found

## Drafting

- `drafting`: A move that ends one or two cells behind a car in the same lane makes the next move wear less fuel and tire. [Drafting](movement-spec.md#drafting-slipstream-issues-55-and-98), #55, #98
- `slingshot`: After two such moves in a row, a lane change costs no extra point. [Drafting](movement-spec.md#drafting-slipstream-issues-55-and-98), #55

## Pit lane

- `pit-entry`: The pit lane is entered only from lane 1, from the zone just before the entry cell, and the entry ends the move (on v3 and v4 a route could run through the pit lane). [Pit rules](movement-spec.md#pit-rules), #329
- `pit-lane`: In the pit lane a car moves one cell at a time or jumps from next to a box to a box ahead, and leaves onto lane 1. [Pit rules](movement-spec.md#pit-rules), none found
- `pit-stop`: A stop on a pit box fits fresh tires, refuels, may change the setup and costs the car its next turn. [Pit rules](movement-spec.md#pit-rules), none found
- `no-second-stop`: After a stop, pit boxes are not offered again until the car has left the pit lane. [Pit rules](movement-spec.md#pit-rules), none found
- `pit-exit-skip`: After a stop, a car in a pit box may jump to the pit lane cell just past the last box. [Pit rules](movement-spec.md#pit-rules), none found
- `pit-lane-passing` (v4, v6 only): A car in the pit lane takes the first free cell past the cars in front of it. [Pit rules](movement-spec.md#pit-rules), #249

## Race

- `lap-counting`: Crossing the start line in any lane, the pit lane included, completes a lap, and the first car to the race distance wins. [Laps](movement-spec.md#laps), none found
- `seeded-grid`: The race seed decides every car's grid slot (except championship race 3, whose grid is reversed from the standings), and the pole sitter plays first. [Seed, personalities and the grid](bot-system.md#seed-personalities-and-the-grid), none found
- `leader-first` (v4, v6 only): Each round the cars play in standing order, the leader first. [Play order](movement-spec.md#play-order-on-rules-v4-138), #138

## Car and resources

- `grid-setup`: A car may change its setup for free until it has played its first turn. [Car setup](strategy-and-feel.md#car-setup-compound-fuel-load-wing-rules-v3-148), #48
- `compounds`: Hard, medium and soft tires differ in move cap, budget and life. [Resources](movement-spec.md#resources-on-rules-v3-148), #148
- `fuel-load`: A car chooses its fuel load, 40 to 100, and a stop refuels up to it. [Resources](movement-spec.md#resources-on-rules-v3-148), #148
- `heavy-tank`: A car holding more than 70 fuel has one move point less in its budget. [Resources](movement-spec.md#resources-on-rules-v3-148), #148
- `wear-by-move-size`: A move of 7 points or less wears less fuel and tire per cell than an 8, and a 9 wears more. [Resources](movement-spec.md#resources-on-rules-v3-148), #148
- `worn-out`: A car with a tire or the tank empty moves at most 4 points. [Resources](movement-spec.md#resources-on-rules-v3-148), #148
- `wing`: The wing level trades one budget point for more or less tire and fuel wear. [Downforce](strategy-and-feel.md#downforce-wing), #48
- `lane-factors` (v3, v4 only): The inner lane wears more tire and less fuel, the outer lane the reverse. [Costs](movement-spec.md#costs), none found
- `lane-trade-off` (v6 only): Tire wear per cell falls with the lane's length and fuel is the same in every lane. [Lanes as a trade-off](movement-spec.md#lanes-as-a-trade-off-on-rules-v6-268), #268

## History

One line per rules id: what it brought. A tag holds the code of that version.

- `v1` (2026-10-16, retired): every rule of its time, with distances read from `forwardIndex`. #118, tag `rules-v1`
- `v2` (2026-10-18, retired): distances by lap position, `route-search` with no cap on cars passed. #114, #102, tag `rules-v2`
- `v3` (2026-10-22): `compounds`, `fuel-load`, `heavy-tank`, `wear-by-move-size`; tire pressures ignored. #148, #163, tag `rules-v3`
- `v4` (2026-10-31): `leader-first`, `pit-lane-passing`. #138, #249, tag `rules-v4`
- `v5` (2026-11-24, retired): the draft of `v6`; its races keep their result and no longer replay. #268, no tag
- `v6` (2026-12-25, default): `lane-trade-off` replaces `lane-factors`; `pit-entry` ends the move. #268, #329, #311, tag `rules-v6`
