# Mutation testing: the oracle of the MSW migration

Stryker changes the production code one small step at a time (a `<` becomes `<=`, a condition becomes `true`, a function body is emptied) and runs the tests against each change, a **mutant**. A mutant is detected when some test fails. The score is the share of mutants that tests detect.

It exists for one job: the next migration moves the tests to MSW and does not touch production code, so the mutants are the same before and after. If a mutant that was detected stops being detected, the migration lost a check. The per-file score cannot go down; the state of each mutant is what is compared.

## What is mutated

`stryker.config.mjs` mutates `src/**/*.{ts,tsx}` (107 files, 63 of them produce mutants) and excludes, one by one: `__tests__/**`, `*.{test,spec}.{ts,tsx}`, `mocks.ts`, `setupTests.ts`, `src/mocks/**` (MSW, none yet), `*.d.ts` and `src/features/pokemon-list/domain/smokeTest.ts` (a hand-run script that nothing imports). The runner is Vitest with `coverageAnalysis: "perTest"`: each mutant runs only the tests that cover it.

## What each figure counts

| Figure       | Meaning                                                                       | In the score |
| ------------ | ----------------------------------------------------------------------------- | ------------ |
| `killed`     | A test failed.                                                                | detected     |
| `timeout`    | The tests did not finish in time (an infinite loop, for example).             | detected     |
| `survived`   | The tests ran and all passed.                                                 | not detected |
| `noCoverage` | No test runs that code.                                                       | not detected |
| `errors`     | The mutant does not compile or crashes at start. It says nothing about tests. | left out     |
| score        | (killed + timeout) / (killed + timeout + survived + noCoverage)               |              |

Coverage and score measure different things. Coverage says which lines run during the tests (87.37 % of lines). The score says which changes make a test fail (74.62 %). A line that runs but is not asserted on is covered, and its mutant survives: 193 of the 215 undetected mutants are in covered code.

## How to run it

- **The baseline and any check against it are measured in CI**, in the `Mutation` workflow (`.github/workflows/mutation.yml`, manual: Actions → Mutation → Run workflow). It runs two identical jobs on two runners.
- `pnpm qa:mutation` runs it locally and is useful to look at survivors (`reports/mutation/mutation.html`), but **a local run is not comparable with the baseline**: see "Why CI" below.
- `node qa/mutation-compare.mjs compare <base> <current>` compares two reports, or a report with `qa/mutation-baseline.json`, mutant by mutant. Two things fail (exit 1): a mutant that was `Killed` or `Timeout` and is now `Survived` or `NoCoverage`, and a mutant that appears or disappears. The second one means the production code changed since the baseline was measured (`baseline is stale: production code changed since <commit>, measure it again`): positions shift with the code, so a real regression would otherwise look like one removed and one added mutant, only a warning. Any other change (an improvement, `Killed` ↔ `Timeout`, an error status) is a warning. A mutant is identified by file, position, mutator and replacement, not by Stryker's `id`, which shifts with the code.
- `node qa/mutation-compare.mjs settings <baseline> --concurrency <n>` checks that `stryker.config.mjs` and the concurrency are the ones the baseline recorded.
- `node qa/mutation-compare.mjs baseline <report> <out> --meta <json>` writes a baseline: the summary per file and the state of every mutant. Only the states: the coverage goes in its own file.
- `node qa/mutation-scope.mjs coverage <report> <out> --meta <json>` writes `qa/mutation-coverage.json` from **the same report** as the baseline: per test file, the production files its tests cover, and the files with static mutants. Measure the baseline again and both are written again, or the scope of a push follows a coverage that no longer matches the states (`pnpm qa:test` fails if their `meta.commit` differ).
- `node qa/mutation-scope.mjs decide <coverage> --base <ref> --draft <true|false> --out <scope.json>` decides the scope of a push (below), and `compare … --scope <scope.json>` compares only the files in it.
- `node qa/mutation-scope.mjs last-run <workflow_runs.json> --run-id <n> --out <previous.json>` picks, from the Actions API's list of runs of the branch, the last one that is not run `n`. With `decide … --previous <previous.json> --previous-scope <scope.json> --sha <head commit>` it lets a ready PR skip the safety net (below). The workflow only passes them on `ready_for_review`.

