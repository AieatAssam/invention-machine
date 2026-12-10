# Solvability campaign — group C (automation, precision, experimental)

Method: `npx tsx scripts/challenge-lab.ts <file> --gens 20 --pop 32 --seed S --empty` (GA, default engine config,
nominal variation), 592 evaluations per run (pop 32 × 20 generations incl. gen 0 and elitism). "gen0" is the best
fitness of the random generation, "final" the best-ever after 20 generations. Classes:
**SOLVED** — the champion met the success condition; **CLIMBING** — clear gradient (final ≥ 2× gen 0 or > 0.5);
**FLAT** — no gradient; **BROKEN** — invalid/flagged or trivially maxed at gen 0. `--empty` is not informative in
this code base: a genome with zero parts is rejected as invalid (−10⁶) for every challenge, so "the empty machine
solves it" can never happen; gen-0 success fractions were checked instead (none of the 30 challenges is solved by a
random genome).

Hand-built reference solutions live in `src/challenges/library/precision/reference.test.ts` (each test asserts
`valid`, `success` and a fitness floor on the nominal challenge).

Note on the runs: around 10:51 the shared physics module was mid-refactor (weld clusters) and every evaluation came
back `invalid-genome` for ~2 minutes; the runs made in that window were discarded and repeated after a health check
(a hand-built genome evaluating as valid) passed.

## Results

| id | class | gen0 best | final best @ evals | seeds | success? | reference solution? | notes / changes made |
|---|---|---|---|---|---|---|---|
ROWS

## Counts

COUNTS

## What changed (spec edits, all inside the three category directories)

CHANGES

## Needs an engine / physics / validator change (not made here)

ENGINE
