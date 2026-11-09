# Agent hooks: the same sensor in three layers

An autonomous agent cannot rely on CI alone: it arrives late, it is expensive, and it depends on the agent choosing to look at it. The same checks therefore run in three places:

| Layer                 | Where                           | When                                        | Authority |
| --------------------- | ------------------------------- | ------------------------------------------- | --------- |
| 1. `post-edit-eslint` | `qa/hooks/post-edit-eslint.mjs` | right after each `Edit`/`Write`/`MultiEdit` | feedback  |
| 2. `stop-gate`        | `qa/hooks/stop-gate.mjs`        | before the agent is allowed to finish       | blocks    |
| 3. CI                 | `.github/workflows/ci.yml`      | on every PR                                 | final     |

Both hooks are wired in `.claude/settings.json`. They live in `qa/` (not in `.claude/`) so that Prettier, ESLint and the ratchet apply to them, and their tests (`qa/hooks/*.test.mjs`) run in `pnpm qa:test`, which CI already runs.

## Layer 1: `post-edit-eslint`

- Runs ESLint on the edited `.ts`, `.tsx` or `.mjs` file only (not `.claude/` or `node_modules/`).
- Silent when the edit added no problems. Otherwise exit 2 and one line per problem on stderr, which Claude Code shows to the agent (`src/a.ts:12:7 rule message`).
- **Only problems the edit added are reported.** The baseline is the file as committed in `HEAD`; a problem is the same problem if rule, message and the text of its line match, so moving code does not make old problems look new. A file that is not in `HEAD` has an empty baseline, like the ratchet's "a new file must have none". The debt the ratchet already tracks never reaches the agent.
- A tooling failure (ESLint cannot run) exits 1 and says so: it is never reported as a code problem.

## Layer 2: `stop-gate`

- Runs `format:check`, `qa:eslint`, `typecheck` and `test` in parallel. Silent when they all pass; otherwise exit 2 with only the failing checks, clipped (20 lines and about 4 KB in total), after removing pnpm's banner, `ELIFECYCLE` and vitest's console output from passing tests.
- **Skips the run** when the working tree is clean or byte-identical (tracked diff plus untracked files) to the last tree that passed, so a conversational turn does not cost a test run. The fingerprint is taken after the checks, because `qa:eslint` may lower `qa/eslint-baseline.json`.
- **Bounded.** After 3 blocks for the same prompt the agent is allowed to stop and the human is warned twice: a `systemMessage` in the terminal and a desktop notification (macOS). The last blocked attempt tells the agent to hand the problem over. The next turn starts with a fresh budget.
- A check that cannot even start (dependencies missing) escalates at once as a tooling problem instead of burning the attempts.
- The message tells the agent not to edit the ESLint baseline, the config or the tests to get around a failure. The ratchet closes the same loopholes mechanically.

Not covered on purpose: `pnpm build` (CI only), and a red `HEAD` with a clean working tree.

## Measurements

Machine: macOS, Node 23.11, pnpm 10.6.5, Claude Code 2.1.319, repository at 55 baseline ESLint problems, 2026-11-09. Times are wall clock. "Bytes" is the text that reaches the agent from the hook (Claude Code adds its own prefix naming the hook and its command; in a probe it was one line of the length of the command string, so it is not counted).

### Layer 1

| Case                                              | Before (agent runs it by hand)         | After (hook)                     |
| ------------------------------------------------- | -------------------------------------- | -------------------------------- |
| Clean file                                        | not run                                | 0.63 s, 0 B                      |
| File with 13 legacy problems, unchanged           | `eslint <file>`: 0.56 s, 1,379 B       | 0.83 s, 0 B                      |
| One new `any` in a clean file                     | `pnpm lint`: 2.25 s, 7,285 B           | 0.81 s, 132 B                    |
| One new `any` in the file with 13 legacy problems | `eslint <file>`: 1,379 B (14 problems) | 0.87 s, 271 B (only the new one) |
| File out of scope (`README.md`)                   | not run                                | 0.03 s, 0 B                      |

Median of 5 runs for the hook; 3 for `pnpm lint`. The 271 B includes a long test path.

### Layer 2

| Case                                                             | Before                                                        | After                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------- |
| Everything passes, first stop                                    | sequential by hand: 20.3 s, 8,439 B (median of 3)             | parallel: 15.3 s median (15.1 to 16.3, 4 runs), 0 B |
| Same tree, second stop                                           | 20.3 s again                                                  | 0.16 s, 0 B                                         |
| Clean working tree                                               | 20.3 s again                                                  | 0.07 s, 0 B                                         |
| Four seeded failures (format, ratchet, type error, failing test) | raw output of the four commands: 9,728 B (about 2,430 tokens) | 961 B (about 240 tokens), 90 % less                 |

Honest caveats:

- Parallel only wins when everything passes (about 25 % faster). With failures the four commands compete for CPU and the gate took 15 to 25 s against about 20.5 s sequential (one run per attempt; noisy).
- Before filtering, the failing case returned 2,240 B: most of it was pnpm banners and `stderr |` blocks of passing tests.
- The failure sample is one seeded case, not real sessions. The with and without agent environment comparison is still to be done over real sessions (see `docs/TECH_DEBT.md`).

### End to end, with a real Claude Code (haiku, 2026-11-09)

- Stop gate: an edit that adds an `any` was blocked three times, the third with the "last attempt" notice, and the agent handed the problem to the human without touching the baseline.
- Escalation: with an unfixable failing test and an agent told to use no tools, the gate blocked 3 times and the 4th stop emitted the `systemMessage` (rendered by Claude Code as `Stop says: ⚠ The agent could not fix test after 3 attempts and was allowed to stop. A human needs to look: …`). The state file ended reset, as designed.
- PostToolUse: a probe hook that exits 2 with a codeword was quoted back verbatim by the agent, so the stderr of layer 1 reaches the agent. The hook itself was run by hand on the same payload and returned the expected message.

## Contract with Claude Code

Verified on 2026-11-09 with a probe hook that dumped stdin: PostToolUse sends `tool_name` and `tool_input.file_path` (absolute) for `Edit` and `Write`; Stop sends `session_id`, `prompt_id`, `cwd` and `stop_hook_active`. `CLAUDE_PROJECT_DIR` names the original project even in a worktree session, so the hooks use the git top-level of the payload's `cwd` and fall back to it.

## Re-measuring

Not scripted in the repo on purpose (one-off). To repeat: time `node qa/hooks/post-edit-eslint.mjs` with a payload on stdin, and `node qa/hooks/stop-gate.mjs` with `STOP_GATE_STATE_DIR` pointing to an empty temporary directory so that the fingerprint cache is cold. Seed failures in a copy of the repository, never in the working copy.
