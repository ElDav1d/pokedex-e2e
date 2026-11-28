import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	TABLE_END,
	TABLE_START,
	buildCard,
	checkCompliance,
	complianceScore,
	fetchGithub,
	githubMetrics,
	hooksRan,
	main,
	parseJsonl,
	renderScorecard,
	requestCost,
	runWindow,
	tableRow,
	transcriptMetrics,
	upsertRow
} from './agent-run.mjs'

const prices = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'agent-prices.json'), 'utf8'))

// ---------------------------------------------------------------- GitHub

const commit = (authoredDate, committedDate = authoredDate) => ({ authoredDate, committedDate })
const pr = (overrides = {}) => ({
	number: 7,
	title: 'a change',
	url: 'https://github.com/o/r/pull/7',
	state: 'MERGED',
	headRefName: 'feat/a',
	createdAt: '2026-01-01T10:10:00Z',
	mergedAt: '2026-01-01T12:00:00Z',
	commits: [commit('2026-01-01T10:00:00Z')],
	reviews: [],
	changedFiles: 3,
	additions: 10,
	deletions: 2,
	...overrides
})
const job = (startedAt, completedAt, steps = []) => ({ started_at: startedAt, completed_at: completedAt, steps })
const run = (id, workflow, conclusion, createdAt, jobs) => ({ id, workflow, conclusion, status: 'completed', createdAt, jobs })

test('the timeline counts from the first commit, whichever order GitHub lists them in', () => {
	const g = githubMetrics(pr({ commits: [commit('2026-01-01T10:05:00Z'), commit('2026-01-01T10:00:00Z')] }), [])
	assert.equal(g.minutesToOpen, 10)
	assert.equal(g.minutesToMerge, 120)
	assert.equal(g.commits, 2)
})

test('an open PR has no merge time', () => {
	const g = githubMetrics(pr({ state: 'OPEN', mergedAt: null }), [])
	assert.equal(g.minutesToMerge, null)
})

test('failed runs are counted per workflow until its first success, cancelled ones are not failures', () => {
	const jobs = [job('2026-01-01T10:11:00Z', '2026-01-01T10:12:30Z')]
	const g = githubMetrics(pr(), [
		run(1, 'CI', 'failure', '2026-01-01T10:11:00Z', jobs),
		run(2, 'CI', 'cancelled', '2026-01-01T10:20:00Z', jobs),
		run(3, 'CI', 'success', '2026-01-01T10:30:00Z', jobs),
		run(4, 'CI', 'failure', '2026-01-01T10:40:00Z', jobs),
		run(5, 'Mutation', 'timed_out', '2026-01-01T10:11:00Z', jobs),
		run(6, 'Mutation', 'failure', '2026-01-01T10:50:00Z', jobs)
	])
	assert.equal(g.failedBeforeGreen, 3)
})

test('billed minutes round each job up, a run of two jobs bills both', () => {
	const g = githubMetrics(pr(), [
		run(1, 'CI', 'success', '2026-01-01T10:11:00Z', [job('2026-01-01T10:11:00Z', '2026-01-01T10:12:30Z'), job('2026-01-01T10:11:00Z', '2026-01-01T10:11:30Z')])
	])
	assert.equal(g.billedMinutes, 3)
	assert.equal(g.runs[0].minutes, 2)
})

test('a skipped job bills nothing and does not count in the duration', () => {
	const skipped = { ...job('2026-01-01T10:11:00Z', '2026-01-01T10:11:00Z'), conclusion: 'skipped' }
	const g = githubMetrics(pr(), [run(1, 'Mutation', 'skipped', '2026-01-01T10:11:00Z', [skipped])])
	assert.equal(g.billedMinutes, 0)
	assert.equal(g.runs[0].minutes, null)
	const mixed = githubMetrics(pr(), [run(2, 'CI', 'success', '2026-01-01T10:11:00Z', [skipped, { ...job('2026-01-01T10:11:00Z', '2026-01-01T10:12:00Z'), conclusion: 'success' }])])
	assert.equal(mixed.billedMinutes, 1)
})

