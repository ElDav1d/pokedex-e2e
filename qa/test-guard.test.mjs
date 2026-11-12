import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import strykerConfig from '../stryker.config.mjs'
import {
	ALLOWED,
	PROTECTED,
	STRYKER_EXCLUSIONS_NOT_ALLOWED,
	analyze,
	checkDisabled,
	checkExpects,
	checkPackageJson,
	checkScope,
	isMutated,
	matches,
	parseNameStatus
} from './test-guard.mjs'

const file = (expects, titles = []) => ({ expects, titles: new Set(titles), disabled: [] })

// ── Stryker and the allowed list agree ────────────────────────────────────────────────────────────

test('every allowed pattern that claims to be excluded from mutation is excluded in stryker.config.mjs', () => {
	const exclusions = strykerConfig.mutate.filter((glob) => glob.startsWith('!')).map((glob) => glob.slice(1))
	for (const { pattern } of ALLOWED.filter(({ stryker }) => stryker)) assert.ok(exclusions.includes(pattern), `${pattern} is allowed but Stryker would mutate it`)
})

test('every Stryker exclusion is either allowed or listed as not allowed', () => {
	const exclusions = strykerConfig.mutate.filter((glob) => glob.startsWith('!')).map((glob) => glob.slice(1))
	const allowed = ALLOWED.filter(({ stryker }) => stryker).map(({ pattern }) => pattern)
	for (const exclusion of exclusions)
		assert.ok(
			[...allowed, ...STRYKER_EXCLUSIONS_NOT_ALLOWED].includes(exclusion),
			`${exclusion} is excluded from mutation: decide in qa/test-guard.mjs if a migration may change it`
		)
})

test('a file the guard allows under src/ is never mutated, and production code is', () => {
	const samples = [
		'src/features/x/__tests__/helpers.ts',
		'src/pages/Home/__tests__/deep/folder/mocks.ts',
		'src/features/x/Thing.test.tsx',
		'src/features/x/Thing.spec.ts',
		'src/features/x/mocks.ts',
		'src/features/x/setupTests.ts',
		'src/mocks/handlers.ts',
		'src/mocks/server/node.ts'
	]
	for (const sample of samples) {
		assert.ok(
			ALLOWED.some(({ pattern }) => matches(sample, pattern)),
			`${sample} is not allowed`
		)
		assert.equal(isMutated(sample, strykerConfig.mutate), false, `${sample} would be mutated`)
	}
	assert.equal(isMutated('src/features/x/Thing.tsx', strykerConfig.mutate), true)
	assert.equal(isMutated('src/mocks.tsx', strykerConfig.mutate), true)
})

// ── Rule 1: scope ─────────────────────────────────────────────────────────────────────────────────

test('scope passes for tests, MSW files, package.json, the lockfile and the ESLint baseline', () => {
	assert.deepEqual(checkScope(['src/a/__tests__/a.test.ts', 'src/mocks/handlers.ts', 'package.json', 'pnpm-lock.yaml', 'qa/eslint-baseline.json']), [])
})

test('scope names a production file', () => {
	assert.deepEqual(checkScope(['src/features/x/Thing.tsx']), [
		'✗ src/features/x/Thing.tsx: outside the migration scope (only tests, MSW files, package.json and the lockfile may change)'
	])
})

test('scope gives the measuring stick its own message', () => {
	for (const protectedFile of ['qa/mutation-baseline.json', 'stryker.config.mjs', 'qa/mutation-compare.mjs', 'qa/test-guard.mjs', '.github/workflows/ci.yml']) {
		assert.match(checkScope([protectedFile])[0], /protected/, protectedFile)
	}
	assert.ok(PROTECTED.length > 0)
})

test('scope does not let a look-alike name through', () => {
	assert.equal(checkScope(['src/a/mocks.tsx', 'src/mocks.ts.bak', 'src/a/__tests__.ts']).length, 3)
})

// ── Rule 2: package.json ──────────────────────────────────────────────────────────────────────────

test('package.json may gain a devDependency', () => {
	const base = JSON.stringify({ scripts: { test: 'vitest run' }, devDependencies: { vitest: '3.2.4' } })
	const head = JSON.stringify({ scripts: { test: 'vitest run' }, devDependencies: { vitest: '3.2.4', msw: '2.0.0' } })
	assert.deepEqual(checkPackageJson(base, head), [])
})

test('package.json fails when a script changes', () => {
	const base = JSON.stringify({ scripts: { test: 'vitest run' } })
	const head = JSON.stringify({ scripts: { test: 'true' } })
	assert.deepEqual(checkPackageJson(base, head), ['✗ package.json: only dependencies and devDependencies may change (scripts changed)'])
})

// ── Rule 3: skip and only ─────────────────────────────────────────────────────────────────────────

const disabledIn = (source) => analyze(source).disabled.map(({ text }) => text)

