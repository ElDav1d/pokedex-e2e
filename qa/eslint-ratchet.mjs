// ESLint ratchet: the number of ESLint problems per file may only go down.
//
// - Locally: if a file has fewer problems than its baseline, the baseline is lowered
//   and written back to qa/eslint-baseline.json (commit it with your change).
// - In CI (CI=true): a lower count that is not committed in the baseline fails too,
//   so every reduction travels in the PR that achieves it.
// - Anywhere: a file with more problems than its baseline (or a new file with any) fails.
// - In a PR (GITHUB_BASE_REF set): the committed baseline may not allow more problems than
//   the base branch's baseline, so the baseline cannot be raised by hand to make room.
// - A file that git reports as renamed (`git diff -M` against the base: origin/$GITHUB_BASE_REF in a PR,
//   origin/main locally) keeps the count of its old name: it may go down, never up. The rewritten baseline
//   records it under the new name, and in CI that rename has to be committed in the baseline too.
//   Only staged or committed renames count: after a plain `mv`, git sees a deletion and a new file.
//
// When the total reaches 0 the ratchet behaves as a hard gate.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedFiles, renamePairs } from './git-diff.mjs'

/** Problems (errors + warnings, fatal included) per file, relative to root, only files with problems. */
export function countByFile(results, root) {
	const counts = {}
	for (const result of results) {
		const problems = result.errorCount + result.warningCount
		if (problems > 0) {
			counts[path.relative(root, result.filePath).split(path.sep).join('/')] = problems
		}
	}
	return sortKeys(counts)
}

/**
 * The baseline with each renamed file under its new name. `renames` are [old, new] pairs from git. A pair moves a count
 * only when the old name is in the baseline and the new one is not: a rename never adds to a count already there.
 */
export function applyRenames(baseline, renames = []) {
	const mapped = { ...baseline }
	const moved = []
	for (const [from, to] of renames) {
		if (!(from in mapped) || to in mapped) continue
		mapped[to] = mapped[from]
		delete mapped[from]
		moved.push({ from, to, count: mapped[to] })
	}
	return { mapped: sortKeys(mapped), moved }
}

export function compare(baseline, current, { ci, renames = [] }) {
	const { mapped, moved } = applyRenames(baseline, renames)
	const renamedFrom = Object.fromEntries(moved.map(({ from, to }) => [to, from]))
	const files = new Set([...Object.keys(mapped), ...Object.keys(current)])
	const increased = []
	const decreased = []
	for (const file of [...files].sort()) {
		const from = mapped[file] ?? 0
		const to = current[file] ?? 0
		const change = renamedFrom[file] ? { file, from, to, renamedFrom: renamedFrom[file] } : { file, from, to }
		if (to > from) increased.push(change)
		else if (to < from) decreased.push(change)
	}
	// In CI a rename, like a decrease, has to be recorded in the committed baseline
	const ok = increased.length === 0 && (!ci || (decreased.length === 0 && moved.length === 0))
	const newBaseline = !ci && increased.length === 0 ? sortKeys({ ...current }) : baseline
	return { ok, increased, decreased, moved, newBaseline }
}

/** Files whose committed baseline allows more problems than the base branch's baseline, read through the renames. */
export function raisedBaselines(base, head, renames = []) {
	// Both sides through the renames: a head baseline that still uses the old name is compared under the new one (that it
	// was not rewritten is reported by compare in CI, not here)
	const before = applyRenames(base, renames).mapped
	const after = applyRenames(head, renames).mapped
	return Object.keys(after)
		.sort()
		.filter((file) => after[file] > (before[file] ?? 0))
		.map((file) => ({ file, from: before[file] ?? 0, to: after[file] }))
}

export const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0)

function sortKeys(object) {
	return Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))
}

function runEslint(root) {
	const eslint = path.join(root, 'node_modules', '.bin', 'eslint')
	try {
		return execFileSync(eslint, ['.', '-f', 'json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
	} catch (error) {
		// ESLint exits 1 when it finds problems; the JSON report is still on stdout.
		if (error.status === 1 && error.stdout) return error.stdout
		throw error
	}
}

function readBaseBaseline(root, baseRef) {
	try {
		return JSON.parse(execFileSync('git', ['show', `${baseRef}:qa/eslint-baseline.json`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).files
	} catch {
		return null // the base branch has no baseline yet (the PR that introduces it)
	}
}

/** Renames since the base: origin/$GITHUB_BASE_REF in a PR, else origin/main if it exists, else none. */
function readRenames(root, baseRef) {
	try {
		return renamePairs(changedFiles(root, baseRef ?? 'origin/main'))
	} catch {
		return [] // no such ref (a fresh clone without origin/main): renames read as delete and add
	}
}

function main() {
	const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
	const baselinePath = path.join(root, 'qa', 'eslint-baseline.json')
	const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')).files : {}
	const current = countByFile(JSON.parse(runEslint(root)), root)
	const ci = process.env.CI === 'true'
	const baseRef = process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null
	const renames = readRenames(root, baseRef)
	const { ok: countsOk, increased, decreased, moved, newBaseline } = compare(baseline, current, { ci, renames })

	const baseBaseline = baseRef ? readBaseBaseline(root, baseRef) : null
	const raised = baseBaseline ? raisedBaselines(baseBaseline, baseline, renames) : []
	for (const { file, from, to } of raised) console.error(`✗ qa/eslint-baseline.json raises ${file} from ${from} to ${to} compared with ${baseRef} (the baseline may only go down)`)
	const ok = countsOk && raised.length === 0

	const named = ({ file, renamedFrom }) => (renamedFrom ? `${renamedFrom} → ${file} (renamed)` : file)
	for (const change of increased) console.error(`✗ ${named(change)}: ${change.from} → ${change.to} ESLint problems (may not increase)`)
	const gone = Object.keys(baseline).filter((file) => !(file in current) && !moved.some(({ from }) => from === file))
	if (increased.some(({ from, renamedFrom }) => from === 0 && !renamedFrom) && gone.length > 0)
		console.error(`  A file of the baseline is gone (${gone.join(', ')}). If a new file is that one renamed, stage the rename (git mv or git add) so git can see it.`)
	if (ci) {
		for (const change of decreased)
			console.error(
				`✗ ${named(change)}: ${change.from} → ${change.to}, but qa/eslint-baseline.json still says ${change.from}. Run \`pnpm qa:eslint\` locally and commit the baseline.`
			)
		for (const { from, to } of moved)
			console.error(`✗ ${from} → ${to}: renamed, but qa/eslint-baseline.json still records the old name. Run \`pnpm qa:eslint\` locally and commit the baseline.`)
	} else if (ok && (decreased.length > 0 || moved.length > 0)) {
		writeFileSync(baselinePath, JSON.stringify({ total: total(newBaseline), files: newBaseline }, null, 2) + '\n')
		for (const { from, to, count } of moved) console.log(`→ ${from} → ${to}: renamed, ${count} problems carried (commit qa/eslint-baseline.json)`)
		for (const change of decreased) console.log(`↓ ${named(change)}: ${change.from} → ${change.to} (baseline lowered; commit qa/eslint-baseline.json)`)
	}

	console.log(`ESLint ratchet: ${total(current)} problems (baseline ${total(baseline)})${ok ? '' : ' — FAILED'}`)
	process.exit(ok ? 0 : 1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
