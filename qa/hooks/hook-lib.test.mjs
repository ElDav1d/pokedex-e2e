import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { cleanLines, clip, resolveRoot, stripAnsi } from './hook-lib.mjs'

test('stripAnsi removes colour codes and cleanLines drops blank lines', () => {
	assert.equal(stripAnsi('\u001b[31mred\u001b[0m'), 'red')
	assert.deepEqual(cleanLines('a  \n\n   \n\u001b[1mb\u001b[22m\n'), ['a', 'b'])
})

test('clip stops at the line or character limit and counts what it left out', () => {
	assert.deepEqual(clip(['a', 'b', 'c'], { maxLines: 2, maxChars: 100 }), ['a', 'b', '… +1 more line'])
	assert.deepEqual(clip(['aaaa', 'bbbb', 'cccc'], { maxLines: 10, maxChars: 9 }), ['aaaa', 'bbbb', '… +1 more line'])
	assert.deepEqual(clip(['a', 'b'], { maxLines: 5, maxChars: 100 }), ['a', 'b'])
})

function git(cwd, ...args) {
	const result = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' })
	assert.equal(result.status, 0, result.stderr)
}

test('resolveRoot follows the checkout of the session (a worktree), not CLAUDE_PROJECT_DIR', () => {
	const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'root-test-')))
	const main = path.join(base, 'main')
	const worktree = path.join(base, 'wt')
	mkdirSync(main)
	git(main, 'init', '-q')
	writeFileSync(path.join(main, 'a.txt'), 'x')
	git(main, 'add', '.')
	git(main, 'commit', '-qm', 'init')
	git(main, 'worktree', 'add', '-q', worktree)
	mkdirSync(path.join(worktree, 'deep'))
	const env = { CLAUDE_PROJECT_DIR: main }
	assert.equal(resolveRoot({ cwd: worktree }, env), worktree)
	assert.equal(resolveRoot({ cwd: path.join(worktree, 'deep') }, env), worktree) // the agent cd'd into a subfolder
	assert.equal(resolveRoot({ cwd: main }, env), main)
	rmSync(base, { recursive: true, force: true })
})

test('resolveRoot falls back to CLAUDE_PROJECT_DIR when cwd is missing or not a checkout', () => {
	const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'root-test-')))
	assert.equal(resolveRoot({}, { CLAUDE_PROJECT_DIR: '/project' }), '/project')
	assert.equal(resolveRoot({ cwd: '/does/not/exist' }, { CLAUDE_PROJECT_DIR: '/project' }), '/project')
	assert.equal(resolveRoot({ cwd: outside }, { CLAUDE_PROJECT_DIR: '/project' }), '/project')
	rmSync(outside, { recursive: true, force: true })
})