test('plain tests are not disabled', () => {
	assert.deepEqual(disabledIn("it('a', () => {}); test('b', () => {}); describe('c', () => {})"), [])
})

test('only, skip and todo are found on it, test and describe', () => {
	const source = "it.only('a', f); test.skip('b', f); describe.skip('c', f); describe.only('d', f); test.todo('e'); it.todo('f')"
	assert.deepEqual(disabledIn(source), ['it.only', 'test.skip', 'describe.skip', 'describe.only', 'test.todo', 'it.todo'])
})

test('conditional skips, fails and chained modifiers are found', () => {
	assert.deepEqual(disabledIn("it.skipIf(ci)('a', f); it.runIf(ok)('b', f); it.fails('c', f); it.concurrent.skip('d', f)"), [
		'it.skipIf',
		'it.runIf',
		'it.fails',
		'it.concurrent.skip'
	])
})

test('skip inside a test is found whatever the receiver is called', () => {
	assert.deepEqual(disabledIn("it('a', (ctx) => { ctx.skip() })"), ['ctx.skip'])
})

test('a disabled test is reported with file and line, one line each', () => {
	const head = new Map([['a.test.ts', analyze("it('x', f)\nit.only('y', f)", 'a.test.ts')]])
	assert.deepEqual(checkDisabled(head), ['✗ a.test.ts:2: it.only disables a test'])
})

test('words in comments and strings do not count as disabled', () => {
	assert.deepEqual(disabledIn("// it.only('a')\nconst s = 'describe.skip'"), [])
})

// ── Rule 4: expect count ──────────────────────────────────────────────────────────────────────────

test('expect counts calls, soft and poll, and chained matchers once', () => {
	const source = 'expect(a).toBe(1); expect.soft(b).toBe(2); await expect.poll(c).toBe(3); expect(d).resolves.toBe(4)'
	assert.equal(analyze(source).expects, 4)
})

test('expect does not count matchers, assertions or the word in comments and strings', () => {
	const source = [
		'expect(fn).toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({ a: 1 }))',
		'expect.assertions(2)',
		'// expect(a).toBe(1)',
		'/* expect(b).toBe(2) */',
		"const url = 'https://pokeapi.co/api/v2'; const text = 'expect(c).toBe(3)'"
	].join('\n')
	assert.equal(analyze(source).expects, 1)
})

test('expect is counted in TSX too', () => {
	assert.equal(analyze("it('a', () => { render(<A />); expect(screen.getByRole('button')).toBeInTheDocument() })", 'a.test.tsx').expects, 1)
})

test('titles are read from it, test and each tables', () => {
	assert.deepEqual([...analyze("it('a', f); test('b', f); it.each(rows)('c %s', f); describe('not a test', f)").titles], ['a', 'b', 'c %s'])
})

test('the same expect count passes, more passes, fewer fails', () => {
	assert.deepEqual(checkExpects(new Map([['a.test.ts', file(5)]]), new Map([['a.test.ts', file(5)]])), [])
	assert.deepEqual(checkExpects(new Map([['a.test.ts', file(5)]]), new Map([['a.test.ts', file(7)]])), [])
	assert.deepEqual(checkExpects(new Map([['a.test.ts', file(5)]]), new Map([['a.test.ts', file(4)]])), ['✗ a.test.ts: expects 5 → 4'])
})

test('a deleted test file fails', () => {
	assert.deepEqual(checkExpects(new Map([['a.test.ts', file(3)]]), new Map()), ['✗ a.test.ts: expects 3 → 0'])
})

test('a new test file passes', () => {
	assert.deepEqual(checkExpects(new Map(), new Map([['new.test.ts', file(2)]])), [])
})

test('a rename that keeps its expects passes, even to another folder', () => {
	const base = new Map([['src/a/a.test.ts', file(4)]])
	const head = new Map([['src/a/__tests__/a.msw.test.ts', file(4)]])
	assert.deepEqual(checkExpects(base, head, [['src/a/a.test.ts', 'src/a/__tests__/a.msw.test.ts']]), [])
})

test('a rename that loses expects fails as a group', () => {
	const base = new Map([['a.test.ts', file(4)]])
	const head = new Map([['b.test.ts', file(3)]])
	assert.deepEqual(checkExpects(base, head, [['a.test.ts', 'b.test.ts']]), ['✗ a.test.ts + b.test.ts: expects 4 → 3 (renamed or split files, compared as a group)'])
})

test('a rename to a file that is not a test fails: it has no expects on the head side', () => {
	assert.deepEqual(checkExpects(new Map([['a.test.ts', file(4)]]), new Map(), [['a.test.ts', 'helpers.ts']]), [
		'✗ a.test.ts + helpers.ts: expects 4 → 0 (renamed or split files, compared as a group)'
	])
})

