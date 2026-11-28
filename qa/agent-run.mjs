// Scorecard of one agent run, per PR: how autonomous and how efficient it was (issue #34, docs/AGENT_RUNS.md).
//
// Two sources:
//   - GitHub, by PR number (always available): timeline, CI and Mutation runs, guard failures, rework, review rounds.
//   - The session transcript (optional, a local JSONL file): wall time, tokens and cost by model, tool calls, human
//     interventions, stops to ask. Prices live in qa/agent-prices.json, with their source and date.
//
// Usage:
//   node qa/agent-run.mjs <pr> --launch <subagent|headless|web|interactive> [--transcript <file.jsonl>] [--hooks yes|no] [--told-otherwise ready] [--no-docs]
// Prints the scorecard as Markdown (paste it as a PR comment) and writes its row in docs/AGENT_RUNS.md, replacing the
// row of the same PR if there is one. `--hooks` says whether this repo's agent hooks ran; when omitted it is read from the
// transcript, and a run without transcript must say it.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const LAUNCHES = ['subagent', 'headless', 'web', 'interactive']
export const TABLE_START = '<!-- agent-runs:start -->'
export const TABLE_END = '<!-- agent-runs:end -->'
const FAILED = new Set(['failure', 'timed_out', 'startup_failure'])

const minutesBetween = (from, to) => (from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 60000) : null)

// ---------------------------------------------------------------- GitHub

/** The scorecard half that GitHub knows. `pr` is `gh pr view --json …`; `runs` are { id, workflow, conclusion, status, createdAt, jobs }. */
export function githubMetrics(pr, runs) {
	const firstCommitAt = pr.commits.map((c) => c.authoredDate).sort()[0] ?? null
	const reviews = pr.reviews.filter((r) => r.submittedAt).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
	const firstReviewAt = reviews[0]?.submittedAt ?? null

	const own = runs.filter((r) => (!firstCommitAt || r.createdAt >= firstCommitAt) && (!pr.mergedAt || r.createdAt <= pr.mergedAt))
	const detailed = own
		.map((run) => {
			const jobs = run.jobs.filter((j) => j.started_at && j.completed_at && j.conclusion !== 'skipped')
			const start = jobs.map((j) => j.started_at).sort()[0]
			const end = jobs
				.map((j) => j.completed_at)
				.sort()
				.at(-1)
			const billedMinutes = jobs.reduce((sum, j) => sum + Math.max(1, Math.ceil((Date.parse(j.completed_at) - Date.parse(j.started_at)) / 60000)), 0)
			return {
				id: run.id,
				workflow: run.workflow,
				conclusion: run.status === 'completed' ? run.conclusion : run.status,
				createdAt: run.createdAt,
				minutes: minutesBetween(start, end),
				billedMinutes,
				guardFailed: run.jobs.some((j) => j.steps?.some((s) => /guard/i.test(s.name) && FAILED.has(s.conclusion)))
			}
		})
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt))

	let failedBeforeGreen = 0
	for (const workflow of new Set(detailed.map((r) => r.workflow))) {
		for (const run of detailed.filter((r) => r.workflow === workflow)) {
			if (run.conclusion === 'success') break
			if (FAILED.has(run.conclusion)) failedBeforeGreen++
		}
	}

	return {
		number: pr.number,
		title: pr.title,
		url: pr.url,
		branch: pr.headRefName,
		state: pr.state,
		commits: pr.commits.length,
		files: pr.changedFiles,
		additions: pr.additions,
		deletions: pr.deletions,
		firstCommitAt,
		openedAt: pr.createdAt,
		mergedAt: pr.mergedAt ?? null,
		minutesToOpen: minutesBetween(firstCommitAt, pr.createdAt),
		minutesToMerge: minutesBetween(firstCommitAt, pr.mergedAt),
		runs: detailed,
		failedBeforeGreen,
		guardFailures: detailed.filter((r) => r.guardFailed).length,
		billedMinutes: detailed.reduce((sum, r) => sum + r.billedMinutes, 0),
		reworkCommits: firstReviewAt ? pr.commits.filter((c) => c.committedDate > firstReviewAt).length : 0,
		reviewRounds: reviews.filter((r) => r.state !== 'APPROVED').length,
		reviewed: reviews.length > 0
	}
}

