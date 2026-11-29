// Scope of the mutation check on a migration PR (docs/MUTATION_TESTING.md): which production files Stryker has to mutate
// for this push, from the coverage the baseline measured (which tests cover each mutant).
//
// - Only test files (`*.test.*`, `*.spec.*`) changed: the production files whose mutants those tests cover, plus the files
//   with static mutants (code that runs when a module loads: Stryker runs every test against them, so any test may kill
//   them). Vitest isolates each test file, so a mutant no changed test file covers keeps the state the baseline measured.
// - qa/eslint-baseline.json is ignored: it holds only lint counts and cannot change which mutants die. A push that changes
//   only it scopes to the files with static mutants, as a push with no test file does.
// - Any other change (helpers, mocks.ts, setups, package.json…): a full run. Helpers and setups reach any test that imports
//   them, and nothing checks which pages import what yet (G6 in docs/TECH_DEBT.md).
// - A test file that changed and has no coverage recorded: a full run (its coverage is unknown). A new test file adds
//   nothing to the scope: Vitest isolates it, so it cannot make another file's mutant survive.
// - A PR that is not a draft: a full run, the safety net until a real migration PR shows that both give the same verdict.
//   The one exception is `ready_for_review` when the last Mutation run of the draft was a full run, green, on the same
//   commit: it measured the same tests against the same code, so the safety net is skipped ({ skip: true }).
//
// The coverage lives in qa/mutation-coverage.json, written from the same report as qa/mutation-baseline.json; the
// baseline keeps only the state of each mutant.
//
// Usage:
//   node qa/mutation-scope.mjs coverage <report> <out> [--meta <json>]
//   node qa/mutation-scope.mjs last-run <workflow_runs.json> --run-id <current run> --out <previous.json>
//   node qa/mutation-scope.mjs decide <coverage> --base <ref> --draft <true|false> --out <scope.json>
//     [--previous <previous.json> --previous-scope <scope.json of that run> --sha <commit of the PR>]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, parseNameStatus } from './git-diff.mjs'
import { isTestFile } from './test-guard.mjs'

/** { static, tests } from a Stryker report run with `coverageAnalysis: "perTest"`: per test file, the production files it covers. */
export function coverageFromReport(report, meta = {}) {
	if (!report.testFiles) throw new Error('The report has no testFiles: it was not run with coverageAnalysis "perTest"')
	const fileOfTest = {}
	for (const [file, { tests }] of Object.entries(report.testFiles)) for (const { id } of tests) fileOfTest[id] = file
	const tests = Object.fromEntries(Object.keys(report.testFiles).map((file) => [file, new Set()]))
	const staticFiles = new Set()
	for (const [file, { mutants }] of Object.entries(report.files)) {
		for (const mutant of mutants) {
			if (mutant.static) staticFiles.add(file)
			for (const id of mutant.coveredBy ?? []) {
				if (!(id in fileOfTest)) throw new Error(`${file}: a mutant is covered by test "${id}", which is in no test file of the report`)
				tests[fileOfTest[id]].add(file)
			}
		}
	}
	return {
		meta,
		static: [...staticFiles].sort(),
		tests: Object.fromEntries(
			Object.keys(tests)
				.sort()
				.map((file) => [file, [...tests[file]].sort()])
		)
	}
}

/** Files that cannot change which mutants die, so they neither widen the scope nor force a full run. */
export const IGNORED = ['qa/eslint-baseline.json']

const full = (reason) => ({ full: true, reason, files: [], tests: [] })

/**
 * The last Mutation run of the PR's branch before the current one, from the `workflow_runs` of the Actions API:
 * { id, sha, conclusion }, or undefined if there is none. `conclusion` is null while it runs.
 */
export function lastRun(runs, currentRunId) {
	const [last] = runs.filter(({ id }) => id !== currentRunId).sort((a, b) => b.run_number - a.run_number)
	return last && { id: last.id, sha: last.head_sha, conclusion: last.conclusion }
}

/**
 * The scope of one run. `changes` are entries { status, path } from `git diff --name-status --no-renames` against the base
 * branch (a rename reads as its old path deleted and its new path added: both count).
 *
 * `previous` ({ id, sha, conclusion, full }) is the last Mutation run of the draft and `sha` the commit of the PR, both only
 * given on `ready_for_review`. When that run was a full run, green, on the same commit, a second full run would measure the
 * same tests against the same code, so it is skipped: { full: false, skip: true }. Anything else stays a full run.
 */