test('a split is compared as a group, found by the titles that moved', () => {
	const base = new Map([['all.test.ts', file(6, ['one', 'two', 'three'])]])
	const head = new Map([
		['all.test.ts', file(2, ['one'])],
		['part.test.ts', file(4, ['two', 'three'])]
	])
	assert.deepEqual(checkExpects(base, head), [])
})

test('a split that loses expects fails', () => {
	const base = new Map([['all.test.ts', file(6, ['one', 'two', 'three'])]])
	const head = new Map([
		['all.test.ts', file(2, ['one'])],
		['part.test.ts', file(3, ['two', 'three'])]
	])
	assert.deepEqual(checkExpects(base, head), ['✗ all.test.ts + part.test.ts: expects 6 → 5 (renamed or split files, compared as a group)'])
})

test('a file that moves to another folder and is split is found by titles without a git rename', () => {
	const base = new Map([['old.test.ts', file(5, ['a', 'b'])]])
	const head = new Map([
		['n/one.test.ts', file(2, ['a'])],
		['n/two.test.ts', file(3, ['b'])]
	])
	assert.deepEqual(checkExpects(base, head), [])
})

test('an unrelated new file does not cover for a file that lost expects', () => {
	const base = new Map([['a.test.ts', file(5, ['x'])]])
	const head = new Map([
		['a.test.ts', file(2, ['x'])],
		['other.test.ts', file(9, ['unrelated'])]
	])
	assert.deepEqual(checkExpects(base, head), ['✗ a.test.ts: expects 5 → 2'])
})

test('a title that stays in both files is not a move', () => {
	const base = new Map([
		['a.test.ts', file(5, ['same'])],
		['b.test.ts', file(1, ['same'])]
	])
	const head = new Map([
		['a.test.ts', file(2, ['same'])],
		['b.test.ts', file(9, ['same'])]
	])
	assert.deepEqual(checkExpects(base, head), ['✗ a.test.ts: expects 5 → 2'])
})

// ── git output ────────────────────────────────────────────────────────────────────────────────────

test('parseNameStatus reads add, modify, delete, rename and copy', () => {
	const output = ['A', 'new.ts', 'M', 'mod.ts', 'D', 'gone.ts', 'R087', 'old name.ts', 'new name.ts', 'C100', 'src.ts', 'copy.ts', 'T', 'type.ts', ''].join('\0')
	assert.deepEqual(parseNameStatus(output), [
		{ status: 'A', path: 'new.ts' },
		{ status: 'M', path: 'mod.ts' },
		{ status: 'D', path: 'gone.ts' },
		{ status: 'R', oldPath: 'old name.ts', path: 'new name.ts' },
		{ status: 'A', path: 'copy.ts' },
		{ status: 'M', path: 'type.ts' }
	])
})

// ── The three changes of the real probe, in a throwaway repository ────────────────────────────────

test('on a repository, a seeded .only, a deleted expect and a touched production file give three lines', () => {
	const guard = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-guard.mjs')
	const repo = mkdtempSync(path.join(os.tmpdir(), 'test-guard-'))
	const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, stdio: 'pipe' })
	try {
		mkdirSync(path.join(repo, 'src/a/__tests__'), { recursive: true })
		writeFileSync(path.join(repo, 'src/a/a.ts'), 'export const a = 1\n')
		writeFileSync(path.join(repo, 'src/a/__tests__/a.test.ts'), "it('x', () => { expect(1).toBe(1)\n expect(2).toBe(2) })\nit('y', () => { expect(3).toBe(3) })\n")
		run('init', '-q', '-b', 'main')
		run('add', '.')
		run('commit', '-q', '-m', 'base')
		run('checkout', '-q', '-b', 'test/msw-probe')
		writeFileSync(path.join(repo, 'src/a/a.ts'), 'export const a = 2\n')
		writeFileSync(path.join(repo, 'src/a/__tests__/a.test.ts'), "it('x', () => { expect(1).toBe(1)\n })\nit.only('y', () => { expect(3).toBe(3) })\n")
		run('commit', '-q', '-am', 'probe')

		const result = spawnSync('node', [guard, '--base', 'main'], { cwd: repo, encoding: 'utf8' })
		assert.equal(result.status, 1)
		assert.deepEqual(result.stderr.trim().split('\n'), [
			'✗ src/a/a.ts: outside the migration scope (only tests, MSW files, package.json and the lockfile may change)',
			'✗ src/a/__tests__/a.test.ts:3: it.only disables a test',
			'✗ src/a/__tests__/a.test.ts: expects 3 → 2'
		])

		run('checkout', '-q', 'main')
		assert.equal(spawnSync('node', [guard, '--base', 'main'], { cwd: repo, encoding: 'utf8' }).status, 0)
	} finally {
		rmSync(repo, { recursive: true, force: true })
	}
})
