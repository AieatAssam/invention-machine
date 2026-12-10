# Challenge solvability status: group B

Categories: energy (10), dexterity (10), robotics (10). Campaign of 2026-12-10, run after the engine retune (pop 32),
mount-bridging genome generation and the physics fixes of the same day.

**Method.** Every run uses the GA at its defaults (`DEFAULT_EVOLUTION_CONFIG`, pop 32), 20 generations (592
evaluations), evaluation seed 1, nominal variation, through `runHeadless` + the real runtime deps (the same path as
`scripts/challenge-lab.ts --gens 20 --pop 32 --seed 1`). After each run the champion is also scored across all
variations (`variation: 'all'`), shown as **robust**. The VM was shared with other agents (load 8-15 on 4 cores), so
ms/eval is roughly 2-3x the unloaded figure. Columns:

- **gen0 → final**: best-ever fitness after generation 0 and after generation 20.
- **class**: SOLVED (success met by evolution), CLIMBING (final ≥ 2x gen 0, or > 0.5), FLAT (neither), BROKEN
  (solved or maxed at generation 0, or fitness saturates without the task being done). The empty machine (`--empty`)
  is an invalid genome (fitness −10⁶) for all 30 challenges, so none is solved by doing nothing.
- **ref**: a hand-built reference genome kept in `reference.test.ts` in the category directory, evaluated nominally
  and across every variation, proving the brief is solvable under the real physics stack.
- Before → after is given for every challenge whose spec was changed. "s2" = a confirmation run with seed 2.

Several runs had to be repeated: while other agents were editing `src/physics` and `src/runtime`, every genome was
briefly invalid (`invalid-genome`, `this.buildClusters is not a function`, `BusyClock is not defined`). Those runs are
not reported; only runs from a healthy tree (checked by a canary cart before each run) are.

## Results

RESULTS_TABLE

## Changes made (spec files)

CHANGES

## Open issues for engine / physics / validator owners

ISSUES

## Tests

TESTS
