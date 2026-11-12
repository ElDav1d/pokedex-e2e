// Guard of the MSW test migration: a PR of the migration may only change tests, and may not weaken them.
//
// It runs in ci.yml on PRs from branches named `test/msw-*` (docs/MIGRATION_GUARDS.md) and compares HEAD with the base
// branch. Run it from the repository root: `node qa/test-guard.mjs [--base origin/main]` (default: origin/$GITHUB_BASE_REF).
//
// Four rules, one line per problem:
// 1. Scope: only the files in ALLOWED change. Anything else is named. PROTECTED files get their own message.
// 2. package.json may change only in dependencies and devDependencies (not scripts, not the pnpm version).
// 3. No `.skip`, `.only`, `.todo`, `.skipIf`, `.runIf` or `.fails` in the test files that change.
// 4. The number of `expect` calls does not go down: per file, or per group when files are renamed or split.
//
// `expect` is counted on the TypeScript AST (a regex cannot tell code from comments and strings: the tests hold URLs like
// 'https://pokeapi.co/...' whose `//` would start a "comment"). The parser is already a dependency (tsc).
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/**
 * Files a migration PR may change. `stryker: true` means the same pattern is excluded from mutation in
 * stryker.config.mjs (as `!<pattern>`): code that may be added here is never mutated, so it cannot move the oracle.
 * qa/test-guard.test.mjs checks that both lists agree.
 */
export const ALLOWED = [
	{ pattern: 'src/**/__tests__/**', stryker: true, reason: 'tests and everything inside __tests__/ (helpers.ts, mocks.ts, setupTests.ts)' },
	{ pattern: 'src/**/*.{test,spec}.{ts,tsx}', stryker: true, reason: 'tests outside __tests__/' },
	{ pattern: 'src/**/mocks.ts', stryker: true, reason: 'mocks outside __tests__/' },
	{ pattern: 'src/**/setupTests.ts', stryker: true, reason: 'test setups; Vitest loads them by glob, so MSW starts here' },
	{ pattern: 'src/mocks/**', stryker: true, reason: 'MSW handlers and server (declared here, created by the migration)' },
	{ pattern: 'package.json', stryker: false, reason: 'MSW is a devDependency (only dependencies and devDependencies; see checkPackageJson)' },
	{ pattern: 'pnpm-lock.yaml', stryker: false, reason: 'follows package.json' },
	{ pattern: 'qa/eslint-baseline.json', stryker: false, reason: 'lowered counts must be committed in the PR; the ESLint ratchet already rejects any raise' }
]

/** Stryker exclusions that are not test code, so they are not allowed to change: each needs a reason to stay out. */
export const STRYKER_EXCLUSIONS_NOT_ALLOWED = ['src/**/*.d.ts', 'src/features/pokemon-list/domain/smokeTest.ts']

/** Files that get a specific message: the migration cannot move the stick that measures it. */
export const PROTECTED = ['qa/mutation-baseline.json', 'stryker.config.mjs', 'qa/mutation-compare.mjs', 'qa/test-guard.mjs', '.github/workflows/**']

/** Package.json sections a migration may change. */
const PACKAGE_JSON_SECTIONS = ['dependencies', 'devDependencies']

/** `**`, `*` and `{a,b}` are all the glob syntax the lists use. */
export function globToRegExp(glob) {
	let source = ''
	let inBraces = false
	for (let i = 0; i < glob.length; i++) {
		const char = glob[i]
		if (char === '*' && glob[i + 1] === '*') {
			if (glob[i + 2] === '/') {
				source += '(?:.*/)?'
				i += 2
			} else {
				source += '.*'
				i += 1
			}
		} else if (char === '*') source += '[^/]*'
		else if (char === '{') {
			source += '(?:'
			inBraces = true
		} else if (char === '}') {
			source += ')'
			inBraces = false
		} else if (char === ',' && inBraces) source += '|'
		else source += char.replace(/[.+^$()|[\]\\?]/g, '\\$&')
	}
	return new RegExp(`^${source}$`)
}

export const matches = (file, glob) => globToRegExp(glob).test(file)
const matchesAny = (file, globs) => globs.some((glob) => matches(file, glob))

