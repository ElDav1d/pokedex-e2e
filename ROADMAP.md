# Roadmap

**Status (2026-12-03): suspended for an indefinite time.** Nothing here is in progress. The maintainer stopped work to put the time elsewhere; no technical problem blocks the project. This file says what is done, what is suspended and what was never measured, each line with the issue, PR or file where it can be checked. The tickets cited by number are in the project's private working repository (see `README.md`); the rules of each step live in `docs/`.

## Done

1. **Agent environment.**
   - Lint hardened with a per-file ESLint ratchet and Prettier (#3); the ratchet follows renames (#11).
   - Agent hooks that run the CI checks while the agent works (#4, `docs/AGENT_HOOKS.md`).
   - A git workflow for agents (#5), an issue before every piece of work (#31) and `AGENTS.md` as a short index with guides read on demand (#26).
   - Mutation testing with a baseline measured in CI (#6, `docs/MUTATION_TESTING.md`), the guards of the test migration, validated in Actions (#7 to #9), and a mutation check scoped to what a push affects (#24).
   - A scorecard per agent run, with rule compliance (#34, #36, `docs/AGENT_RUNS.md`), and a written definition of when a migration PR is done (#42).
2. **Tests on MSW, phase 0 only.** The coupling between test setups is gone: the network is forbidden in tests and every page owns its setup and fixtures (#12 to #15). The only global setup left is `src/setupTests.ts`. Plan, rules and guards in `docs/MIGRATION_GUARDS.md`.

## Suspended

Open and not started, in the order they would be taken:

1. **Tests on MSW, phase 1.** MSW is not installed and no test runs on it: the page tests still use hand-made `fetch` mocks. Tickets: install MSW (#16), the Home and Detail page tests (#21, #22), the `HttpPokemonRepository` unit tests on a fake `HttpClient` (#19) and the closing check (#23). Three tickets of the original queue (#17, #18, #20) were closed as not planned, not done: MSW is only for the page tests (#29).
2. **The first production refactor under the agent environment** (#30), and before it a mutation check for every PR that changes production code (#44).
3. **Agent environment, open ends:** hooks that also cover subagents and sessions started elsewhere (#37), and the active time and the kind of work in the scorecard (#39).
4. **Two pending features:** a comparison of two Pokemon and an analysis by moves.
5. **Monorepo with a backend**, with an agent workflow of the same quality as the frontend's.
6. **Authentication and authorization.**
7. **Backend features**, such as saved favourites or a history of comparisons.

## Not measured

What the project does not know, so nobody reads more into it than there is:

- **Whether the agent environment helps.** The comparison of the same task with and without the environment was planned and never run. The figures in `docs/AGENT_HOOKS.md` are per hook, on one machine and one seeded failure; they say how much text a hook returns, not how an agent performs (H8 in `docs/TECH_DEBT.md`).
- **Agents on production code.** No PR has changed production code since the hooks were merged (`git diff --name-only e19bc4f..main -- src` lists only test files, their setups and their fixtures). The environment has been used on test refactors, QA scripts, CI and documentation, not on a feature or a production refactor.
- **The agent runs as a series.** `docs/AGENT_RUNS.md` has the scorecards of two PRs, both run by subagents without the hooks. The other PRs agents worked on are not in the table (#39), so there is no trend to read.
- **Two parts of the mutation check in a real PR:** the skip of the second full run when a draft is marked ready, and a scoped run against a full run of the same PR (G9 and G10 in `docs/TECH_DEBT.md`).