export function decideScope({ draft, changes: all, coverage, previous, sha }) {
	if (!draft) {
		if (previous && sha && previous.sha === sha && previous.conclusion === 'success' && previous.full === true) {
			return {
				full: false,
				skip: true,
				reason: `the PR is ready for review, and run ${previous.id}, the last one of the draft, was a full run, green, on the same commit (${sha}): a second full run would measure the same tests against the same code`,
				files: [],
				tests: []
			}
		}
		return full('the PR is ready for review, the safety net of the scoped check')
	}
	const changes = all.filter(({ path: file }) => !IGNORED.includes(file))
	const other = changes.find(({ path: file }) => !isTestFile(file))
	if (other) return full(`${other.path} is not a test file: a helper, mock or setup may reach any test, and page ownership is not checked yet (G6)`)
	const unknown = changes.find(({ status, path: file }) => status !== 'A' && !(file in coverage.tests))
	if (unknown) return full(`${unknown.path} changed and has no coverage recorded in qa/mutation-coverage.json`)
	const tests = changes.map(({ path: file }) => file).sort()
	const files = [...new Set([...coverage.static, ...tests.flatMap((file) => coverage.tests[file] ?? [])])].sort()
	if (files.length === 0) return full('the scope is empty')
	return {
		full: false,
		reason: `only test files changed: ${tests.length} test files, ${files.length} production files to mutate (${coverage.static.length} with static mutants)`,
		files,
		tests
	}
}

function option(rest, name) {
	const at = rest.indexOf(name)
	return at === -1 ? undefined : rest[at + 1]
}

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))

/**
 * The last run of the draft, from the file `last-run` wrote, plus whether it was a full run, from the `scope.json` its job
 * uploaded. A scope file that is missing (the artifact expired, or the run never got to write it) reads as not full.
 */
function readPrevious(previousFile, scopeFile) {
	const previous = previousFile && existsSync(previousFile) ? read(previousFile) : null
	if (!previous) return undefined
	return { ...previous, full: Boolean(scopeFile && existsSync(scopeFile) && read(scopeFile).full === true) }
}

function main() {
	const [command, ...rest] = process.argv.slice(2)
	if (command === 'coverage' && rest.length >= 2) {
		const meta = option(rest, '--meta')
		const coverage = coverageFromReport(read(rest[0]), meta ? JSON.parse(meta) : {})
		writeFileSync(rest[1], JSON.stringify(coverage, null, '\t') + '\n')
		console.log(`Coverage: ${Object.keys(coverage.tests).length} test files, ${coverage.static.length} files with static mutants → ${rest[1]}`)
		return
	}
	const base = option(rest, '--base')
	const draft = option(rest, '--draft')
	const out = option(rest, '--out')
	if (command === 'last-run' && rest[0] && option(rest, '--run-id') && out) {
		const previous = lastRun(read(rest[0]).workflow_runs, Number(option(rest, '--run-id')))
		writeFileSync(out, JSON.stringify(previous ?? null, null, '\t') + '\n')
		console.log(previous ? `Last run of the draft: ${previous.id} (${previous.conclusion ?? 'not finished'}, ${previous.sha})` : 'No previous run of the draft')
		return
	}
	if (command === 'decide' && rest[0] && base && ['true', 'false'].includes(draft) && out) {
		const changes = parseNameStatus(git(process.cwd(), ['diff', '--name-status', '-z', '--no-renames', base, 'HEAD']))
		const previous = readPrevious(option(rest, '--previous'), option(rest, '--previous-scope'))
		const scope = decideScope({ draft: draft === 'true', changes, coverage: read(rest[0]), previous, sha: option(rest, '--sha') })
		writeFileSync(out, JSON.stringify(scope, null, '\t') + '\n')
		console.log(`Mutation scope: ${scope.skip ? 'skipped' : scope.full ? 'full run' : 'scoped'} (${scope.reason})`)
		for (const file of scope.files) console.log(`  ${file}`)
		return
	}
	console.error(
		'Usage: mutation-scope.mjs coverage <report> <out> [--meta <json>] | last-run <workflow_runs.json> --run-id <n> --out <previous.json> | decide <coverage> --base <ref> --draft <true|false> --out <scope.json> [--previous <file> --previous-scope <file> --sha <sha>]'
	)
	process.exit(2)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