/** Whether Stryker would mutate `file` with this `mutate` list (patterns starting with `!` exclude). */
export function isMutated(file, mutate) {
	const include = mutate.filter((glob) => !glob.startsWith('!'))
	const exclude = mutate.filter((glob) => glob.startsWith('!')).map((glob) => glob.slice(1))
	return matchesAny(file, include) && !matchesAny(file, exclude)
}

export const isTestFile = (file) => /\.(test|spec)\.tsx?$/.test(file)

/** Rule 1. */
export function checkScope(files) {
	const problems = []
	for (const file of [...new Set(files)].sort()) {
		if (
			matchesAny(
				file,
				ALLOWED.map(({ pattern }) => pattern)
			)
		)
			continue
		problems.push(
			matchesAny(file, PROTECTED)
				? `✗ ${file}: protected, a migration PR cannot change what measures it`
				: `✗ ${file}: outside the migration scope (only tests, MSW files, package.json and the lockfile may change)`
		)
	}
	return problems
}

/** Rule 2. Takes the two package.json texts. */
export function checkPackageJson(baseText, headText) {
	const base = JSON.parse(baseText)
	const head = JSON.parse(headText)
	const changed = [...new Set([...Object.keys(base), ...Object.keys(head)])]
		.filter((key) => !PACKAGE_JSON_SECTIONS.includes(key))
		.filter((key) => JSON.stringify(base[key]) !== JSON.stringify(head[key]))
		.sort()
	return changed.length === 0 ? [] : [`✗ package.json: only ${PACKAGE_JSON_SECTIONS.join(' and ')} may change (${changed.join(', ')} changed)`]
}

const TEST_ROOTS = new Set(['it', 'test'])
const SUITE_ROOTS = new Set(['it', 'test', 'describe', 'suite'])
const DISABLING = new Set(['skip', 'only', 'todo', 'skipIf', 'runIf', 'fails'])

/** `it` in `it.concurrent.skip(...)` or in `it.each(rows)(...)`. Undefined when the chain does not start at an identifier. */
function rootIdentifier(node) {
	let current = node
	while (current) {
		if (ts.isIdentifier(current)) return current.text
		if (ts.isPropertyAccessExpression(current) || ts.isCallExpression(current)) current = current.expression
		else return undefined
	}
}

/**
 * What the rules need from a test file: the number of `expect` calls, the titles of its tests, and where tests are disabled.
 * Counted as `expect(...)`, `expect.soft(...)` and `expect.poll(...)`. Not counted: `expect.any`, `expect.objectContaining`
 * (matchers inside an assertion) and `expect.assertions` (it asserts nothing by itself).
 * Vitest has no `xit`, `fit` or `xdescribe` (that is Jest): they are a ReferenceError, so they are not looked for.
 */
export function analyze(source, fileName = 'file.tsx') {
	const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
	let expects = 0
	const titles = new Set()
	const disabled = []
	const visit = (node) => {
		if (ts.isCallExpression(node)) {
			const callee = node.expression
			const isExpect = ts.isIdentifier(callee) && callee.text === 'expect'
			const isExpectVariant =
				ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'expect' && ['soft', 'poll'].includes(callee.name.text)
			if (isExpect || isExpectVariant) expects++
			const [title] = node.arguments
			if (TEST_ROOTS.has(rootIdentifier(callee)) && title && ts.isStringLiteralLike(title)) titles.add(title.text)
		}
		if (ts.isPropertyAccessExpression(node) && DISABLING.has(node.name.text)) {
			// `ctx.skip()` inside a test skips it at run time, whatever the receiver is called
			if (SUITE_ROOTS.has(rootIdentifier(node)) || node.name.text === 'skip') {
				disabled.push({ line: sourceFile.getLineAndCharacterOfPosition(node.name.getStart(sourceFile)).line + 1, text: node.getText(sourceFile) })
			}
		}
		ts.forEachChild(node, visit)
	}
	visit(sourceFile)
	return { expects, titles, disabled }
}

/** Rule 3, over the analyzed head files (Map path → analysis). */
export function checkDisabled(headFiles) {
	return [...headFiles].sort(([a], [b]) => a.localeCompare(b)).flatMap(([file, { disabled }]) => disabled.map(({ line, text }) => `✗ ${file}:${line}: ${text} disables a test`))
}