## Baseline (2026-11-12)

Run 43178534006 of the `Mutation` workflow, commit `f676252`. The two jobs gave **identical reports, mutant by mutant**, on different CPUs.

| Total    | Mutants | Killed | Timeout | Survived | No coverage | Errors | Score   |
| -------- | ------- | ------ | ------- | -------- | ----------- | ------ | ------- |
| 63 files | 856     | 632    | 0       | 193      | 22          | 9      | 74.62 % |

Worst files (27 of the 63 are at 100 %):

| File                                                                 | Score   | Mutants | Survived | No coverage |
| -------------------------------------------------------------------- | ------- | ------- | -------- | ----------- |
| `src/App.tsx`                                                        | 0 %     | 4       | 0        | 4           |
| `src/main.tsx`                                                       | 0 %     | 1       | 0        | 1           |
| `src/ui/SelectButton.tsx`                                            | 33.33 % | 3       | 2        | 0           |
| `src/shared/infrastructure/react/hooks/useVirtualGridList.ts`        | 37.5 %  | 48      | 28       | 2           |
| `src/features/pokemon-list/ui/PokemonListGrid.tsx`                   | 40 %    | 10      | 6        | 0           |
| `src/shared/infrastructure/redux/store.ts`                           | 40 %    | 7       | 3        | 0           |
| `src/lib/constants.ts`                                               | 50 %    | 8       | 4        | 0           |
| `src/features/pokemon-list/application/mappers/PokemonListMapper.ts` | 50 %    | 12      | 2        | 4           |

### Runner and cost

| Item                | Value                                                                             |
| ------------------- | --------------------------------------------------------------------------------- |
| Runner              | `ubuntu-latest`, image `ubuntu26 20261101.186.1`, 2 vCPU, 7,931 MB                |
| CPU                 | job 1 AMD EPYC 9V74, job 2 Intel Xeon Platinum 8370C                              |
| Versions            | Node 22.23.4, pnpm 10.6.5, Stryker 10.1.1, Vitest 3.2.4                           |
| Stryker             | `perTest`, `concurrency` 2, `timeoutFactor` 3, `timeoutMS` 15000                  |
| Initial test run    | 48 s (job 1) and 54 s (job 2), 240 tests                                          |
| Duration of Stryker | 41 min 4 s (job 1) and 46 min 40 s (job 2)                                        |
| Actions minutes     | about 90 (jobs of 41 min 21 s and 47 min 1 s, billed rounded up per job: 42 + 48) |

### Why CI

Two runs on the M1 laptop (8 cores, 7 workers) did not agree with each other: 76.15 % and 82.17 %, with 92 of the 856 mutants changing state, and neither agrees with CI. Against the first local run, 13 mutants that were `Killed` or `Timeout` there survive in CI, almost all in `useVirtualGridList.ts`. The likely cause (not verified) is load: a test that goes over Vitest's 5 s limit fails and kills a mutant that no assertion detects, and one test did hit that limit on the loaded laptop. The CI result, in contrast, is stable between two machines, and it is the environment where the check will run.

### Timeouts

Stryker's timeout for a mutant is the net time of its tests times `timeoutFactor`, plus `timeoutMS`. The defaults (1.5 and 5000) turned about 90 mutants into timeouts on a busy laptop; `timeoutFactor: 3` and `timeoutMS: 15000` give 0 timeouts in both CI runs. There are no loop statements (`while`, `for`, `do`) in `useVirtualGridList.ts` nor in `VirtualGridCalculator.ts`, so the timeouts seen locally were load, not infinite loops. A timeout counts as detected, so a wider margin only costs time on a mutant that really loops.

