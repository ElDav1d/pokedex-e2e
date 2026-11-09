import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compare, countByFile, raisedBaselines, total } from './eslint-ratchet.mjs'

const result = (filePath, errorCount, warningCount = 0) => ({ filePath, errorCount, warningCount })

test('countByFile keeps only files with problems, relative to root, sorted', () => {
	const counts = countByFile([result('/repo/src/b.ts', 2), result('/repo/src/a.ts', 0), result('/repo/src/c.ts', 1, 1)], '/repo')
	assert.deepEqual(counts, { 'src/b.ts': 2, 'src/c.ts': 2 })
	assert.deepEqual(Object.keys(counts), ['src/b.ts', 'src/c.ts'])
})

test('countByFile counts warnings and fatal parse errors as problems', () => {
	assert.deepEqual(countByFile([result('/repo/x.ts', 1, 3)], '/repo'), { 'x.ts': 4 })
})

test('unchanged counts pass locally and in CI', () => {
	for (const ci of [false, true]) assert.equal(compare({ 'a.ts': 3 }, { 'a.ts': 3 }, { ci }).ok, true)
})

test('an increase in an existing file fails', () => {
	const { ok, increased } = compare({ 'a.ts': 3 }, { 'a.ts': 4 }, { ci: false })
	assert.equal(ok, false)
	assert.deepEqual(increased, [{ file: 'a.ts', from: 3, to: 4 }])
})

test('a new file with problems fails', () => {
	const { ok, increased } = compare({}, { 'new.ts': 1 }, { ci: false })
	assert.equal(ok, false)
	assert.deepEqual(increased, [{ file: 'new.ts', from: 0, to: 1 }])
})

test('an increase keeps the old baseline even if another file improved', () => {
	const baseline = { 'a.ts': 3, 'b.ts': 2 }
	const { ok, newBaseline } = compare(baseline, { 'a.ts': 1, 'b.ts': 3 }, { ci: false })
	assert.equal(ok, false)
	assert.deepEqual(newBaseline, baseline)
})

test('locally, a decrease passes and lowers the baseline', () => {
	const { ok, decreased, newBaseline } = compare({ 'a.ts': 3 }, { 'a.ts': 1 }, { ci: false })
	assert.equal(ok, true)
	assert.deepEqual(decreased, [{ file: 'a.ts', from: 3, to: 1 }])
	assert.deepEqual(newBaseline, { 'a.ts': 1 })
})

test('locally, a file fixed completely leaves the baseline', () => {
	const { ok, newBaseline } = compare({ 'a.ts': 3, 'b.ts': 1 }, { 'b.ts': 1 }, { ci: false })
	assert.equal(ok, true)
	assert.deepEqual(newBaseline, { 'b.ts': 1 })
})

test('in CI, a decrease not committed in the baseline fails', () => {
	const { ok, decreased, newBaseline } = compare({ 'a.ts': 3 }, { 'a.ts': 1 }, { ci: true })
	assert.equal(ok, false)
	assert.deepEqual(decreased, [{ file: 'a.ts', from: 3, to: 1 }])
	assert.deepEqual(newBaseline, { 'a.ts': 3 })
})

test('at zero problems the ratchet is a hard gate', () => {
	assert.equal(compare({}, {}, { ci: true }).ok, true)
	assert.equal(compare({}, { 'a.ts': 1 }, { ci: true }).ok, false)
})

test('total sums all files', () => {
	assert.equal(total({ 'a.ts': 2, 'b.ts': 3 }), 5)
	assert.equal(total({}), 0)
})

test('raisedBaselines is empty when the PR baseline only goes down', () => {
	assert.deepEqual(raisedBaselines({ 'a.ts': 3, 'b.ts': 1 }, { 'a.ts': 2 }), [])
})

test('raisedBaselines catches a baseline raised by hand', () => {
	assert.deepEqual(raisedBaselines({ 'a.ts': 3 }, { 'a.ts': 5 }), [{ file: 'a.ts', from: 3, to: 5 }])
})

test('raisedBaselines catches a new file added to the baseline', () => {
	assert.deepEqual(raisedBaselines({}, { 'new.ts': 1 }), [{ file: 'new.ts', from: 0, to: 1 }])
})
