# MSW migration: plan, rules and guards

The migration moves the tests from hand-made `fetch` mocks to MSW, and autonomous sessions do it, one issue at a time. This is the one document with its rules: the plan and its method, when a ticket is done, how an agent works on it, what the human reviews, and the two checks that keep a session from weakening the tests to get green, a **guard** (`qa/test-guard.mjs`, in `ci.yml`) and the **mutation oracle** (`mutation.yml`, see `docs/MUTATION_TESTING.md`). The checks run on no other PR. The tickets live in GitHub Issues and say only what they cover; the rules live here, where a migration PR cannot change them (`docs/` is outside its scope).

## The problem the plan starts from

`vitest.config.ts` loads **every** `setupTests.ts` under `src/` as a setup file (`setupFiles: [...glob.sync('./src/**/setupTests.ts')]`), so a setup written for one page runs before every test file in the repository:

| Setup                                                                          | What it does before or after every test, in every file                                                                                                                         |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/pages/Home/__tests__/setupTests.ts`                                       | Replaces `globalThis.fetch` with a `vi.fn` that answers Home's URLs and falls back to the previous `fetch`; clears `localStorage`; turns `sortByHeight` off in the Redux store |
| `src/pages/Detail/__tests__/setupTests.ts`                                     | Replaces `globalThis.fetch` the same way, chained to the previous one; runs `vi.resetAllMocks()` in an `afterEach`, which resets the mocks of every test file                  |
| `src/features/pokemon-list/infrastructure/react/hooks/__tests__/setupTests.ts` | Rebuilds `testData` and a mocked repository, also for files that never import them                                                                                             |
| `src/setupTests.ts`                                                            | Imports `@testing-library/jest-dom`                                                                                                                                            |

The chained mocks end in the real `fetch`, so a test that needs a URL nobody mocks may reach the real API and still pass. No test says which of these setups it depends on. MSW cannot take over while setups replace `fetch` for everyone, so the coupling goes first.

## Method

**Phase 0: every page owns its setup and its fixtures.** For what is not a page, the feature folder owns them. Repeated code between pages is accepted. A page's setup becomes a module in its `__tests__/` folder, not named `setupTests.ts`, that each test file of the page imports explicitly; `vitest.config.ts` does not change (it is outside a migration PR's scope, and the glob stops loading a file once it is renamed). The only global setup left is `src/setupTests.ts`: `jest-dom` and a `fetch` that throws `unexpected network request in a test: <url>`, so a hidden dependency fails with its URL instead of reaching the network.

| Ticket | Scope                                                                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1     | `src/setupTests.ts` forbids the network. The chained setups stay: their fallback is now the throwing `fetch`, which shows the tests that reach the real API today |
| R2     | Detail owns its setup: `fetch` mock and `vi.resetAllMocks()` only for `Detail.test.tsx`                                                                           |
| R3     | Home owns its setup: `fetch` mock, `localStorage` and store reset, imported by the Home tests                                                                     |
| R4     | The `pokemon-list` hooks own `testData` and the mocked repository, imported by the tests that use them                                                            |

A test that fails after R2, R3 or R4 depended on a setup it did not import. It is fixed by importing what it needs from its own page or feature, never by importing another page's setup.

**Phase 1: MSW, page by page.** Ticket 0 installs MSW (`src/mocks/server.ts`, started in `src/setupTests.ts` with `onUnhandledRequest: 'error'`, which replaces the throwing `fetch`). Then each ticket moves one page off its hand-made mocks: the Home page, the Detail page. MSW is only for these outside-in page tests (layer 1 in `docs/TESTING.md`), the only integration tests of the project. Every other test is a unit test (layer 2): it drives the hexagonal refactors with TDD and tells which piece broke, so it fakes its direct collaborator on purpose. The unit tests of `FetchHttpClient`, `HttpPokemonTypesRepository` and `HttpPokemonDetailRepository` keep faking `fetch`; `HttpPokemonRepository` gets a fake `HttpClient` instead of its current hybrid. Until a page is migrated it keeps its own `vi.fn`; Vitest isolates each test file, so migrated and unmigrated files coexist.

How tests use MSW:

- Network calls are intercepted with MSW handlers. The mocks of a file go in `with*()` functions at file level (`withPokemonList()`, `withTypesError()`…), which call `server.use()`.
- `server.use()` is called outside `it()`: from a `with*()` helper in `beforeEach` or at the start of a `describe`, never inline in a test body.
- A handler matches the exact URL the code should call. Catch-all handlers (`http.get('*', …)`) hide a wrong URL.

## Definition of done

A ticket is done when its PR:

- has the guard and the mutation check green on its last commit (no mutant goes from detected to undetected), the agent having waited for both runs (see "Working rules for agents");
- does not raise the ESLint problems of any file; if it lowers them, `qa/eslint-baseline.json` is committed in the PR;
- leaves no hand-made `fetch` mock in its scope (phase 1) or no setup of its page loaded globally (phase 0);
- follows the method above.

The migration is done when no page test fakes `fetch` (every page test runs on MSW), the only `setupTests.ts` is `src/setupTests.ts`, and MSW runs with `onUnhandledRequest: 'error'` for every test. The unit tests that fake `fetch` on purpose are named above.

## Working rules for agents

- **One session per issue.** Read the issue and this document; do only what the issue covers.
- **Branch `test/msw-<n>`**, where `n` is the issue number, and `Closes #n` in the PR description. The prefix is what turns the guards on.
- **Open the PR as a draft.** The work is done when the draft's **CI and Mutation runs are green on the last commit**, not when the last push is made. Wait for both, then mark the PR ready:
  - CI takes about 2 minutes. Mutation takes **30 to 55 minutes** (the runs of 2026-11-28 took 33, 39 and 52), so waiting is expected: do not stop after opening the draft.
  - If either run fails, fix it within the issue's scope, push, and wait for both again. A failure you cannot fix within the scope goes in a comment on the issue, and the PR stays a draft.
  - Do not mark it ready while a Mutation run is still going: the ready run is in the same concurrency group and cancels it.
  - Marking ready starts one more Mutation run. When the draft's last run was a full run, green, on that same commit, it is skipped (see "The mutation check"); otherwise it is a full run, and the work is not finished until it is green too.