## The check on the migration PRs

`mutation.yml` runs on every PR from a `test/msw-*` branch: the settings check, one Stryker job, and `compare` against `qa/mutation-baseline.json`. The detail, and why the baseline, `stryker.config.mjs` and the workflows cannot change in those PRs, is in `docs/MIGRATION_GUARDS.md`.

It is not in `ci.yml`, in the Stop gate or in any other PR. A full run is about 48 billed minutes per push (30 to 55 minutes of wall-clock time: the agent waits for it, see `docs/MIGRATION_GUARDS.md`); a draft that changes only test files (and maybe `qa/eslint-baseline.json`) gets a scoped run instead, and marking a draft ready does not start a second full run on a commit that a full run already covered.

### The scope of a push

A migration does not change production code, so a mutant can only change state if a test that runs against it changed. Vitest isolates each test file, so a mutant that no changed test file covers keeps the state the baseline measured. `qa/mutation-scope.mjs` turns that into the list of files Stryker mutates:

- **Only test files changed** (`*.test.*`, `*.spec.*`, in the PR's diff against the base branch): the production files whose mutants those tests cover, read from `qa/mutation-coverage.json`, plus the 13 files with **static mutants** (code that runs when a module loads, such as constants and the Redux store: Stryker runs every test against them, so any test may kill them). A renamed or split file counts by its old path, whose coverage the baseline recorded; a new test file adds nothing, since it cannot change what another file kills. A changed test file with no recorded coverage is a full run.
- **`qa/eslint-baseline.json`** is ignored: it holds only lint counts and cannot change which mutants die. With test files, the scope is theirs alone; on its own, the scope is the 13 files with static mutants, as for a push with no test file.
- **Any other change** (helpers, `mocks.ts`, page setups, `src/setupTests.ts`, `src/mocks/**`, `package.json`…): a full run. A helper or a setup reaches every test that imports it, and nothing checks which pages import what. A scope per page folder is safe only once page ownership is enforced (G6 in `docs/TECH_DEBT.md`).
- **Ready for review**: a full run on `ready_for_review` and on every push after it, the safety net until a real migration PR shows that the scoped and the full run give the same verdict. **One exception: the run started by marking the PR ready is skipped when the last Mutation run of the draft was a full run, green, on the same commit.** Same tests, same code, same baseline: a second full run (about 48 billed minutes) would repeat that verdict. The decision is in `decideScope`; the draft's run is found with the Actions API and its `scope.json` artifact says whether it was full. Nothing else changes: a draft whose last run was scoped (only test files), failed, was cancelled or was still running, a push after ready (a new commit), and a draft run whose artifact is gone are all full runs. The stale and settings checks still run on a skipped run, and the job summary says "Mutation scope: skipped" and names the run it relies on.
  - **What to wait for before merging.** If the ready run ran Stryker, wait for it to be green. If it was skipped, the draft's run it names is the verdict: check that it is green, full and on the last commit.

Why not Stryker's `--incremental`: it re-runs a mutant when its file or the tests that cover it change, and does not see a change in a setup, `mocks.ts` or a helper, which is most of what a migration changes.

The coverage is the baseline's, not the current one. `qa/mutation-coverage.json` comes from the reports of run 43178534006, the run that measured the baseline (both jobs record the same coverage, mutant by mutant), so it describes the same tests as the states it scopes; `qa/mutation-baseline.json` keeps only the states. Measuring it again would have cost about 90 minutes for the same numbers. The coverage drifts as migration PRs merge (a test that starts to cover a file it did not), which the full run on ready catches; it is refreshed whenever the baseline is measured again.

The scoped files of a push: 13 to 41 of the 63 (133 to 554 of the 856 mutants), depending on which test file changed. A Home page test covers the most; most hook and use-case tests add one or two files to the 13 static ones.