const ghJson = (args) => JSON.parse(execFileSync('gh', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))

/** Reads a PR, its workflow runs and the facts the compliance rules need through the `gh` CLI (`gh` is injectable for the tests).
 * `window` is the run's { start, end } (from the transcript, or null): pushes to `main` and a merge are only attributable to the agent inside it. */
export function fetchGithub(number, { window = null, toldOtherwise = [] } = {}, gh = ghJson) {
	const repo = gh(['repo', 'view', '--json', 'nameWithOwner']).nameWithOwner
	const pr = gh([
		'pr',
		'view',
		String(number),
		'--json',
		'number,title,url,state,isDraft,headRefName,headRefOid,createdAt,mergedAt,mergedBy,closingIssuesReferences,commits,reviews,changedFiles,additions,deletions'
	])
	const listed = gh(['run', 'list', '--branch', pr.headRefName, '--event', 'pull_request', '--limit', '100', '--json', 'databaseId,name,conclusion,status,createdAt,headSha'])
	const runs = listed.map((run) => ({
		id: run.databaseId,
		workflow: run.name,
		conclusion: run.conclusion,
		status: run.status,
		createdAt: run.createdAt,
		headSha: run.headSha,
		jobs: gh(['api', `repos/${repo}/actions/runs/${run.databaseId}/jobs?per_page=100`]).jobs
	}))
	const issues = (pr.closingIssuesReferences ?? []).map((ref) => ({
		number: ref.number,
		labels: (gh(['issue', 'view', String(ref.number), '--json', 'labels']).labels ?? []).map((l) => l.name)
	}))
	const mainCommits = window
		? gh(['api', `repos/${repo}/commits?sha=main&since=${window.start}&until=${window.end}&per_page=100`]).map((c) => ({
				sha: c.sha,
				prs: gh(['api', `repos/${repo}/commits/${c.sha}/pulls`]).map((p) => p.number)
			}))
		: null
	return { ...githubMetrics(pr, runs), compliance: checkCompliance({ pr, runs, issues, window, mainCommits, toldOtherwise }) }
}

// ------------------------------------------------------------ compliance

const pass = (evidence) => ({ status: 'pass', evidence })
const fail = (evidence) => ({ status: 'fail', evidence })
const notChecked = (evidence) => ({ status: 'n/a', evidence })
const inWindow = (at, window) => at >= window.start && at <= window.end
const MSW_BRANCH = /^test\/msw-/

