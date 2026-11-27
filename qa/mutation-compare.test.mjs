import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	buildBaseline,
	changedProduction,
	staleReport,
	compareStates,
	mutantStates,
	positionKey,
	restrictToScope,
	score,
	settingsMismatches,
	staleMessage,
	summarize
} from './mutation-compare.mjs'

const at = (line, column) => ({ line, column })
const mutant = (status, { id = '0', line = 1, column = 0, mutatorName = 'ConditionalExpression', replacement = 'true' } = {}) => ({
	id,
	status,
	mutatorName,
	replacement,
	location: { start: at(line, column), end: at(line, column + 4) }
})
const report = (files) => ({ files: Object.fromEntries(Object.entries(files).map(([file, mutants]) => [file, { mutants }])) })

test('positionKey tells apart mutants with the same position and mutator but another replacement', () => {
	assert.notEqual(positionKey(mutant('Killed', { replacement: '<=' })), positionKey(mutant('Killed', { replacement: '>=' })))
})

test('mutants are identified by position, not by the id Stryker assigned', () => {
	const before = report({ 'a.ts': [mutant('Killed', { id: '0', line: 1 }), mutant('Survived', { id: '1', line: 2 })] })
	const after = report({ 'a.ts': [mutant('Killed', { id: '7', line: 1 }), mutant('Survived', { id: '3', line: 2 })] })
	assert.equal(compareStates(mutantStates(before), mutantStates(after)).identical, true)
})

test('two mutants with the same identity in one file make the report unusable', () => {
	assert.throws(() => mutantStates(report({ 'a.ts': [mutant('Killed'), mutant('Survived')] })), /cannot be told apart/)
})

test('an unfinished report (Pending) is rejected', () => {
	assert.throws(() => mutantStates(report({ 'a.ts': [mutant('Pending')] })), /Unexpected mutant status "Pending"/)
})

test('a file that is neither a report nor a baseline is rejected', () => {
	assert.throws(() => mutantStates({ hello: 'world' }), /Not a Stryker report/)
})

test('identical states are identical and ok', () => {
	const states = mutantStates(report({ 'a.ts': [mutant('Killed'), mutant('Survived', { line: 2 })] }))
	assert.deepEqual(compareStates(states, states), { ok: true, identical: true, stale: false, failures: [], warnings: [] })
})

test('Killed, Timeout becoming Survived, NoCoverage is a failure', () => {
	for (const from of ['Killed', 'Timeout']) {
		for (const to of ['Survived', 'NoCoverage']) {
			const result = compareStates(mutantStates(report({ 'a.ts': [mutant(from)] })), mutantStates(report({ 'a.ts': [mutant(to)] })))
			assert.equal(result.ok, false, `${from} → ${to}`)
			assert.equal(result.failures.length, 1)
		}
	}
})

test('a failure names the file, the mutant and both statuses', () => {
	const { failures } = compareStates(mutantStates(report({ 'a.ts': [mutant('Killed')] })), mutantStates(report({ 'a.ts': [mutant('Survived')] })))
	assert.deepEqual(failures, [{ file: 'a.ts', mutant: positionKey(mutant('Killed')), from: 'Killed', to: 'Survived' }])
})

test('Survived or NoCoverage becoming detected is a warning, not a failure', () => {
	const result = compareStates(mutantStates(report({ 'a.ts': [mutant('Survived')] })), mutantStates(report({ 'a.ts': [mutant('Timeout')] })))
	assert.equal(result.ok, true)
	assert.equal(result.identical, false)
	assert.equal(result.warnings.length, 1)
})

test('Killed ↔ Timeout and Survived ↔ NoCoverage are warnings', () => {
	for (const [from, to] of [
		['Killed', 'Timeout'],
		['Timeout', 'Killed'],
		['Survived', 'NoCoverage'],
		['NoCoverage', 'Survived']
	]) {
		const result = compareStates(mutantStates(report({ 'a.ts': [mutant(from)] })), mutantStates(report({ 'a.ts': [mutant(to)] })))
		assert.equal(result.ok, true, `${from} → ${to}`)
		assert.equal(result.warnings.length, 1)
	}
})

test('a detected mutant that ends in an error status is a warning, not a failure', () => {
	const result = compareStates(mutantStates(report({ 'a.ts': [mutant('Killed')] })), mutantStates(report({ 'a.ts': [mutant('RuntimeError')] })))
	assert.equal(result.ok, true)
	assert.equal(result.warnings.length, 1)
})