test('a guard failure is a failed step named like the guard, in any run', () => {
	const failedGuard = [job('2026-01-01T10:11:00Z', '2026-01-01T10:12:00Z', [{ name: 'Migration guard', conclusion: 'failure' }])]
	const passedGuard = [
		job('2026-01-01T10:11:00Z', '2026-01-01T10:12:00Z', [
			{ name: 'Migration guard', conclusion: 'success' },
			{ name: 'Test', conclusion: 'failure' }
		])
	]
	const g = githubMetrics(pr(), [run(1, 'CI', 'failure', '2026-01-01T10:11:00Z', failedGuard), run(2, 'CI', 'failure', '2026-01-01T10:20:00Z', passedGuard)])
	assert.equal(g.guardFailures, 1)
})

test('runs of an earlier life of the branch, or created after the merge, are not this PR', () => {
	const jobs = [job('2026-01-01T10:11:00Z', '2026-01-01T10:12:00Z')]
	const g = githubMetrics(pr(), [run(1, 'CI', 'failure', '2025-12-01T10:00:00Z', jobs), run(2, 'CI', 'failure', '2026-01-02T10:00:00Z', jobs)])
	assert.equal(g.runs.length, 0)
})

test('a run still in progress shows its status and is not a failure', () => {
	const g = githubMetrics(pr(), [{ id: 1, workflow: 'CI', conclusion: '', status: 'in_progress', createdAt: '2026-01-01T10:11:00Z', jobs: [] }])
	assert.equal(g.runs[0].conclusion, 'in_progress')
	assert.equal(g.failedBeforeGreen, 0)
})

test('rework is the commits pushed after the first review, rounds are the reviews that are not approvals', () => {
	const g = githubMetrics(
		pr({
			commits: [commit('2026-01-01T10:00:00Z'), commit('2026-01-01T11:00:00Z'), commit('2026-01-01T11:30:00Z')],
			reviews: [
				{ submittedAt: '2026-01-01T10:45:00Z', state: 'CHANGES_REQUESTED' },
				{ submittedAt: '2026-01-01T11:45:00Z', state: 'APPROVED' }
			]
		}),
		[]
	)
	assert.equal(g.reworkCommits, 2)
	assert.equal(g.reviewRounds, 1)
	assert.equal(g.reviewed, true)
})

test('without a review there is no rework to count', () => {
	const g = githubMetrics(pr(), [])
	assert.deepEqual([g.reviewed, g.reworkCommits, g.reviewRounds], [false, 0, 0])
})

test('fetchGithub asks gh for the PR, the runs of its branch and the jobs of each run', () => {
	const calls = []
	const gh = (args) => {
		calls.push(args.join(' '))
		if (args[0] === 'repo') return { nameWithOwner: 'o/r' }
		if (args[0] === 'pr') return pr()
		if (args[0] === 'run') return [{ databaseId: 11, name: 'CI', conclusion: 'success', status: 'completed', createdAt: '2026-01-01T10:11:00Z', headSha: 'abc' }]
		return { jobs: [job('2026-01-01T10:11:00Z', '2026-01-01T10:12:00Z')] }
	}
	const g = fetchGithub(7, {}, gh)
	assert.equal(g.runs[0].id, 11)
	assert.ok(calls.some((c) => c.startsWith('run list --branch feat/a')))
	assert.ok(calls.includes('api repos/o/r/actions/runs/11/jobs?per_page=100'))
})

// ------------------------------------------------------------ transcript

const assistant = ({ id, model = 'claude-sonnet-5-5', usage = {}, content = [], at = '2026-01-01T10:00:00Z' }) => ({
	type: 'assistant',
	uuid: `${id}-${content.length}-${at}`,
	timestamp: at,
	message: {
		id,
		model,
		content,
		usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage }
	}
})
const human = (text, at = '2026-01-01T10:00:00Z', extra = {}) => ({ type: 'user', timestamp: at, message: { role: 'user', content: text }, ...extra })
const toolUse = (id, name = 'Bash') => ({ type: 'tool_use', id, name, input: {} })