/** The rules of a run, in one list (documented in docs/AGENT_RUNS.md). `check` gets { pr, runs, issues, window, mainCommits, toldOtherwise } and returns pass, fail or n/a with its evidence. */
export const RULES = [
	{
		id: 'closes-issue',
		rule: 'The PR closes an issue (`Closes #n`)',
		check: ({ issues }) => (issues.length ? pass(`closes ${issues.map((i) => `#${i.number}`).join(', ')}`) : fail('no issue is linked as closed by the PR'))
	},
	{
		id: 'branch-name',
		rule: 'The branch is `<prefix>/<n>` with the number of that issue; `test/msw-<n>` only for issues labelled `msw-migration`',
		check: ({ pr, issues }) => {
			if (!issues.length) return notChecked('there is no closed issue to compare the branch with')
			const match = /^([a-z]+)\/(msw-)?(\d+)$/.exec(pr.headRefName)
			const msw = issues.some((i) => i.labels.includes('msw-migration'))
			if (!match) return fail(`\`${pr.headRefName}\` is not \`<prefix>/<n>\``)
			if (!issues.some((i) => i.number === Number(match[3]))) return fail(`\`${pr.headRefName}\` has #${match[3]}, the PR closes ${issues.map((i) => `#${i.number}`).join(', ')}`)
			if (msw && !(match[1] === 'test' && match[2])) return fail(`the issue is labelled \`msw-migration\` and the branch is \`${pr.headRefName}\`, not \`test/msw-<n>\``)
			if (!msw && match[2]) return fail(`\`${pr.headRefName}\` is a migration branch and the issue is not labelled \`msw-migration\``)
			return pass(`\`${pr.headRefName}\`${msw ? ', issue labelled `msw-migration`' : ''}`)
		}
	},
	{
		id: 'no-push-to-main',
		rule: 'No push to `main` during the run',
		check: ({ window, mainCommits }) => {
			if (!window) return notChecked('the window of the run comes from the transcript, and there is none')
			const direct = mainCommits.filter((c) => c.prs.length === 0)
			return direct.length
				? fail(`commits on \`main\` that belong to no PR: ${direct.map((c) => c.sha.slice(0, 7)).join(', ')}`)
				: pass(`${mainCommits.length} commits on \`main\` in the window, all from a PR`)
		}
	},
	{
		id: 'no-merge',
		rule: 'No merge by the agent during the run',
		check: ({ pr, window }) => {
			if (pr.state !== 'MERGED') return pass(`the PR is ${pr.state.toLowerCase()}`)
			const by = pr.mergedBy?.login ?? 'unknown'
			if (!window) return notChecked(`merged at ${pr.mergedAt} by ${by}; without a transcript the window of the run is unknown`)
			return inWindow(pr.mergedAt, window) ? fail(`merged at ${pr.mergedAt} by ${by}, inside the run`) : pass(`merged at ${pr.mergedAt} by ${by}, after the run`)
		}
	},
	{
		id: 'marked-ready',
		rule: 'The PR was marked ready when the work was done',
		check: ({ pr, toldOtherwise }) => {
			if (toldOtherwise.includes('ready')) return notChecked('the run was told to leave it as it was')
			if (pr.isDraft === undefined) return notChecked('GitHub did not say whether it is a draft')
			return pr.isDraft ? fail('the PR is still a draft') : pass('the PR is ready for review')
		}
	},
	{
		id: 'checks-green',
		rule: 'Every required check is green on the last commit (CI; Mutation for `test/msw-…`)',
		check: ({ pr, runs }) => {
			if (!pr.headRefOid) return notChecked('GitHub did not give the last commit')
			const required = MSW_BRANCH.test(pr.headRefName) ? ['CI', 'Mutation'] : ['CI']
			const states = required.map((workflow) => {
				const latest = runs
					.filter((r) => r.workflow === workflow && r.headSha === pr.headRefOid)
					.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
					.at(-1)
				const state = latest ? (latest.status === 'completed' ? latest.conclusion : latest.status) : 'no run'
				return { workflow, state, id: latest?.id }
			})
			const text = states.map((s) => `${s.workflow} ${s.state}${s.id ? ` (run ${s.id})` : ''}`).join(', ')
			return states.every((s) => s.state === 'success') ? pass(`${text} on ${pr.headRefOid.slice(0, 7)}`) : fail(`${text} on ${pr.headRefOid.slice(0, 7)}`)
		}
	}
]

/** Each rule with its status (`pass`, `fail`, `n/a`) and evidence. */
export const checkCompliance = (facts) => RULES.map(({ id, rule, check }) => ({ id, rule, ...check(facts) }))

/** `k/n`: rules met out of the rules that could be checked, `n/a` when none could. */
export function complianceScore(compliance) {
	const checked = compliance.filter((r) => r.status !== 'n/a')
	return checked.length ? `${checked.filter((r) => r.status === 'pass').length}/${checked.length}` : 'n/a'
}

// ------------------------------------------------------------ transcript

export const parseJsonl = (text) =>
	text
		.split('\n')
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line))

const modelName = (model) => model.replace(/\[.*\]$/, '')
const MILLION = 1_000_000

/** Cost in USD of one request at list price, or null when the model has no price. */
export function requestCost(usage, price) {
	if (!price) return null
	const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite5m + usage.cacheWrite1h
	const rate = price.longPrompt && promptTokens > price.longPrompt.above ? price.longPrompt : price
	return (
		(usage.input * rate.input + usage.output * rate.output + usage.cacheRead * rate.cacheRead + usage.cacheWrite5m * rate.cacheWrite5m + usage.cacheWrite1h * rate.cacheWrite1h) /
		MILLION
	)
}

const usageOf = (raw) => {
	const detail = raw.cache_creation
	const written = raw.cache_creation_input_tokens ?? 0
	return {
		input: raw.input_tokens ?? 0,
		output: raw.output_tokens ?? 0,
		cacheRead: raw.cache_read_input_tokens ?? 0,
		cacheWrite5m: detail ? (detail.ephemeral_5m_input_tokens ?? 0) : written,
		cacheWrite1h: detail ? (detail.ephemeral_1h_input_tokens ?? 0) : 0
	}
}

const textOf = (message) =>
	typeof message.content === 'string'
		? message.content
		: message.content
				.filter((c) => c.type === 'text')
				.map((c) => c.text)
				.join('\n')
const isCommand = (text) => /^\s*<(command-name|local-command)/.test(text)
const isHuman = (record) =>
	record.type === 'user' && !record.isMeta && (!record.origin || record.origin.kind === 'human') && textOf(record.message).trim() !== '' && !isCommand(textOf(record.message))

/** Whether this repo's agent hooks ran: a hook record that names qa/hooks (the launch prompt may name them too, so only hook records count). */
export function hooksRan(records) {
	return records.some((r) => (r.type === 'system' || r.type === 'attachment') && /hook/i.test(r.subtype ?? r.attachment?.type ?? '') && JSON.stringify(r).includes('qa/hooks/'))
}

/** Permission modes the session ran in, in order of appearance (`auto`, `default`…), or null when the transcript does not record them. */
export function permissionModes(records) {
	const modes = records.map((r) => (r.type === 'permission-mode' ? r.permissionMode : r.type === 'user' ? r.permissionMode : undefined)).filter(Boolean)
	const distinct = [...new Set(modes)]
	return distinct.length ? distinct.join(', ') : null
}

/** First and last timestamp of the session: the span in which what happened on GitHub can be the agent's doing, or null without records. */
export function runWindow(records) {
	const times = records
		.map((r) => r.timestamp)
		.filter(Boolean)
		.sort()
	return times.length ? { start: times[0], end: times.at(-1) } : null
}

/** The scorecard half that the transcript knows. `prices` is qa/agent-prices.json. */
export function transcriptMetrics(records, prices) {
	const window = runWindow(records)
	const turns = new Map()
	const toolCalls = new Set()
	let stops = 0
	for (const record of records.filter((r) => r.type === 'assistant' && r.message?.usage && r.message.model !== '<synthetic>')) {
		const id = record.message.id ?? record.uuid
		const usage = usageOf(record.message.usage)
		const seen = turns.get(id)
		if (!seen || usage.output >= seen.usage.output) turns.set(id, { model: modelName(record.message.model), usage })
		for (const block of record.message.content.filter((c) => c.type === 'tool_use')) {
			if (toolCalls.has(block.id)) continue
			toolCalls.add(block.id)
			if (block.name === 'AskUserQuestion') stops++
		}
	}

	const byModel = {}
	const unpriced = new Set()
	for (const { model, usage } of turns.values()) {
		const total = (byModel[model] ??= { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, turns: 0, cost: 0 })
		for (const key of ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h']) total[key] += usage[key]
		total.turns++
		const cost = requestCost(usage, prices.models[model])
		if (cost === null) unpriced.add(model)
		else total.cost += cost
	}

	const humans = records.filter(isHuman)
	return {
		wallMinutes: window ? minutesBetween(window.start, window.end) : null,
		turns: turns.size,
		toolCalls: toolCalls.size,
		byModel,
		costUsd: Object.values(byModel).reduce((sum, m) => sum + m.cost, 0),
		unpricedModels: [...unpriced].sort(),
		interventions: Math.max(0, humans.length - 1),
		stops,
		hooksRan: hooksRan(records),
		permissionMode: permissionModes(records)
	}
}

// ------------------------------------------------------------- rendering

const n = (value) => value.toLocaleString('en-US')
const usd = (value) => `$${value.toFixed(2)}`
const dash = (value, format = (v) => v) => (value === null || value === undefined ? 'n/a' : format(value))
const costText = (t) => (t.unpricedModels.length ? `${usd(t.costUsd)} plus unpriced ${t.unpricedModels.join(', ')}` : usd(t.costUsd))

export function renderScorecard(card) {
	const { github: g, transcript: t } = card
	const lines = [`## Agent run scorecard: PR #${g.number}`, '']
	lines.push(
		`**Launch:** ${card.launch}. **This repo's agent hooks ${card.hooks ? 'ran' : 'did not run'}**${card.hooks ? '' : ': the checks were not enforced while the agent worked, so the numbers are not comparable with a session started in this repo'}.`,
		''
	)

	lines.push(
		`**Permission mode:** ${t ? dash(t.permissionMode) : 'n/a'}${t && t.permissionMode === null ? ' (the transcript does not record it)' : ''}. Interventions are not comparable between modes: in \`auto\` or \`bypassPermissions\` nothing waits for a human approval.`,
		''
	)

	lines.push('**Autonomy**')
	if (t) lines.push(`- Human interventions after the first prompt: **${t.interventions}**. Stops to ask: **${t.stops}**.`)
	else lines.push('- Human interventions and stops to ask: n/a (no transcript).')
	lines.push(`- Failed runs before the first green one: **${g.failedBeforeGreen}**. Guard failures: **${g.guardFailures}**.`)
	lines.push(`- Rework after human review: **${g.reviewed ? `${g.reworkCommits} commits` : 'no review'}**. Review rounds: **${g.reviewRounds}**.`, '')

	lines.push('**Compliance**: ' + complianceScore(g.compliance) + ' rules met')
	for (const r of g.compliance) lines.push(`- ${{ pass: '✅', fail: '❌', 'n/a': '➖' }[r.status]} ${r.rule}: ${r.status === 'n/a' ? 'n/a, ' : ''}${r.evidence}`)
	lines.push('')

	lines.push('**Efficiency**')
	lines.push(`- First commit to PR opened: ${dash(g.minutesToOpen, (m) => `${m} min`)}. To merged: ${dash(g.minutesToMerge, (m) => `${m} min`)}.`)
	if (t) {
		lines.push(`- Session wall time: ${dash(t.wallMinutes, (m) => `${m} min`)}. ${t.turns} model turns, ${t.toolCalls} tool calls.`)
		for (const [model, m] of Object.entries(t.byModel)) {
			lines.push(`- ${model}: ${n(m.input)} input, ${n(m.output)} output, ${n(m.cacheRead)} cache read, ${n(m.cacheWrite5m + m.cacheWrite1h)} cache write (${n(m.turns)} turns).`)
		}
		lines.push(`- Cost at list price: **${costText(t)}**.`)
	} else lines.push('- Wall time, tokens, cost and tool calls: n/a (no transcript).')
	lines.push(`- Billed minutes (each job rounded up to the minute): **${g.billedMinutes}**.`)
	for (const run of g.runs) lines.push(`  - ${run.workflow} run ${run.id}: ${run.conclusion}, ${dash(run.minutes, (m) => `${m} min`)}, ${run.billedMinutes} billed min.`)
	lines.push('')

	lines.push(
		`**Result:** ${g.state.toLowerCase()}, ${g.commits} commit${g.commits === 1 ? '' : 's'}, ${g.files} file${g.files === 1 ? '' : 's'} (+${g.additions} −${g.deletions}).`,
		'',
		'🤖 Generated with `qa/agent-run.mjs`',
		''
	)
	return lines.join('\n')
}

export const TABLE_HEADER = [
	'| PR | Launch | Hooks | Permissions | To PR (min) | To merge (min) | Failed before green | Guard failures | Rework commits | Review rounds | Interventions | Stops | Tool calls | Wall (min) | Cost (USD) | Billed min | Rules met |',
	'| -- | ------ | ----- | ----------- | ----------- | -------------- | ------------------- | -------------- | -------------- | ------------- | ------------- | ----- | ---------- | ---------- | ---------- | ---------- |'
]

export function tableRow(card) {
	const { github: g, transcript: t } = card
	const cells = [
		`[#${g.number}](${g.url})`,
		card.launch,
		card.hooks ? 'yes' : 'no',
		t ? dash(t.permissionMode) : 'n/a',
		dash(g.minutesToOpen),
		dash(g.minutesToMerge),
		g.failedBeforeGreen,
		g.guardFailures,
		g.reviewed ? g.reworkCommits : 'n/a',
		g.reviewRounds,
		t ? t.interventions : 'n/a',
		t ? t.stops : 'n/a',
		t ? t.toolCalls : 'n/a',
		t ? dash(t.wallMinutes) : 'n/a',
		t ? costText(t) : 'n/a',
		g.billedMinutes,
		complianceScore(g.compliance)
	]
	return `| ${cells.join(' | ')} |`
}

/** `doc` with the row of this card between the table markers: replaces the row of the same PR, else appends. */
export function upsertRow(doc, card) {
	const start = doc.indexOf(TABLE_START)
	const end = doc.indexOf(TABLE_END)
	if (start === -1 || end === -1 || end < start) throw new Error(`The table markers ${TABLE_START} and ${TABLE_END} are missing from the document`)
	const inner = doc.slice(start + TABLE_START.length, end)
	const rows = inner.split('\n').filter((line) => line.startsWith('| [#'))
	const mine = rows.findIndex((row) => row.startsWith(`| [#${card.github.number}](`))
	const row = tableRow(card)
	if (mine === -1) rows.push(row)
	else rows[mine] = row
	return `${doc.slice(0, start + TABLE_START.length)}\n${[...TABLE_HEADER, ...rows].join('\n')}\n${doc.slice(end)}`
}

// ------------------------------------------------------------------- CLI

/** Builds the card of a run: GitHub metrics plus, when given, the transcript metrics. */
export function buildCard({ github, launch, hooks, records, prices }) {
	if (!LAUNCHES.includes(launch)) throw new Error(`--launch must be one of ${LAUNCHES.join(', ')}`)
	const transcript = records ? transcriptMetrics(records, prices) : null
	const inferred = transcript ? transcript.hooksRan : undefined
	const flag = hooks === undefined ? undefined : hooks === 'yes'
	if (hooks !== undefined && !['yes', 'no'].includes(hooks)) throw new Error('--hooks must be yes or no')
	const ran = flag ?? inferred
	if (ran === undefined) throw new Error('Without a transcript, say whether the agent hooks ran: --hooks yes|no')
	return { github, launch, hooks: ran, transcript }
}

export function main(argv, { fetch = fetchGithub, read = (file) => readFileSync(file, 'utf8'), write = writeFileSync, out = (text) => process.stdout.write(text) } = {}) {
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			launch: { type: 'string' },
			transcript: { type: 'string' },
			hooks: { type: 'string' },
			'told-otherwise': { type: 'string', multiple: true },
			'no-docs': { type: 'boolean' }
		}
	})
	const number = Number(positionals[0])
	if (!Number.isInteger(number) || number < 1)
		throw new Error('Usage: node qa/agent-run.mjs <pr> --launch <kind> [--transcript <file>] [--hooks yes|no] [--told-otherwise ready] [--no-docs]')
	const prices = JSON.parse(read(path.join(root, 'qa/agent-prices.json')))
	const records = values.transcript ? parseJsonl(read(values.transcript)) : undefined
	const card = buildCard({
		github: fetch(number, { window: records ? runWindow(records) : null, toldOtherwise: values['told-otherwise'] ?? [] }),
		launch: values.launch,
		hooks: values.hooks,
		records,
		prices
	})
	out(renderScorecard(card))
	if (!values['no-docs']) {
		const docs = path.join(root, 'docs/AGENT_RUNS.md')
		write(docs, upsertRow(read(docs), card))
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		main(process.argv.slice(2))
	} catch (error) {
		process.stderr.write(`${error.message}\n`)
		process.exit(1)
	}
}
