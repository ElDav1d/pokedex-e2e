import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coverageFromReport, decideScope } from './mutation-scope.mjs'

const at = (line) => ({ start: { line, column: 0 }, end: { line, column: 4 } })
const mutant = (coveredBy, { line = 1, isStatic = false } = {}) => ({ status: 'Killed', static: isStatic, coveredBy, location: at(line) })

const report = {
	testFiles: {
		'src/a/__tests__/A.test.ts': { tests: [{ id: '0' }, { id: '1' }] },
		'src/b/__tests__/B.test.ts': { tests: [{ id: '2' }] },
		'src/c/__tests__/C.test.ts': { tests: [{ id: '3' }] }
	},
	files: {
		'src/a/A.ts': { mutants: [mutant(['0']), mutant(['1', '2'], { line: 2 })] },
		'src/b/B.ts': { mutants: [mutant(['2'])] },
		'src/s/constants.ts': { mutants: [mutant([], { isStatic: true })] },
		'src/u/Unused.ts': { mutants: [mutant([])] }
	}
}

const coverage = coverageFromReport(report)
const scope = (changes, draft = true) => decideScope({ draft, changes, coverage })
const modified = (...files) => files.map((path) => ({ status: 'M', path }))

test('coverage gives, per test file, the production files its tests cover, and every test file even if it covers none', () => {
	assert.deepEqual(coverage.tests, {
		'src/a/__tests__/A.test.ts': ['src/a/A.ts'],
		'src/b/__tests__/B.test.ts': ['src/a/A.ts', 'src/b/B.ts'],
		'src/c/__tests__/C.test.ts': []
	})
})

test('coverage lists the files with static mutants, which Stryker runs against every test', () => {
	assert.deepEqual(coverage.static, ['src/s/constants.ts'])
})

test('a report without per-test coverage is rejected', () => {
	assert.throws(() => coverageFromReport({ files: {} }), /perTest/)
})

test('a mutant covered by a test that no test file holds makes the report unusable', () => {
	assert.throws(() => coverageFromReport({ testFiles: {}, files: { 'src/a.ts': { mutants: [mutant(['9'])] } } }), /test "9"/)
})

test('only test files changed: the files their tests cover, plus the files with static mutants', () => {
	const result = scope(modified('src/b/__tests__/B.test.ts'))
	assert.equal(result.full, false)
	assert.deepEqual(result.files, ['src/a/A.ts', 'src/b/B.ts', 'src/s/constants.ts'])
	assert.deepEqual(result.tests, ['src/b/__tests__/B.test.ts'])
})

test('a file covered only by unchanged tests is out of scope', () => {
	assert.deepEqual(scope(modified('src/a/__tests__/A.test.ts')).files, ['src/a/A.ts', 'src/s/constants.ts'])
})

test('a rename counts by its old path: the moved tests keep killing what the old file covered', () => {
	const result = scope([
		{ status: 'D', path: 'src/b/__tests__/B.test.ts' },
		{ status: 'A', path: 'src/b/__tests__/B.renamed.test.ts' }
	])
	assert.deepEqual(result.files, ['src/a/A.ts', 'src/b/B.ts', 'src/s/constants.ts'])
})

test('a new test file adds nothing to the scope', () => {
	assert.deepEqual(scope([{ status: 'A', path: 'src/d/__tests__/D.test.ts' }]).files, ['src/s/constants.ts'])
})

test('a changed test file with no coverage recorded is a full run', () => {
	const result = scope(modified('src/d/__tests__/D.test.ts'))
	assert.equal(result.full, true)
	assert.match(result.reason, /src\/d\/__tests__\/D\.test\.ts changed and has no coverage/)
})

test('any change that is not a test file is a full run: helpers, mocks, setups, package.json', () => {
	for (const file of [
		'src/a/__tests__/helpers.ts',
		'src/a/__tests__/mocks.ts',
		'src/pages/Home/__tests__/setupTests.ts',
		'src/setupTests.ts',
		'src/mocks/handlers.ts',
		'package.json'
	]) {
		const result = scope(modified('src/a/__tests__/A.test.ts', file))
		assert.equal(result.full, true, file)
		assert.match(result.reason, new RegExp(`^${file.replace(/[.]/g, '\\.')} is not a test file`))
	}
})

test('qa/eslint-baseline.json next to test files keeps the scoped run, with the scope of the test files alone', () => {
	const result = scope(modified('src/a/__tests__/A.test.ts', 'qa/eslint-baseline.json'))
	assert.equal(result.full, false)
	assert.deepEqual(result.files, ['src/a/A.ts', 'src/s/constants.ts'])
	assert.deepEqual(result.tests, ['src/a/__tests__/A.test.ts'])
})

test('qa/eslint-baseline.json alone scopes to the files with static mutants, as a push with no test file does', () => {
	const result = scope(modified('qa/eslint-baseline.json'))
	assert.equal(result.full, false)
	assert.deepEqual(result.files, ['src/s/constants.ts'])
	assert.deepEqual(result.tests, [])
})

test('a PR that is not a draft is a full run, whatever changed', () => {
	const result = scope(modified('src/a/__tests__/A.test.ts'), false)
	assert.equal(result.full, true)
	assert.match(result.reason, /ready for review/)
})

test('an empty scope is a full run, not a Stryker run with nothing to mutate', () => {
	const result = decideScope({ draft: true, changes: [{ status: 'A', path: 'src/d/__tests__/D.test.ts' }], coverage: { static: [], tests: {} } })
	assert.equal(result.full, true)
})

test('the committed coverage was measured on the same commit as the committed baseline', () => {
	const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
	assert.equal(read('./mutation-coverage.json').meta.commit, read('./mutation-baseline.json').meta.commit)
})