test('a mutant that appears or disappears is a failure and marks the baseline as stale', () => {
	const one = mutantStates(report({ 'a.ts': [mutant('Killed')] }))
	const two = mutantStates(report({ 'a.ts': [mutant('Killed'), mutant('Survived', { line: 9 })] }))
	const added = compareStates(one, two)
	const removed = compareStates(two, one)
	assert.equal(added.ok || removed.ok, false)
	assert.equal(added.stale && removed.stale, true)
	assert.deepEqual([added.failures[0].from, added.failures[0].to], [null, 'Survived'])
	assert.deepEqual([removed.failures[0].from, removed.failures[0].to], ['Survived', null])
})

test('a code change that shifts a mutant is stale even when its status got worse', () => {
	// The same mutant moved from line 1 to line 2 and now survives: an added and a removed mutant, not a Killed → Survived
	const before = mutantStates(report({ 'a.ts': [mutant('Killed', { line: 1 })] }))
	const after = mutantStates(report({ 'a.ts': [mutant('Survived', { line: 2 })] }))
	const result = compareStates(before, after)
	assert.equal(result.ok, false)
	assert.equal(result.stale, true)
})

test('a plain status regression is not stale', () => {
	const result = compareStates(mutantStates(report({ 'a.ts': [mutant('Killed')] })), mutantStates(report({ 'a.ts': [mutant('Survived')] })))
	assert.equal(result.ok, false)
	assert.equal(result.stale, false)
})

test('the stale message names the commit the baseline was measured on', () => {
	assert.equal(staleMessage('3b29e48'), 'baseline is stale: production code changed since 3b29e48, measure it again')
})

test('the stale message still reads well when the base has no commit', () => {
	assert.equal(staleMessage(undefined), 'baseline is stale: production code changed since the base was measured, measure it again')
})

test('a whole file that appears or disappears is a failure, one per mutant', () => {
	const result = compareStates(mutantStates(report({ 'a.ts': [mutant('Killed')] })), mutantStates(report({ 'b.ts': [mutant('Killed')] })))
	assert.equal(result.ok, false)
	assert.deepEqual(
		result.failures.map((change) => change.file),
		['a.ts', 'b.ts']
	)
})

test('score counts timeouts as detected and leaves errors and ignored out', () => {
	assert.equal(score({ killed: 2, timeout: 1, survived: 1, noCoverage: 0, errors: 5, ignored: 3 }), 75)
	assert.equal(score({ killed: 0, timeout: 0, survived: 0, noCoverage: 0, errors: 2, ignored: 0 }), null)
})

test('summarize gives counts and score per file and for the total', () => {
	const states = mutantStates(report({ 'b.ts': [mutant('Killed'), mutant('NoCoverage', { line: 2 })], 'a.ts': [mutant('Timeout'), mutant('CompileError', { line: 2 })] }))
	const { total, files } = summarize(states)
	assert.deepEqual(Object.keys(files), ['a.ts', 'b.ts'])
	assert.deepEqual(files['a.ts'], { score: 100, mutants: 2, killed: 0, timeout: 1, survived: 0, noCoverage: 0, errors: 1, ignored: 0 })
	assert.deepEqual(total, { score: 66.67, mutants: 4, killed: 1, timeout: 1, survived: 0, noCoverage: 1, errors: 1, ignored: 0 })
})

test('a baseline built from a report compares as identical with that report', () => {
	const source = report({ 'a.ts': [mutant('Killed'), mutant('Survived', { line: 2 })] })
	const baseline = buildBaseline(source, { runner: 'test' })
	assert.deepEqual(baseline.meta, { runner: 'test' })
	assert.equal(compareStates(mutantStates(baseline), mutantStates(source)).identical, true)
})

test('against a baseline, a mutant that stops being detected fails', () => {
	const baseline = buildBaseline(report({ 'a.ts': [mutant('Killed')] }))
	const result = compareStates(mutantStates(baseline), mutantStates(report({ 'a.ts': [mutant('Survived')] })))
	assert.equal(result.ok, false)
})

test('settingsMismatches is empty when Stryker runs as the baseline was measured', () => {
	const measured = { coverageAnalysis: 'perTest', concurrency: 2, timeoutFactor: 3, timeoutMS: 15000 }
	assert.deepEqual(settingsMismatches(measured, { coverageAnalysis: 'perTest', timeoutFactor: 3, timeoutMS: 15000 }, 2), [])
})