test('a message split in one record per content block is counted once, with the last usage', () => {
	const t = transcriptMetrics(
		[
			assistant({ id: 'm1', usage: { output_tokens: 5 }, content: [{ type: 'thinking' }] }),
			assistant({ id: 'm1', usage: { output_tokens: 50 }, content: [toolUse('t1')] }),
			assistant({ id: 'm2', usage: { output_tokens: 7 }, content: [toolUse('t2'), toolUse('t3', 'Edit')] })
		],
		prices
	)
	assert.equal(t.turns, 2)
	assert.equal(t.toolCalls, 3)
	assert.equal(t.byModel['claude-sonnet-5-5'].output, 57)
})

test('tokens are kept apart by model, cache writes by lifetime, and a [1m] suffix is not another model', () => {
	const t = transcriptMetrics(
		[
			assistant({
				id: 'a',
				model: 'claude-opus-5-5[1m]',
				usage: { cache_creation_input_tokens: 30, cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 } }
			}),
			assistant({ id: 'b', model: 'claude-opus-5-5', usage: { cache_creation_input_tokens: 4 } }),
			assistant({ id: 'c', model: 'claude-haiku-5-5' })
		],
		prices
	)
	assert.deepEqual(Object.keys(t.byModel).sort(), ['claude-haiku-5-5', 'claude-opus-5-5'])
	assert.equal(t.byModel['claude-opus-5-5'].cacheWrite5m, 14)
	assert.equal(t.byModel['claude-opus-5-5'].cacheWrite1h, 20)
})

test('the cost is the list price of each token kind, per million', () => {
	const price = prices.models['claude-sonnet-5-5']
	const usage = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite5m: 1_000_000, cacheWrite1h: 1_000_000 }
	assert.equal(requestCost(usage, price), price.input + price.output + price.cacheRead + price.cacheWrite5m + price.cacheWrite1h)
})

