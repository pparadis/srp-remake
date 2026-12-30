---
name: race-rules
description: Race rules guide: moves and lane changes, drafting, push past, pit lane, tires, fuel and wear, play order, laps and standings. Read before touching src/game/systems/, src/game/race/, docs/features.md or a test of a race rule.
---

# Race rules

This guide says where the rules are written; it does not repeat them.

- `docs/features.md`: the rules themselves, one entry per id, each with the code it lives in (**In the code**), its
  tests and **When you change it**. Read the entry of what you touch and those under its **Works with**.
- `docs/movement-spec.md`: how the engine computes the moves (route search, lane-change price, pit cells, laps,
  drafting) and the measurements behind some numbers.
- `docs/bot-system.md`: the bots (`bot_system.ts`, `bot_plan.ts`, `bot_hard.ts`, `bot_style.ts`): levels, seed,
  personalities, benchmark, known gaps.
- Changing a rule: the steps are in `AGENTS.md`, "Changing a rule".

| You are touching            | Entries in `docs/features.md`                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| Targets, prices, the budget | `route-search`, `lane-change-price`, `one-lane-a-move`, `no-sideways-change`, `move-budget`            |
| Push past, skip             | `squeeze`, `pit-exit-squeeze`, `skip-only-when-stuck`                                                  |
| Drafting                    | `drafting`, `slingshot` (on screen: `docs/strategy-and-feel.md`, "Drafting on screen")                 |
| Pit lane and stops          | `pit-entry` to `no-second-stop`                                                                        |
| Laps, order, the finish     | `lap-counting`, `standings`, `leader-first`, `seeded-grid`, `finish`, `race-size`                      |
| Setup, tires, fuel, wear    | `grid-setup` to `worn-out` (`wear-per-cell`, `bend-wear` and `worn-tires` hold the numbers not to fit) |
| A player out of time        | `autopilot`                                                                                            |

Testing a rule: a position is not enough for a rule the player can see (`AGENTS.md`, "Verification"). Specs that assume
car 1 on pole use seed 0 (`?seed=0` solo, `BOT_SEED=0` backend).