/**
 * Rule 4. `base` and `head` are Maps path → analysis of the test files on each side of the diff; `renames` are [old, new] pairs
 * from git. Files are compared one by one, except those that belong to the same group, whose totals are compared:
 * - git says one was renamed to the other, or
 * - a test title left one file and appeared in the other (a split, or a move to another folder). Only titles that really
 *   moved count: the title is gone from its old file, new in the other.
 * A file that is not in any group is compared with itself, so a new file never covers for a file that lost expects.
 */
export function checkExpects(base, head, renames = []) {
	const parent = new Map()
	const find = (file) => {
		if (!parent.has(file)) parent.set(file, file)
		const up = parent.get(file)
		if (up === file) return file
		const root = find(up)
		parent.set(file, root)
		return root
	}
	const union = (a, b) => parent.set(find(a), find(b))
	for (const file of [...base.keys(), ...head.keys()]) find(file)
	for (const [from, to] of renames) union(from, to)
	for (const [from, before] of base) {
		for (const title of before.titles) {
			if (head.get(from)?.titles.has(title)) continue
			for (const [to, after] of head) {
				if (to !== from && after.titles.has(title) && !base.get(to)?.titles.has(title)) union(from, to)
			}
		}
	}

	const groups = new Map()
	for (const file of parent.keys()) {
		const root = find(file)
		groups.set(root, [...(groups.get(root) ?? []), file])
	}
	const problems = []
	for (const members of groups.values()) {
		const sum = (side) => members.reduce((total, file) => total + (side.get(file)?.expects ?? 0), 0)
		const [from, to] = [sum(base), sum(head)]
		if (to < from) problems.push(`✗ ${members.sort().join(' + ')}: expects ${from} → ${to}${members.length > 1 ? ' (renamed or split files, compared as a group)' : ''}`)
	}
	return problems.sort()
}

/** Entries { status, path, oldPath? } from `git diff --name-status -z -M`. Copies and type changes read as add and modify. */
export function parseNameStatus(output) {
	const parts = output.split('\0').filter(Boolean)
	const entries = []
	for (let i = 0; i < parts.length; ) {
		const status = parts[i++][0]
		if (status === 'R') entries.push({ status, oldPath: parts[i++], path: parts[i++] })
		else if (status === 'C') {
			i++ // the source of a copy is not touched
			entries.push({ status: 'A', path: parts[i++] })
		} else entries.push({ status: status === 'T' ? 'M' : status, path: parts[i++] })
	}
	return entries
}

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

/** Every rule, against a base ref. Returns the problems and how many test files were looked at. */
export function runGuard(root, baseRef) {
	const entries = parseNameStatus(git(root, ['diff', '--name-status', '-z', '-M', baseRef, 'HEAD']))
	const touched = entries.flatMap(({ path: file, oldPath }) => (oldPath ? [oldPath, file] : [file]))
	const problems = checkScope(touched)

	const packageEntry = entries.find(({ path: file, status }) => file === 'package.json' && status === 'M')
	if (packageEntry) problems.push(...checkPackageJson(git(root, ['show', `${baseRef}:package.json`]), readFileSync(path.join(root, 'package.json'), 'utf8')))

	const base = new Map()
	const head = new Map()
	for (const { status, path: file, oldPath } of entries) {
		const before = oldPath ?? file
		if (status !== 'A' && isTestFile(before)) base.set(before, analyze(git(root, ['show', `${baseRef}:${before}`]), before))
		if (status !== 'D' && isTestFile(file) && existsSync(path.join(root, file))) head.set(file, analyze(readFileSync(path.join(root, file), 'utf8'), file))
	}
	const renames = entries.filter(({ oldPath }) => oldPath).map(({ oldPath, path: file }) => [oldPath, file])
	problems.push(...checkDisabled(head), ...checkExpects(base, head, renames))
	return { problems, testFiles: head.size }
}

function main() {
	const args = process.argv.slice(2)
	const at = args.indexOf('--base')
	const baseRef = at !== -1 ? args[at + 1] : process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null
	if (!baseRef) {
		console.error('Usage: node qa/test-guard.mjs [--base <ref>] (default: origin/$GITHUB_BASE_REF), from the repository root')
		process.exit(2)
	}
	const { problems, testFiles } = runGuard(process.cwd(), baseRef)
	for (const problem of problems) console.error(problem)
	console.log(`Migration guard: ${problems.length} problems in ${testFiles} changed test files${problems.length > 0 ? ' — FAILED' : ''}`)
	process.exit(problems.length === 0 ? 0 : 1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
