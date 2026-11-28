// Mutation oracle: compares two Stryker reports (or a report with a committed baseline), mutant by mutant.
//
// - A mutant is identified by file, position, mutator and replacement. Stryker's own `id` is a
//   sequence number that shifts when the code changes, so it is not used.
// - A mutant that was detected (Killed, Timeout) and no longer is (Survived, NoCoverage) is a failure.
// - A mutant that appears or disappears is a failure too: the production code changed since the base
//   was measured, positions shift, and real regressions would be hidden. Measure the baseline again.
// - Any other change (an improvement, Killed ↔ Timeout, an error status) is a warning: it is reported
//   and does not fail.
//
// Usage:
//   node qa/mutation-compare.mjs compare <base> <current> [--scope <scope.json>]   exit 1 on failures
//   node qa/mutation-compare.mjs baseline <report> <out> [--meta <json>]
//   node qa/mutation-compare.mjs stale <baseline>                        exit 1 if production code changed since meta.commit
//   node qa/mutation-compare.mjs settings <baseline> --concurrency <n>   exit 1 if Stryker would run with other settings
// <base> and <current> are Stryker mutation.json reports or baselines written by `baseline`. With --scope (written by
// qa/mutation-scope.mjs), a scoped run compares only the files it mutated: the others were not run, so they are not stale.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMutated } from './test-guard.mjs'

export const DETECTED = new Set(['Killed', 'Timeout'])
export const UNDETECTED = new Set(['Survived', 'NoCoverage'])

const COUNTER = { Killed: 'killed', Timeout: 'timeout', Survived: 'survived', NoCoverage: 'noCoverage', CompileError: 'errors', RuntimeError: 'errors', Ignored: 'ignored' }

/** Identity of a mutant inside its file. */
export function positionKey(mutant) {
	const { start, end } = mutant.location
	return `${start.line}:${start.column}-${end.line}:${end.column} ${mutant.mutatorName} ${JSON.stringify(mutant.replacement ?? null)}`
}

function statusOf(mutant) {
	if (!(mutant.status in COUNTER)) throw new Error(`Unexpected mutant status "${mutant.status}" (is the report complete?)`)
	return mutant.status
}

/** { file: { positionKey: status } } from a Stryker report or from a baseline. */
export function mutantStates(source) {
	if (source.files && !source.mutants) {
		const states = {}
		for (const [file, { mutants }] of Object.entries(source.files)) {
			states[file] = {}
			for (const mutant of mutants) {
				const key = positionKey(mutant)
				if (key in states[file]) throw new Error(`${file}: two mutants share the identity "${key}", they cannot be told apart`)
				states[file][key] = statusOf(mutant)
			}
		}
		return states
	}
	if (source.mutants) return source.mutants
	throw new Error('Not a Stryker report nor a mutation baseline')
}

const blank = () => ({ killed: 0, timeout: 0, survived: 0, noCoverage: 0, errors: 0, ignored: 0 })

/** Mutation score as Stryker computes it: timeouts count as detected, errors and ignored do not count. */
export function score(counts) {
	const valid = counts.killed + counts.timeout + counts.survived + counts.noCoverage
	return valid === 0 ? null : Math.round(((counts.killed + counts.timeout) / valid) * 10000) / 100
}

/** Counts and score per file (only files with mutants) and for all of them. */
export function summarize(states) {
	const files = {}
	const all = blank()
	for (const file of Object.keys(states).sort()) {
		const counts = blank()
		for (const status of Object.values(states[file])) {
			counts[COUNTER[status]]++
			all[COUNTER[status]]++
		}
		const mutants = Object.values(counts).reduce((sum, n) => sum + n, 0)
		if (mutants > 0) files[file] = { score: score(counts), mutants, ...counts }
	}
	const mutants = Object.values(all).reduce((sum, n) => sum + n, 0)
	return { total: { score: score(all), mutants, ...all }, files }
}

/** What gets committed: who measured it, the summary, and the state of every mutant. */
export function buildBaseline(report, meta = {}) {
	const states = mutantStates(report)
	const sorted = Object.fromEntries(
		Object.keys(states)
			.sort()
			.map((file) => [file, states[file]])
	)
	return { meta, ...summarize(sorted), mutants: sorted }
}

export function compareStates(base, current) {
	const failures = []
	const warnings = []
	let stale = false
	for (const file of [...new Set([...Object.keys(base), ...Object.keys(current)])].sort()) {
		const before = base[file] ?? {}
		const after = current[file] ?? {}
		for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
			const from = before[key] ?? null
			const to = after[key] ?? null
			if (from === to) continue
			const change = { file, mutant: key, from, to }
			// A mutant that appears or disappears means the production code moved: positions shift, so real
			// regressions would be read as an added and a removed mutant. Fail instead of guessing.
			if (from === null || to === null) {
				stale = true
				failures.push(change)
			} else if (DETECTED.has(from) && UNDETECTED.has(to)) failures.push(change)
			else warnings.push(change)
		}
	}
	return { ok: failures.length === 0, identical: failures.length === 0 && warnings.length === 0, stale, failures, warnings }
}

