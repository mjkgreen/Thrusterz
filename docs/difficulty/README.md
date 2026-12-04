# Difficulty record

One place for how hard every mission is, so it never has to be worked out
again from scratch, and so new missions, new worlds and fixes can be
benchmarked against what came before.

| File | What it is |
| --- | --- |
| `missions.json` | **The record.** Every mission's measures and score. Written by `tools/difficulty.js`; never edit it by hand. |
| `index.html` | The chart: the score per chapter across the game, each measure on its own, and a table view. Generated from the record. |
| `baselines/*.json` | Frozen copies of the record, saved before a rework, to compare against afterwards. |

## Commands

| Command | What it does |
| --- | --- |
| `npm run difficulty` | Measures only the missions whose level, proof or measuring model changed, keeps everything else, prints the chapter table, rewrites `missions.json` and `index.html`. Seconds if little changed; about 10 s per re-measured mission. |
| `npm run difficulty:check` | Fails if any mission's record is out of date. Flies nothing, so it's fast; `npm test` runs it. |
| `npm run difficulty:snapshot -- <name>` | Saves today's record as `baselines/<name>.json`. Name it for what's about to change, e.g. `2026-12-03-before-w3-rework`. |
| `npm run difficulty:compare -- <name>` | Today against a baseline: every chapter's score before and after, and every mission that moved 2 points or more. |
| `node tools/difficulty.js missions` | One row per mission, from the record. |

The workflow for a change: snapshot, make the change, `npm run difficulty`,
compare, commit the record with the change.

## The score

Each mission gets a score from 0 to 100, from six measures each scaled 0 to 1:

| Measure | Weight | Scaled from |
| --- | --- | --- |
| Fuel | 25 | tank ÷ par: 2.0 → 0, 1.0 → 1 |
| Window | 20 | the share of flights an average player loses (below) |
| Steps | 20 | burns, drops and stages in the winning plan: 1 → 0, 8 or more → 1 |
| Goals | 10 | parts of the mission: 1 → 0, 4 or more → 1 |
| Constraints | 15 | keep-out zones, zones closed to everything, rocks, side-thruster budgets, radiation, strong gravity, protected bodies, cargo dose limits: 4 or more → 1 |
| Unstable start | 10 | the start is already moving somewhere you don't want |

**Window.** The mission's winning plan (its proof in `tools/proofs.js` or a
`tools/w*/ch*.js` file) is moved to the most forgiving version nearby (a
sensible player doesn't fly a plan at the edge of its window), then flown 24
times the way an average player flies, with World 4's human errors: ±2 s on
waits and departures, ±4% on the speed each burn gives, ±1.5 s on releases
and staging, ±0.06 rad on aims away from prograde or retrograde. Closing in on
a target and launches are steered by feedback and flown without error.
Training and World 1 have no scripted proofs (World 1's solver plans are
timetables that can't react to an early error), so their window isn't
measured and their score is the other five measures scaled up to 100.

A world should climb chapter by chapter (a chapter opener may dip) and hand
over to the next world without a jump.

## Fuel leeway: how big a tank

Tank size is set as a multiple of par. What the multiples mean, measured
on 2026-12-04:

- **Par already has slack.** Every proof checked comes in at about
  par ÷ 1.1: par is about 10% over a perfect flight, so 1.15 × par is about
  1.27 × a perfect flight.
- **What average players spend.** Every measured mission in Worlds 2–4,
  flown 24 times with the window's errors and a 2 × par tank (same
  acceleration): winning flights used a median of 0.93 × par, 90% under
  1.08 × and 95% under 1.28 ×. The scripted player never spends fuel fixing
  a mistake, which people do, so people need a little more than this.
- **Fuel rarely decides a loss.** Flying World 4 chapter 1 and
  Constellation with tanks from 1.0 to 1.5 × par barely moved how often an
  average player loses: those losses are timing, dose and zones. A
  generous tank is cheap leeway, not a fix for a tight window.

| Tank | For |
| --- | --- |
| 1.4–1.6 × par | default; chapter openers and missions teaching something new |
| 1.25–1.35 × | mid-chapter, where fuel starts to matter |
| 1.15–1.2 × | the floor for restrictive missions: a clean flight plus one correction |
| under 1.15 × | only when fuel is the puzzle (a depot, a staging choice), with loose windows |

Two limits: don't stack a tight tank on a tight window (an average player
losing over about 40%) or a long plan (6 steps or more), and keep the tank
below the size at which a naive plan wins (Sunburn's at 1.3 × par, Patrol
Shift's at 1.4 ×). World 4 also caps it from the other side:
`tools/w4/robust.js` wants an average player to win at most 35%, which
holds Wrong Way Round at 1.10 × and Pocket, Needle Dive and Retro Whirl at
their original tanks. When a naive plan starts winning only because the
tank grew, fix the mission so the naive plan fails for its real reason:
Sentry Pulsar's "skip the low-point trim" landed 1 k from the band, so
its proof now aims home roughly and trims onto the lane, and skipping the
trim fails on dose at any tank (it is at 1.2 ×).

## The record's format

An example entry (values illustrative):

```jsonc
{
  "model": {                       // how the measures were taken
    "version": "window-v2",        // bumped when a measure's method changes
    "key": "…",                    // fingerprint of version, errors, runs, search
    "weights": { "fuel": 25, … },  // scores are recomputed from these on every run
    "errors": { "wait": 2, "burn": 0.04, "release": 1.5, "aim": 0.06 },
    "runs": 24, "search": 14, "probe": 12
  },
  "missions": {                    // in game order
    "detour": {
      "name": "Detour", "world": 3, "chapter": 2, "label": "3·2",
      "fingerprint": {             // what the measures depend on
        "level": "…",              // the level's replay hash (bodies, ship, goals, par, tMax, bounds)
        "proof": "…",              // its proof's parameters and script source
        "model": "…"               // model.key
      },
      "measures": {
        "tankPerPar": 1.54,        // tank Δv ÷ par
        "windowLoss": 0.25,        // share of average-player flights lost (null: not measured)
        "steps": 3, "goals": 1,
        "constraints": ["zones", "rocks"],
        "unstable": false,
        "plan": [ … ]              // the most forgiving proof parameters found
      },
      "score": 31.4
    }
  }
}
```

A mission is measured again when any part of its fingerprint changes. The
proof fingerprint covers the proof's own script source, not helper
functions it calls: after changing a shared helper, delete the affected
missions from `missions.json` (or bump `MODEL_VERSION` in
`tools/difficulty.js` to re-measure everything, about 15 minutes) and run
`npm run difficulty`.
