# Guards of the MSW migration PRs

The migration moves the tests from hand-made `fetch` mocks to MSW, and an autonomous session does it. Two checks keep that session from weakening the tests to get green: a **guard** (`qa/test-guard.mjs`, in `ci.yml`) and the **mutation oracle** (`mutation.yml`, see `docs/MUTATION_TESTING.md`). Neither runs on any other PR.

## Which PRs

Those whose branch starts with **`test/msw-`**. The prefix is a convention: the migration task queue sets it, and the human review checks that the PR carries it. A migration PR on another branch name is not guarded, and nothing in CI notices.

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

Everything else fails, and these never change in a migration PR, because they are the stick that measures it (the lesson of PR #3): `qa/mutation-baseline.json`, `stryker.config.mjs`, `qa/mutation-compare.mjs`, `qa/test-guard.mjs` and `.github/workflows/**`.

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

`mutation.yml` also runs on `pull_request` to `main`, only if the branch starts with `test/msw-`:

- **One job**, not the matrix of two (`workflow_dispatch` still runs two, to measure the baseline again). About 48 billed minutes per push.
- Full run: no `--incremental`, no narrowed `--mutate` (see M6 in `docs/TECH_DEBT.md`).
- **First** a check that the baseline is not stale: `node qa/mutation-compare.mjs stale qa/mutation-baseline.json` fetches `meta.commit` and fails with `baseline is stale: production code changed since <commit>` (and the files) if `git diff` shows a change in any file Stryker mutates (the `mutate` list of `stryker.config.mjs`). Seconds, not 45 minutes.
- **Then** a check of the settings: `node qa/mutation-compare.mjs settings qa/mutation-baseline.json --concurrency 2` fails in seconds if `coverageAnalysis`, `concurrency`, `timeoutFactor` or `timeoutMS` differ from what the baseline recorded in `meta.stryker`.
- **Then** Stryker, and `node qa/mutation-compare.mjs compare qa/mutation-baseline.json reports/mutation/mutation.json`. A mutant that stops being detected fails, and so does a stale baseline (production code changed). The failures and the number of warnings go to the job summary, and `mutation.json` is uploaded as an artifact.

## What nothing here can do

- **Required checks.** The repository is private and on a plan without branch protection (the API answers "Upgrade to GitHub Pro or make this repository public"), so the human merge is the only gate. A required check would add nothing there until the plan changes.
- **A PR that removes the step from `ci.yml`.** The workflow of a PR runs as the PR wrote it. If the step is still there, the guard flags the change (workflows are protected); if the step is gone, only the review of the diff catches it.

## Validated in Actions

2026-11-12, probe PR #8 (`test/msw-guard-probe`, closed unmerged; `ci` run 43247674055, `mutation` run 43247674365). Seeded: an `it.only`, a deleted `expect`, a comment in `HttpPokemonDetailRepository.ts`. Seen in the logs: `ci` failed in "Migration guard" with the three messages (scope, `it.only`, `expects 16 → 15`) after format, QA tests and the ESLint ratchet passed; `mutation (run 1)` started, fetched `meta.commit` by SHA and failed in "Baseline is not stale" naming `HttpPokemonDetailRepository.ts`, with "Settings" and Stryker skipped. About 1 billed minute per job (41 s and 15 s).
