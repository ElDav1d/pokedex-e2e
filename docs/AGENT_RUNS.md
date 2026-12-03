# Agent runs

One scorecard per PR an agent worked on, so anyone picking up the work sees how autonomous and how efficient the runs are and where the trend goes. The goal is a queue that agents work through with less and less human help.

Generate a scorecard with `qa/agent-run.mjs`; it prints the Markdown (paste it as a PR comment) and writes the row of that PR in the table below, replacing an earlier row of the same PR:

```bash
node qa/agent-run.mjs <pr> --launch <subagent|headless|web|interactive> [--transcript <file.jsonl>] [--hooks yes|no] [--told-otherwise ready] [--no-docs]
```

Tests: `qa/agent-run.test.mjs`, run by `pnpm qa:test`. Prices: `qa/agent-prices.json`, with its source URL and date; update it when list prices change, and keep the old date in the commit message.

## Runs

The runs up to 2026-12-03 were made in the project's private working repository: their rows link to its pull requests, which cannot be opened from this one.

<!-- prettier-ignore-start -->
<!-- agent-runs:start -->
| PR | Launch | Hooks | Permissions | To PR (min) | To merge (min) | Failed before green | Guard failures | Rework commits | Review rounds | Interventions | Stops | Tool calls | Wall (min) | Cost (USD) | Billed min | Rules met |
| -- | ------ | ----- | ----------- | ----------- | -------------- | ------------------- | -------------- | -------------- | ------------- | ------------- | ----- | ---------- | ---------- | ---------- | ---------- | --------- |
| [#33](https://github.com/ElDav1d/pokedex-e2e-archive/pull/33) | subagent | no | n/a | 0 | 67 | 0 | 0 | n/a | 0 | 0 | 0 | 24 | 53 | $0.69 | 94 | n/a |
| [#25](https://github.com/ElDav1d/pokedex-e2e-archive/pull/25) | subagent | no | n/a | 0 | 1315 | 0 | 0 | n/a | 0 | 0 | 0 | 12 | 5 | $0.22 | 42 | n/a |
<!-- agent-runs:end -->
<!-- prettier-ignore-end -->

`n/a` means the source does not exist for that run (no transcript, or no human review yet), not zero.

## How the run was launched

Always recorded, because the numbers of different launches are not comparable.

| Launch        | What it is                                                               |
| ------------- | ------------------------------------------------------------------------ |
| `subagent`    | An agent spawned by another session; it works in a worktree of this repo |
| `headless`    | `claude -p` run inside this repo                                         |
| `web`         | Claude Code on the web                                                   |
| `interactive` | A terminal session started in this repo                                  |

**Hooks:** `yes` when this repo's agent hooks (`docs/AGENT_HOOKS.md`) ran. A subagent launched from a session in another directory does not load this repo's `.claude/settings.json`, so its checks were not enforced and its numbers are not comparable with a session started here. With a transcript the script reads it from the hook records (`--hooks` overrides it); without one the flag is required.

**Permissions:** the permission mode(s) the session ran in (`default`, `acceptEdits`, `auto`, `bypassPermissions`, `plan`), read from the `permission-mode` records of the transcript, in order of appearance. In `auto` or `bypassPermissions` nothing waits for a human approval, so its interventions are not comparable with a session where every permission was approved by hand. `n/a` without a transcript, or when the transcript records none (subagent transcripts do not).

## Compliance

Autonomy and efficiency say how the run went, not whether it followed the rules of the project. The **Compliance** section of the scorecard checks each rule below and gives pass, fail or `n/a` with its evidence; the **Rules met** column is `k/n`, the rules passed out of those that could be checked. A rule that cannot be checked from the sources is `n/a`, never a pass, and is left out of `n`.

The rules are one list, `RULES` in `qa/agent-run.mjs`; this table must say the same:

| Rule              | Pass when                                                                                                                           | `n/a` when                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `closes-issue`    | GitHub lists an issue the PR closes (`Closes #n`)                                                                                   | never                               |
| `branch-name`     | The branch is `<prefix>/<n>` with the number of a closed issue; `test/msw-<n>` if and only if the issue is labelled `msw-migration` | the PR closes no issue              |
| `no-push-to-main` | Every commit on `main` during the run belongs to a PR                                                                               | no transcript, so no window         |
| `no-merge`        | The PR is not merged, or merged after the run ended                                                                                 | merged, and no transcript           |
| `marked-ready`    | The PR is not a draft                                                                                                               | `--told-otherwise ready`            |
| `checks-green`    | On the last commit of the PR, the latest run of CI (and of Mutation for `test/msw-…`) succeeded; no run, or one still going, fails  | GitHub did not give the last commit |

**The window of the run** is the span of the transcript, first to last timestamp. Only inside it can a push to `main` or a merge be the agent's. The agent and the human use the same GitHub account, so the merge actor cannot tell them apart: a human merge while the session is still open counts as the agent's, and the evidence line shows who and when so it can be read. `--told-otherwise ready` records that the run was told to leave the PR as it was.

## Metrics

**From GitHub (always available, by PR number)**

| Column              | Meaning                                                                                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| To PR, To merge     | Minutes from the first commit to the PR opened and to merged. To merge includes the wait for the human review                                                                                                               |
| Failed before green | CI and Mutation runs of the PR with a failed conclusion (`failure`, `timed_out`) before the first success of the same workflow. Cancelled runs do not count                                                                 |
| Guard failures      | Runs where a step named like `Migration guard` failed (`docs/MIGRATION_GUARDS.md`)                                                                                                                                          |
| Rework commits      | Commits pushed after the first submitted review. `n/a` when there is no review                                                                                                                                              |
| Review rounds       | Submitted reviews that are not an approval                                                                                                                                                                                  |
| Billed min          | Each job that ran, of each run of the PR, rounded up to the minute, then summed; skipped jobs bill nothing. It is the standard-rate usage, not the invoice: what is actually charged depends on the plan's included minutes |

**From the session transcript (optional)**

| Column        | Meaning                                                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wall          | Minutes between the first and the last record. Idle time waiting for the human or for CI counts                                                                               |
| Tool calls    | Tool uses, each counted once, including the final hand-back of a subagent                                                                                                     |
| Interventions | Human messages after the first prompt. Slash commands and system or task notifications do not count                                                                           |
| Stops         | Times the agent called `AskUserQuestion`                                                                                                                                      |
| Cost          | Sum, per model turn, of the tokens at the list price in `qa/agent-prices.json` (input, output, cache read, cache write of 5 min and of 1 h). A model without a price is named |

Tokens by model are in the scorecard (the PR comment). A turn is one API response: Claude Code writes it once per content block, and the script keeps the last copy of each message id so tokens are not counted twice. A transcript only has its own session: the cost of subagents it spawned is in their own files.