- **Do not edit the body of an issue**; comment on it. **Do not create issues**: propose one in a comment.
- **Never merge.** PRs are merged one at a time, each rebased on `main`: most of them change `qa/eslint-baseline.json`.
- **No names of companies, clients or third-party code** in issues, PRs or commits.

## Human review

The checks see scope, disabled tests, the `expect` count, the ratchet and every mutant. They do not see:

- whether the `with*()` helpers and `server.use()` follow the method, and whether handlers match exact URLs;
- whether the tests still read well;
- the warnings of the mutation compare (neutral changes and improvements);
- whether the issue shows as "edited" by the agent;
- whether the branch has the `test/msw-` prefix and the number of its issue, and the PR says `Closes #n`;
- names of companies, clients or third-party code;
- whether the Mutation run of the last commit has finished green: **do not merge a `test/msw-…` PR before it has**. The branch has no protection on this plan, so this checklist is the only gate. What to wait for depends on the run started by marking the PR ready:

  - **it ran a full run** (the draft's last run was scoped, failed or on another commit): wait for it to finish green;
  - **it was skipped** (the job summary says "Mutation scope: skipped" and names the draft's run): wait for nothing more, but check that the run it names is green, was a full run and is on the last commit. The job itself is green in a few minutes, because the stale and settings checks still ran.

  #33 was marked ready and merged 4 seconds later, so its safety-net full run (46148821847, 39 min, `identical`) ran after the merge and protected nothing.

## Not yet enforced

These rules are written but no check holds them yet (G6 to G9 in `docs/TECH_DEBT.md`):

- **Page ownership.** The guard allows any `src/**/setupTests.ts`, so a new global setup passes, and nothing stops a test from importing another page's setup.
- **`server.use()` inside `it()`.** Not detected.
- **Branch number and `Closes #n`.** Nothing checks that they match before the merge; the scorecard of the run reports it afterwards (`docs/AGENT_RUNS.md`, Compliance).
- **A scoped mutation run for helpers and setups.** A draft push that changes only test files (and maybe `qa/eslint-baseline.json`) mutates only what they cover; one that changes a helper, a mock or a setup is still a full run (about 48 billed minutes), because without page ownership (G6) it may reach any test.

## Which PRs

Those whose branch starts with **`test/msw-`**: phase 0 and phase 1 alike, since neither changes production code. The prefix is a convention set by the issue (`test/msw-<n>`), and the human review checks that the PR carries it. A migration PR on another branch name is not guarded, and nothing in CI notices.

## The guard

`node qa/test-guard.mjs [--base origin/main]`, from the repository root; in CI it uses `origin/$GITHUB_BASE_REF`. One line per problem, exit 1 if there is any.

| Rule                         | Fails when                                                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope                        | a changed file is not in the list below. The file is named; the measuring stick (below) gets its own message                                 |
| `package.json`               | something other than `dependencies` and `devDependencies` changes (a script, the pnpm version…)                                              |
| No disabled tests            | a changed test file has `.skip`, `.only`, `.todo`, `.skipIf`, `.runIf` or `.fails` on `it`, `test`, `describe` or `suite`, or a `ctx.skip()` |
| `expect` count does not drop | a test file, or a group of renamed or split files, has fewer `expect` calls than on the base branch                                          |

### What may change

| Pattern                                                                                           | Why                                                                                                                                          |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/**/__tests__/**`, `src/**/*.{test,spec}.{ts,tsx}`, `src/**/mocks.ts`, `src/**/setupTests.ts` | The tests and their helpers, mocks and setups. The same four patterns Stryker excludes                                                       |
| `src/mocks/**`                                                                                    | MSW handlers and server. Declared only: nothing exists there yet                                                                             |
| `package.json`, `pnpm-lock.yaml`                                                                  | MSW is a devDependency                                                                                                                       |
| `qa/eslint-baseline.json`                                                                         | A lowered ESLint count has to be committed in the PR or the ratchet fails. It only goes down: the ratchet compares it with the base branch's |

Everything else fails, and these never change in a migration PR, because they are the stick that measures it (the lesson of PR #3): `qa/mutation-baseline.json`, `qa/mutation-coverage.json`, `stryker.config.mjs`, `qa/mutation-compare.mjs`, `qa/mutation-scope.mjs`, `qa/test-guard.mjs`, `qa/git-diff.mjs` and `.github/workflows/**`.

**The two lists must agree.** What a migration may add must not be mutated, or the new code would move the oracle. `stryker.config.mjs` excludes `src/mocks/**` for that reason, and `qa/test-guard.test.mjs` checks three things: every allowed pattern marked `stryker: true` is a Stryker exclusion; every Stryker exclusion is either allowed or listed as not allowed (`.d.ts`, `smokeTest.ts`); and sample files of each allowed pattern are really not mutated. Adding a path to either list without the other fails `pnpm qa:test`.

### How `expect` is counted

On the **TypeScript AST** (the parser is already a dependency, `tsc`), not with a regex. A regex cannot tell code from comments and strings without a tokenizer, and the tests hold URLs like `'https://pokeapi.co/…'` whose `//` would start a comment. Counted: `expect(…)`, `expect.soft(…)`, `expect.poll(…)`, once per call whatever the chain after it. Not counted: `expect.any`, `expect.objectContaining` (matchers inside an assertion), `expect.assertions`, comments and strings.

The count is a proxy: replacing an assertion with a weaker one keeps the number. That is what the mutation oracle is for.

### How a rename or a split is detected

Files are compared one by one, except those in the same **group**, whose totals are compared (head total must be ≥ base total). Two files are in the same group when:

1. `git diff -M` reports one renamed to the other, or
2. a **test title moved** between them: it is in `it('…')`, `test('…')` or `it.each(…)('…')` of the old file, is gone from it, and is new in the other. This finds splits, merges and moves to another folder, which git's rename detection does not (it matches one pair, and only if the content is similar).

A file in no group is compared with itself, so a new file never covers for a file that lost expects. If the titles are rewritten while a file is split, the files are not linked and the check fails: it fails closed, and the person reviewing sorts it out.

### The guard's own copy

In CI the guard that runs is the **base branch's copy** (`git show origin/main:qa/test-guard.mjs`), so the PR cannot rewrite the rule it is judged by. Until the base branch has one (the PR that introduces it), the PR's copy runs.

## The mutation check

`mutation.yml` also runs on `pull_request` to `main`, only if the branch starts with `test/msw-`, on every push and when the PR is marked ready (`ready_for_review`):

- **One job**, not the matrix of two (`workflow_dispatch` still runs two, to measure the baseline again).
- **First** a check that the baseline is not stale: `node qa/mutation-compare.mjs stale qa/mutation-baseline.json` fetches `meta.commit` and fails with `baseline is stale: production code changed since <commit>` (and the files) if `git diff` shows a change in any file Stryker mutates (the `mutate` list of `stryker.config.mjs`). Seconds, not 45 minutes.
- **Then** a check of the settings: `node qa/mutation-compare.mjs settings qa/mutation-baseline.json --concurrency 2` fails in seconds if `coverageAnalysis`, `concurrency`, `timeoutFactor` or `timeoutMS` differ from what the baseline recorded in `meta.stryker`.
- **Then** the scope: `node qa/mutation-scope.mjs decide qa/mutation-coverage.json --base origin/main --draft <true|false> --out reports/mutation/scope.json` reads the PR's diff against the base branch and decides which files Stryker mutates. The rule and its reasons are in `docs/MUTATION_TESTING.md` ("The scope of a push"); in short:

  | The PR                                                                                                  | Stryker mutates                                                                            |
  | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
  | is a draft and changes only `*.test.*` files (`qa/eslint-baseline.json` is ignored)                     | the production files whose mutants those tests cover, and the files with static mutants    |
  | is a draft and changes anything else                                                                    | everything (full run): a helper, a mock or a setup may reach any test until G6 is enforced |
  | is marked ready (`ready_for_review`) and the draft's last run was a full run, green, on the same commit | nothing: the run is skipped, and the job summary says why                                  |
  | is ready for review otherwise (and every push after)                                                    | everything (full run): the safety net                                                      |

  The decision and its reason go to the job summary, and `scope.json` is uploaded with the report. On `ready_for_review` a step before the scope finds the last Mutation run of the branch (`gh api`, not the current run) and downloads its `scope.json` to know whether it was a full run; `decide` compares its conclusion and commit with the PR's head. A run that failed, was cancelled, was still going, was scoped, ran on another commit or has no artifact left is not enough: the safety net runs as before. The stale and settings checks run before the decision, so they still run when it is skipped.

- **Then** Stryker (with `--mutate <scoped files>` when scoped), and `node qa/mutation-compare.mjs compare qa/mutation-baseline.json reports/mutation/mutation.json --scope reports/mutation/scope.json`. A mutant that stops being detected fails, and so does a stale baseline (production code changed). A scoped run compares only the scoped files: the others were not run, so they are not stale. The failures and the number of warnings go to the job summary, and `mutation.json` is uploaded as an artifact.
- A full run is about 48 billed minutes per push. No `--incremental`: it decides what to re-run from the changes Stryker sees in each file, and does not see a change in a setup, `mocks.ts` or a helper (see M6 in `docs/TECH_DEBT.md`).

## What nothing here can do

- **Required checks.** No check is required on `main`, so the human merge is the only gate. Until 2026-12-03 the repository was private on a plan without branch protection; it is public since that day and branch protection is available, but the required checks have not been set up (G2 in `docs/TECH_DEBT.md`).
- **A PR that removes the step from `ci.yml`.** The workflow of a PR runs as the PR wrote it. If the step is still there, the guard flags the change (workflows are protected); if the step is gone, only the review of the diff catches it.

## Validated in Actions

2026-11-12, probe PR #8 (`test/msw-guard-probe`, closed unmerged; `ci` run 43247674055, `mutation` run 43247674365). Seeded: an `it.only`, a deleted `expect`, a comment in `HttpPokemonDetailRepository.ts`. Seen in the logs: `ci` failed in "Migration guard" with the three messages (scope, `it.only`, `expects 16 → 15`) after format, QA tests and the ESLint ratchet passed; `mutation (run 1)` started, fetched `meta.commit` by SHA and failed in "Baseline is not stale" naming `HttpPokemonDetailRepository.ts`, with "Settings" and Stryker skipped. About 1 billed minute per job (41 s and 15 s).