/** Only the files a scoped run mutated (`scope.files`); a full scope keeps every file. */
export function restrictToScope(states, scope) {
	if (!scope || scope.full) return states
	return Object.fromEntries(scope.files.map((file) => [file, states[file] ?? {}]))
}

export const staleMessage = (commit) => `baseline is stale: production code changed since ${commit ?? 'the base was measured'}, measure it again`

export const describeChange = ({ file, mutant, from, to }) => `${file} ${mutant}: ${from ?? 'absent'} → ${to ?? 'absent'}`

/** Of the files git reports as changed, those Stryker mutates (the `mutate` list of stryker.config.mjs). */
export const changedProduction = (changedFiles, mutate) => changedFiles.filter((file) => isMutated(file, mutate)).sort()

/** The same message `compare` gives for a stale baseline, and the files that make it so. */
export const staleReport = (commit, files) => [`✗ ${staleMessage(commit)}`, ...files.map((file) => `✗ ${file}`)]

/** The settings that change which mutants die, as the baseline measured them. Differences, one line each. */
export function settingsMismatches(measured, config, concurrency) {
	const now = { coverageAnalysis: config.coverageAnalysis, concurrency, timeoutFactor: config.timeoutFactor, timeoutMS: config.timeoutMS }
	return Object.entries(now)
		.filter(([key, value]) => measured?.[key] !== value)
		.map(([key, value]) => `${key} is ${value}, the baseline was measured with ${measured?.[key] ?? 'nothing recorded'}`)
}

function parseArgs(argv) {
	const [command, ...rest] = argv
	const valueOf = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined)
	const meta = valueOf('--meta')
	const scope = valueOf('--scope')
	const flags = new Set(['--meta', '--scope'].filter((name) => rest.includes(name)).flatMap((name) => [rest.indexOf(name), rest.indexOf(name) + 1]))
	const positional = rest.filter((_, index) => !flags.has(index))
	return { command, positional, meta: meta === undefined ? {} : JSON.parse(meta), scope }
}

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))

async function main() {
	const { command, positional, meta, scope: scopeFile } = parseArgs(process.argv.slice(2))
	if (command === 'compare' && positional.length === 2) {
		const base = read(positional[0])
		const scope = scopeFile === undefined ? undefined : read(scopeFile)
		if (scope && !scope.full) console.log(`Scoped compare: ${scope.files.length} files (${scope.reason})`)
		const result = compareStates(restrictToScope(mutantStates(base), scope), restrictToScope(mutantStates(read(positional[1])), scope))
		if (result.stale) console.error(`✗ ${staleMessage(base.meta?.commit)}`)
		for (const change of result.failures) console.error(`✗ ${describeChange(change)}`)
		for (const change of result.warnings) console.log(`! ${describeChange(change)}`)
		console.log(`Mutation compare: ${result.identical ? 'identical' : `${result.failures.length} failures, ${result.warnings.length} warnings`}`)
		process.exit(result.ok ? 0 : 1)
	}
	if (command === 'baseline' && positional.length === 2) {
		const baseline = buildBaseline(read(positional[0]), meta)
		writeFileSync(positional[1], JSON.stringify(baseline, null, '\t') + '\n')
		console.log(`Baseline: ${baseline.total.mutants} mutants, score ${baseline.total.score}% → ${positional[1]}`)
		return
	}
	if (command === 'settings' && positional.length === 3 && positional[1] === '--concurrency') {
		const concurrency = Number(positional[2])
		const { default: config } = await import('../stryker.config.mjs')
		const mismatches = settingsMismatches(read(positional[0]).meta?.stryker, config, concurrency)
		for (const mismatch of mismatches) console.error(`✗ ${mismatch}`)
		console.log(`Stryker settings: ${mismatches.length === 0 ? 'same as the baseline' : `${mismatches.length} differ from the baseline`}`)
		process.exit(mismatches.length === 0 ? 0 : 1)
	}
	if (command === 'stale' && positional.length === 1) {
		const commit = read(positional[0]).meta?.commit
		if (!commit) {
			console.error('✗ the baseline has no meta.commit to compare with')
			process.exit(1)
		}
		const { default: config } = await import('../stryker.config.mjs')
		// --no-renames: both the old and the new path of a moved file count
		const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', commit, 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean)
		const files = changedProduction(changed, config.mutate)
		for (const line of staleReport(commit, files).slice(files.length === 0 ? 1 : 0)) console.error(line)
		console.log(`Baseline: ${files.length === 0 ? 'no production code changed since it was measured' : `${files.length} production files changed since it was measured`}`)
		process.exit(files.length === 0 ? 0 : 1)
	}
	console.error(
		'Usage: mutation-compare.mjs compare <base> <current> [--scope <scope.json>] | baseline <report> <out> [--meta <json>] | settings <baseline> --concurrency <n> | stale <baseline>'
	)
	process.exit(2)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
