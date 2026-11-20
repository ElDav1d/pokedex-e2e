import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { applyRenames, compare, countByFile, raisedBaselines, total } from './eslint-ratchet.mjs'
import { changedFiles, renamePairs } from './git-diff.mjs'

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

// ── Renames (git diff -M against the base) ────────────────────────────────────────────────────────

test('a pure rename keeps the count of its old name and passes', () => {
	const { ok, increased, moved, newBaseline } = compare({ 'old.ts': 9 }, { 'new.ts': 9 }, { ci: false, renames: [['old.ts', 'new.ts']] })
	assert.equal(ok, true)
	assert.deepEqual(increased, [])
	assert.deepEqual(moved, [{ from: 'old.ts', to: 'new.ts', count: 9 }])
	assert.deepEqual(newBaseline, { 'new.ts': 9 })
})

test('a rename with one more problem fails and names both files', () => {
	const { ok, increased } = compare({ 'old.ts': 9 }, { 'new.ts': 10 }, { ci: false, renames: [['old.ts', 'new.ts']] })
	assert.equal(ok, false)
	assert.deepEqual(increased, [{ file: 'new.ts', from: 9, to: 10, renamedFrom: 'old.ts' }])
})

test('a rename that lowers the count passes and the baseline moves to the new name', () => {
	const { ok, decreased, newBaseline } = compare({ 'old.ts': 9, 'other.ts': 2 }, { 'new.ts': 4, 'other.ts': 2 }, { ci: false, renames: [['old.ts', 'new.ts']] })
	assert.equal(ok, true)
	assert.deepEqual(decreased, [{ file: 'new.ts', from: 9, to: 4, renamedFrom: 'old.ts' }])
	assert.deepEqual(newBaseline, { 'new.ts': 4, 'other.ts': 2 })
})

test('a new file unrelated to any rename still fails with any problem', () => {
	const { ok, increased } = compare({ 'old.ts': 9 }, { 'new.ts': 9, 'unrelated.ts': 1 }, { ci: false, renames: [['old.ts', 'new.ts']] })
	assert.equal(ok, false)
	assert.deepEqual(increased, [{ file: 'unrelated.ts', from: 0, to: 1 }])
})

test('a file split in two: only the half git calls a rename carries the count, the other half is a new file', () => {
	// git reports at most one rename per old file; the second half reads as an added file and must have no problems
	const { ok, increased } = compare({ 'whole.ts': 9 }, { 'half-a.ts': 5, 'half-b.ts': 4 }, { ci: false, renames: [['whole.ts', 'half-a.ts']] })
	assert.equal(ok, false)
	assert.deepEqual(increased, [{ file: 'half-b.ts', from: 0, to: 4 }])
})

test('without the rename (a plain mv git did not see), the moved file reads as new and fails', () => {
	const { ok, increased } = compare({ 'old.ts': 9 }, { 'new.ts': 9 }, { ci: false })
	assert.equal(ok, false)
	assert.deepEqual(increased, [{ file: 'new.ts', from: 0, to: 9 }])
})

test('in CI, a rename still recorded under the old name in the committed baseline fails', () => {
	const { ok, moved } = compare({ 'old.ts': 9 }, { 'new.ts': 9 }, { ci: true, renames: [['old.ts', 'new.ts']] })
	assert.equal(ok, false)
	assert.deepEqual(moved, [{ from: 'old.ts', to: 'new.ts', count: 9 }])
})

test('in CI, a rename already recorded under the new name passes', () => {
	assert.equal(compare({ 'new.ts': 9 }, { 'new.ts': 9 }, { ci: true, renames: [['old.ts', 'new.ts']] }).ok, true)
})

test('a rename never adds to a count already in the baseline under the new name', () => {
	const { mapped, moved } = applyRenames({ 'old.ts': 9, 'new.ts': 1 }, [['old.ts', 'new.ts']])
	assert.deepEqual(mapped, { 'new.ts': 1, 'old.ts': 9 })
	assert.deepEqual(moved, [])
})

test('raisedBaselines reads the base branch baseline through the renames', () => {
	assert.deepEqual(raisedBaselines({ 'old.ts': 9 }, { 'new.ts': 9 }, [['old.ts', 'new.ts']]), [])
	assert.deepEqual(raisedBaselines({ 'old.ts': 9 }, { 'new.ts': 10 }, [['old.ts', 'new.ts']]), [{ file: 'new.ts', from: 9, to: 10 }])
	assert.deepEqual(raisedBaselines({ 'old.ts': 9 }, { 'new.ts': 9 }), [{ file: 'new.ts', from: 0, to: 9 }])
	// a head baseline still under the old name is not a raise (compare reports the missing rewrite in CI)
	assert.deepEqual(raisedBaselines({ 'old.ts': 9 }, { 'old.ts': 9 }, [['old.ts', 'new.ts']]), [])
})

test('on a repository, git reports a staged rename against the base and not a plain mv', () => {
	const repo = mkdtempSync(path.join(os.tmpdir(), 'ratchet-renames-'))
	const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, stdio: 'pipe' })
	const body = Array.from({ length: 20 }, (_, i) => `export const v${i} = ${i} as any\n`).join('')
	try {
		mkdirSync(path.join(repo, 'src'), { recursive: true })
		writeFileSync(path.join(repo, 'src/setupTests.ts'), body)
		run('init', '-q', '-b', 'main')
		run('add', '.')
		run('commit', '-q', '-m', 'base')
		run('checkout', '-q', '-b', 'work')

		renameSync(path.join(repo, 'src/setupTests.ts'), path.join(repo, 'src/setup.ts'))
		assert.deepEqual(renamePairs(changedFiles(repo, 'main')), [])

		run('add', '-A')
		assert.deepEqual(renamePairs(changedFiles(repo, 'main')), [['src/setupTests.ts', 'src/setup.ts']])

		run('commit', '-q', '-m', 'rename')
		assert.deepEqual(renamePairs(changedFiles(repo, 'main', 'HEAD')), [['src/setupTests.ts', 'src/setup.ts']])
	} finally {
		rmSync(repo, { recursive: true, force: true })
	}
})
