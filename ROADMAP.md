# Roadmap

The big steps of the project. The tickets of the step in progress live in GitHub Issues; the rules of each step live in `docs/`.

1. **Agent environment.** Done: lint hardened with a per-file ESLint ratchet and Prettier (#3), agent hooks that run the CI checks while the agent works (#4, `docs/AGENT_HOOKS.md`), a git workflow for agents (#5), mutation testing with a baseline measured in CI (#6, `docs/MUTATION_TESTING.md`) and the guards of the test migration, validated in Actions (#7 to #9).
2. **Tests on MSW.** In progress. Phase 0 removes the coupling between test setups, so every page owns its setup and fixtures; phase 1 moves the tests from hand-made `fetch` mocks to MSW, page by page. Plan, rules and guards in `docs/MIGRATION_GUARDS.md`.
3. **The two pending features** of the backlog in `README.md`: comparing the stats of two Pokémon in a bar chart, and comparing two moves by the primary types of the Pokémon that can learn them.
4. **Monorepo with a backend**, with an agent workflow of the same quality as the frontend's.
5. **Authentication and authorization.**
6. **Backend features**, such as saved favourites or a history of comparisons.