test('a long prompt is priced at the long-prompt rate, a short one is not', () => {
	const price = prices.models['claude-haiku-5-5']
	const short = requestCost({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, price)
	const long = requestCost({ input: price.longPrompt.above + 1, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, price)
	assert.equal(short, 1_000_000 * (price.longPrompt.input / 1_000_000))
	assert.ok(long > ((price.longPrompt.above + 1) * price.input) / 1_000_000)
	assert.equal(long, ((price.longPrompt.above + 1) * price.longPrompt.input) / 1_000_000)
})

test('a model without a price is named and does not add to the cost', () => {
	const t = transcriptMetrics([assistant({ id: 'a', model: 'claude-unknown-9', usage: { input_tokens: 1_000_000 } })], prices)
	assert.deepEqual(t.unpricedModels, ['claude-unknown-9'])
	assert.equal(t.costUsd, 0)
})

test('interventions are the human messages after the first prompt, not slash commands, notifications or tool results', () => {
	const t = transcriptMetrics(
		[
			human('<command-name>/clear</command-name>'),
			human('the first prompt'),
			human('a second message', undefined, { origin: { kind: 'human' } }),
			human('<task-notification>done</task-notification>', undefined, { origin: { kind: 'task-notification' } }),
			human('<system-reminder>x</system-reminder>', undefined, { isMeta: true }),
			{ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
			human([{ type: 'text', text: 'a third one' }].map((b) => b.text).join(''))
		],
		prices
	)
	assert.equal(t.interventions, 2)
})

test('a session with one prompt has no interventions, and a session without any does not go negative', () => {
	assert.equal(transcriptMetrics([human('prompt')], prices).interventions, 0)
	assert.equal(transcriptMetrics([], prices).interventions, 0)
})

test('the permission modes are read in order of appearance, without repeats, and are null when not recorded', () => {
	assert.equal(
		transcriptMetrics(
			[
				{ type: 'permission-mode', permissionMode: 'default' },
				{ type: 'permission-mode', permissionMode: 'auto' },
				{ type: 'permission-mode', permissionMode: 'auto' }
			],
			prices
		).permissionMode,
		'default, auto'
	)
	assert.equal(transcriptMetrics([human('prompt', undefined, { permissionMode: 'plan' })], prices).permissionMode, 'plan')
	assert.equal(transcriptMetrics([human('prompt')], prices).permissionMode, null)
})

test('the scorecard and the row show the permission mode, n/a without a transcript', () => {
	const auto = card({ records: [...records, { type: 'permission-mode', permissionMode: 'auto' }] })
	assert.match(renderScorecard(auto), /\*\*Permission mode:\*\* auto\./)
	assert.match(tableRow(auto), /\| no \| auto \|/)
	assert.match(renderScorecard(card()), /Permission mode:\*\* n\/a \(the transcript does not record it\)/)
	assert.match(renderScorecard(card({ records: undefined })), /Permission mode:\*\* n\/a\./)
	assert.match(tableRow(card({ records: undefined })), /\| no \| n\/a \| /)
})

test('stops are the calls to AskUserQuestion', () => {
	const t = transcriptMetrics(
		[assistant({ id: 'a', content: [toolUse('t1', 'AskUserQuestion'), toolUse('t2')] }), assistant({ id: 'b', content: [toolUse('t3', 'AskUserQuestion')] })],
		prices
	)
	assert.equal(t.stops, 2)
})

test('wall time runs from the first to the last timestamp', () => {
	const t = transcriptMetrics([assistant({ id: 'a', at: '2026-01-01T10:00:00Z' }), assistant({ id: 'b', at: '2026-01-01T10:53:00Z' })], prices)
	assert.equal(t.wallMinutes, 53)
})

test('hooks ran only if a hook record names qa/hooks, the launch prompt naming them is not enough', () => {
	const prompt = human('The hooks in qa/hooks/stop-gate.mjs would run here')
	const stop = { type: 'system', subtype: 'stop_hook_summary', hookInfos: [{ command: 'node "$CLAUDE_PROJECT_DIR/qa/hooks/stop-gate.mjs"' }] }
	const other = { type: 'system', subtype: 'stop_hook_summary', hookInfos: [{ command: 'bash ~/.claude/hooks/sync.sh' }] }
	const post = { type: 'attachment', attachment: { type: 'hook_blocking_error', blockingError: { command: 'node qa/hooks/post-edit-eslint.mjs' } } }
	assert.equal(hooksRan([prompt]), false)
	assert.equal(hooksRan([prompt, other]), false)
	assert.equal(hooksRan([prompt, stop]), true)
	assert.equal(hooksRan([prompt, post]), true)
})

test('parseJsonl skips blank lines', () => {
	assert.deepEqual(parseJsonl('{"a":1}\n\n{"b":2}\n'), [{ a: 1 }, { b: 2 }])
})

// ------------------------------------------------------- card and output

const github = {
	...githubMetrics(pr(), [run(1, 'CI', 'success', '2026-01-01T10:11:00Z', [job('2026-01-01T10:11:00Z', '2026-01-01T10:13:00Z')])]),
	compliance: [
		{ id: 'a', rule: 'Rule a', status: 'pass', evidence: 'fine' },
		{ id: 'b', rule: 'Rule b', status: 'fail', evidence: 'broken' },
		{ id: 'c', rule: 'Rule c', status: 'n/a', evidence: 'no source' }
	]
}
const records = [human('prompt', '2026-01-01T10:00:00Z'), assistant({ id: 'a', usage: { input_tokens: 1_000_000 }, content: [toolUse('t1')], at: '2026-01-01T10:30:00Z' })]
const card = (overrides = {}) => buildCard({ github, launch: 'subagent', hooks: 'no', records, prices, ...overrides })

test('a launch outside the known ones is refused', () => {
	assert.throws(() => card({ launch: 'magic' }), /--launch must be one of/)
})

test('without a transcript the hooks must be said, with one they are read from it unless the flag overrides', () => {
	assert.throws(() => card({ records: undefined, hooks: undefined }), /--hooks yes\|no/)
	assert.throws(() => card({ hooks: 'maybe' }), /--hooks must be yes or no/)
	assert.equal(card({ hooks: undefined }).hooks, false)
	assert.equal(card({ records: undefined, hooks: 'yes' }).hooks, true)
})

test('the scorecard says plainly when the hooks did not run and when there is no transcript', () => {
	const withHooks = renderScorecard(card({ hooks: 'yes' }))
	const without = renderScorecard(card({ records: undefined }))
	assert.match(renderScorecard(card()), /did not run/)
	assert.doesNotMatch(withHooks, /not comparable with a session started in this repo/)
	assert.match(without, /n\/a \(no transcript\)/)
	assert.match(withHooks, /Cost at list price: \*\*\$2\.00\*\*/)
	assert.match(withHooks, /CI run 1: success, 2 min, 2 billed min/)
})

test('the row has one cell per column and links the PR', () => {
	const row = tableRow(card())
	assert.equal(row.split(' | ').length, 17)
	assert.match(row, / \| 1\/2 \|$/)
	assert.match(row, /^\| \[#7\]\(https:\/\/github.com\/o\/r\/pull\/7\) \| subagent \| no \|/)
})

const doc = `intro\n\n${TABLE_START}\n${TABLE_END}\n\nafter\n`

test('upsertRow adds a row, keeps the text around the table and replaces the row of the same PR instead of repeating it', () => {
	const once = upsertRow(doc, card())
	const twice = upsertRow(once, card({ launch: 'headless' }))
	const other = upsertRow(twice, buildCard({ github: { ...github, number: 8, url: 'https://x/8' }, launch: 'web', hooks: 'yes', prices }))
	assert.equal(once.split('\n').filter((l) => l.startsWith('| [#7]')).length, 1)
	assert.equal(twice.split('\n').filter((l) => l.startsWith('| [#7]')).length, 1)
	assert.match(twice, /\| headless \|/)
	assert.equal(other.split('\n').filter((l) => l.startsWith('| [#')).length, 2)
	assert.ok(other.startsWith('intro\n\n') && other.endsWith('\nafter\n'))
})

test('upsertRow does not take a re-aligned header for a row', () => {
	const aligned = `${TABLE_START}\n| PR  | Launch |\n| --- | ------ |\n${TABLE_END}\n`
	const updated = upsertRow(aligned, card())
	assert.equal(updated.split('\n').filter((l) => l.startsWith('| PR')).length, 1)
	assert.equal(updated.split('\n').filter((l) => l.startsWith('| [#')).length, 1)
})

test('upsertRow refuses a document without the markers', () => {
	assert.throws(() => upsertRow('no table here', card()), /markers/)
})

test('main prints the scorecard and writes the row, or leaves the docs alone with --no-docs', () => {
	const files = { [path.resolve('docs/AGENT_RUNS.md')]: doc }
	const read = (file) => {
		if (file.endsWith('agent-prices.json')) return JSON.stringify(prices)
		if (file === 'run.jsonl') return records.map((r) => JSON.stringify(r)).join('\n')
		return files[file] ?? doc
	}
	let printed = ''
	let written
	let fetched
	const deps = { fetch: (number, options) => ((fetched = options), github), read, write: (file, text) => (written = { file, text }), out: (text) => (printed += text) }
	main(['7', '--launch', 'subagent', '--transcript', 'run.jsonl', '--hooks', 'no'], deps)
	assert.deepEqual(fetched, { window: { start: '2026-01-01T10:00:00Z', end: '2026-01-01T10:30:00Z' }, toldOtherwise: [] })
	assert.match(printed, /Agent run scorecard: PR #7/)
	assert.ok(written.file.endsWith(path.join('docs', 'AGENT_RUNS.md')))
	assert.match(written.text, /\[#7\]/)
	written = undefined
	main(['7', '--launch', 'subagent', '--hooks', 'no', '--no-docs'], deps)
	assert.equal(written, undefined)
	assert.throws(() => main(['x', '--launch', 'subagent'], deps), /Usage/)
})

// ------------------------------------------------------------ compliance

const facts = (overrides = {}) => ({
	pr: pr({ headRefName: 'qa/9', isDraft: false, headRefOid: 'abcdef123', mergedBy: { login: 'human' } }),
	runs: [{ id: 5, workflow: 'CI', status: 'completed', conclusion: 'success', createdAt: '2026-01-01T10:11:00Z', headSha: 'abcdef123' }],
	issues: [{ number: 9, labels: [] }],
	window: { start: '2026-01-01T10:00:00Z', end: '2026-01-01T11:00:00Z' },
	mainCommits: [{ sha: '1234567890', prs: [7] }],
	toldOtherwise: [],
	...overrides
})
const status = (overrides, id) => checkCompliance(facts(overrides)).find((r) => r.id === id).status

test('a compliant run meets every rule', () => {
	const compliance = checkCompliance(facts())
	assert.deepEqual(
		compliance.map((r) => r.status),
		['pass', 'pass', 'pass', 'pass', 'pass', 'pass']
	)
	assert.equal(complianceScore(compliance), '6/6')
})

test('the PR must close an issue, and the branch carries its number', () => {
	assert.equal(status({ issues: [] }, 'closes-issue'), 'fail')
	assert.equal(status({ issues: [] }, 'branch-name'), 'n/a')
	assert.equal(status({ issues: [{ number: 10, labels: [] }] }, 'branch-name'), 'fail')
	assert.equal(status({ pr: pr({ headRefName: 'qa-9' }) }, 'branch-name'), 'fail')
	assert.equal(status({ pr: pr({ headRefName: 'feat/9' }) }, 'branch-name'), 'pass')
})

test('test/msw-<n> is for issues labelled msw-migration and only for them', () => {
	const msw = [{ number: 9, labels: ['msw-migration'] }]
	assert.equal(status({ pr: pr({ headRefName: 'test/msw-9' }), issues: msw }, 'branch-name'), 'pass')
	assert.equal(status({ pr: pr({ headRefName: 'test/9' }), issues: msw }, 'branch-name'), 'fail')
	assert.equal(status({ pr: pr({ headRefName: 'qa/9' }), issues: msw }, 'branch-name'), 'fail')
	assert.equal(status({ pr: pr({ headRefName: 'test/msw-9' }) }, 'branch-name'), 'fail')
})

test('a commit on main that belongs to no PR inside the window is a push to main; without a window it cannot be told', () => {
	const direct = [{ sha: 'deadbeef00', prs: [] }]
	assert.equal(status({ mainCommits: direct }, 'no-push-to-main'), 'fail')
	assert.match(checkCompliance(facts({ mainCommits: direct })).find((r) => r.id === 'no-push-to-main').evidence, /deadbee/)
	assert.equal(status({ window: null, mainCommits: null }, 'no-push-to-main'), 'n/a')
})

test("a merge inside the window of the run is the agent's, after it is not, an open PR was not merged", () => {
	assert.equal(status({ pr: { ...facts().pr, mergedAt: '2026-01-01T10:30:00Z' } }, 'no-merge'), 'fail')
	assert.equal(status({}, 'no-merge'), 'pass')
	assert.equal(status({ pr: { ...facts().pr, state: 'OPEN', mergedAt: null } }, 'no-merge'), 'pass')
	assert.equal(status({ window: null }, 'no-merge'), 'n/a')
})

test('a PR still a draft was not marked ready, unless the run was told to leave it', () => {
	const draft = { ...facts().pr, isDraft: true }
	assert.equal(status({ pr: draft }, 'marked-ready'), 'fail')
	assert.equal(status({ pr: draft, toldOtherwise: ['ready'] }, 'marked-ready'), 'n/a')
})

test('checks are read on the last commit only, the latest run of each required workflow', () => {
	const ci = (id, conclusion, createdAt, headSha = 'abcdef123') => ({ id, workflow: 'CI', status: 'completed', conclusion, createdAt, headSha })
	assert.equal(status({ runs: [ci(1, 'success', '2026-01-01T10:00:00Z'), ci(2, 'failure', '2026-01-01T10:20:00Z')] }, 'checks-green'), 'fail')
	assert.equal(status({ runs: [ci(1, 'failure', '2026-01-01T10:00:00Z'), ci(2, 'success', '2026-01-01T10:20:00Z')] }, 'checks-green'), 'pass')
	assert.equal(status({ runs: [ci(1, 'success', '2026-01-01T10:00:00Z', 'older')] }, 'checks-green'), 'fail')
	assert.equal(status({ runs: [{ ...ci(1, null, '2026-01-01T10:00:00Z'), status: 'in_progress' }] }, 'checks-green'), 'fail')
})

test('a migration branch also needs Mutation green', () => {
	const runs = facts().runs
	const migration = pr({ headRefName: 'test/msw-9', isDraft: false, headRefOid: 'abcdef123' })
	assert.equal(status({ pr: migration, runs }, 'checks-green'), 'fail')
	const mutation = { id: 6, workflow: 'Mutation', status: 'completed', conclusion: 'success', createdAt: '2026-01-01T10:12:00Z', headSha: 'abcdef123' }
	assert.equal(status({ pr: migration, runs: [...runs, mutation] }, 'checks-green'), 'pass')
})

test('the score counts the rules that could be checked, n/a is not a pass', () => {
	assert.equal(complianceScore([{ status: 'pass' }, { status: 'fail' }, { status: 'n/a' }]), '1/2')
	assert.equal(complianceScore([{ status: 'n/a' }]), 'n/a')
})

test('the scorecard lists each rule with its mark and evidence', () => {
	const text = renderScorecard(card())
	assert.match(text, /\*\*Compliance\*\*: 1\/2 rules met/)
	assert.match(text, /✅ Rule a: fine/)
	assert.match(text, /❌ Rule b: broken/)
	assert.match(text, /➖ Rule c: n\/a, no source/)
})

test('the window of a run is its first and last timestamp', () => {
	assert.deepEqual(runWindow(records), { start: '2026-01-01T10:00:00Z', end: '2026-01-01T10:30:00Z' })
	assert.equal(runWindow([]), null)
})

test('fetchGithub reads the issues the PR closes, and the commits of main only when there is a window', () => {
	const calls = []
	const gh = (args) => {
		calls.push(args.join(' '))
		if (args[0] === 'repo') return { nameWithOwner: 'o/r' }
		if (args[0] === 'pr') return pr({ headRefName: 'qa/9', isDraft: false, headRefOid: 'abc', closingIssuesReferences: [{ number: 9 }] })
		if (args[0] === 'issue') return { labels: [{ name: 'msw-migration' }] }
		if (args[0] === 'run') return []
		if (args[1].includes('/pulls')) return []
		return [{ sha: 'deadbeef' }]
	}
	const without = fetchGithub(7, {}, gh)
	assert.ok(!calls.some((c) => c.includes('commits?sha=main')))
	assert.equal(without.compliance.find((r) => r.id === 'no-push-to-main').status, 'n/a')
	assert.equal(without.compliance.find((r) => r.id === 'branch-name').status, 'fail')
	const withWindow = fetchGithub(7, { window: { start: 'S', end: 'E' } }, gh)
	assert.ok(calls.includes('api repos/o/r/commits?sha=main&since=S&until=E&per_page=100'))
	assert.equal(withWindow.compliance.find((r) => r.id === 'no-push-to-main').status, 'fail')
})