test('settingsMismatches names each setting that differs, including the concurrency', () => {
	const measured = { coverageAnalysis: 'perTest', concurrency: 2, timeoutFactor: 3, timeoutMS: 15000 }
	assert.deepEqual(settingsMismatches(measured, { coverageAnalysis: 'perTest', timeoutFactor: 1.5, timeoutMS: 15000 }, 4), [
		'concurrency is 4, the baseline was measured with 2',
		'timeoutFactor is 1.5, the baseline was measured with 3'
	])
})

test('settingsMismatches fails when the baseline recorded nothing', () => {
	assert.equal(settingsMismatches(undefined, { coverageAnalysis: 'perTest', timeoutFactor: 3, timeoutMS: 15000 }, 2).length, 4)
})

test('changedProduction keeps the files Stryker mutates and drops tests, mocks and the rest', () => {
	const mutate = ['src/**/*.{ts,tsx}', '!src/**/__tests__/**', '!src/mocks/**']
	const changed = ['src/a/Thing.tsx', 'src/a/__tests__/Thing.test.tsx', 'src/mocks/handlers.ts', 'package.json', 'docs/X.md', 'src/b.ts']
	assert.deepEqual(changedProduction(changed, mutate), ['src/a/Thing.tsx', 'src/b.ts'])
})

test('staleReport starts with the stale message and lists each file', () => {
	assert.deepEqual(staleReport('abc123', ['src/a.ts']), ['✗ baseline is stale: production code changed since abc123, measure it again', '✗ src/a.ts'])
})

test('stale exits 1 with the message when production code changed since the baseline commit, and 0 when only tests did', () => {
	const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'mutation-compare.mjs')
	const repo = mkdtempSync(path.join(os.tmpdir(), 'stale-'))
	const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' })
	try {
		mkdirSync(path.join(repo, 'src/__tests__'), { recursive: true })
		writeFileSync(path.join(repo, 'src/a.ts'), 'export const a = 1\n')
		git('init', '-q', '-b', 'main')
		git('add', '.')
		git('commit', '-q', '-m', 'measured')
		const commit = git('rev-parse', 'HEAD').trim()
		writeFileSync(path.join(repo, 'baseline.json'), JSON.stringify({ meta: { commit }, mutants: {} }))
		writeFileSync(path.join(repo, 'src/__tests__/a.test.ts'), "it('x', () => {})\n")
		git('add', '.')
		git('commit', '-q', '-m', 'tests only')
		assert.equal(spawnSync('node', [script, 'stale', 'baseline.json'], { cwd: repo, encoding: 'utf8' }).status, 0)

		writeFileSync(path.join(repo, 'src/a.ts'), 'export const a = 2\n')
		git('commit', '-q', '-am', 'production')
		const result = spawnSync('node', [script, 'stale', 'baseline.json'], { cwd: repo, encoding: 'utf8' })
		assert.equal(result.status, 1)
		assert.deepEqual(result.stderr.trim().split('\n'), [`✗ baseline is stale: production code changed since ${commit}, measure it again`, '✗ src/a.ts'])
	} finally {
		rmSync(repo, { recursive: true, force: true })
	}
})

test('a scoped compare covers only the scoped files: the others are not stale', () => {
	const base = mutantStates(report({ 'a.ts': [mutant('Killed')], 'b.ts': [mutant('Killed')] }))
	const scoped = mutantStates(report({ 'a.ts': [mutant('Killed')] }))
	const scope = { full: false, files: ['a.ts'] }
	assert.equal(compareStates(restrictToScope(base, scope), restrictToScope(scoped, scope)).identical, true)
	assert.equal(compareStates(base, scoped).stale, true)
})

test('a scoped file missing from the scoped report is still stale', () => {
	const base = mutantStates(report({ 'a.ts': [mutant('Killed')] }))
	const scope = { full: false, files: ['a.ts'] }
	assert.equal(compareStates(restrictToScope(base, scope), restrictToScope({}, scope)).stale, true)
})

test('a scoped compare still fails on a regression inside the scope', () => {
	const scope = { full: false, files: ['a.ts'] }
	const result = compareStates(
		restrictToScope(mutantStates(report({ 'a.ts': [mutant('Killed')] })), scope),
		restrictToScope(mutantStates(report({ 'a.ts': [mutant('Survived')] })), scope)
	)
	assert.equal(result.ok, false)
	assert.equal(result.stale, false)
})

test('a full scope, or none, keeps every file', () => {
	const states = mutantStates(report({ 'a.ts': [mutant('Killed')], 'b.ts': [mutant('Killed')] }))
	assert.deepEqual(restrictToScope(states, { full: true, files: [] }), states)
	assert.deepEqual(restrictToScope(states, undefined), states)
})
