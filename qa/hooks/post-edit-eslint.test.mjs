import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatProblems, lintableRelativePath, newProblems, problemKey, run } from './post-edit-eslint.mjs'

const root = '/repo'
const problem = (line, ruleId = 'r', message = 'm', column = 1) => ({ line, column, ruleId, message })
const lint = (text, ...messages) => ({ text, messages })

test('lintableRelativePath accepts ts, tsx and mjs inside the repo, relative or absolute', () => {
	assert.equal(lintableRelativePath('/repo/src/a.ts', root), 'src/a.ts')
	assert.equal(lintableRelativePath('src/b.tsx', root), 'src/b.tsx')
	assert.equal(lintableRelativePath('/repo/qa/x.mjs', root), 'qa/x.mjs')
})

test('lintableRelativePath ignores other extensions, other places and bad input', () => {
	for (const file of ['/repo/README.md', '/repo/a.json', '/repo/.claude/hooks/x.mjs', '/repo/node_modules/p/i.ts', '/elsewhere/a.ts', '', undefined, 42]) {
		assert.equal(lintableRelativePath(file, root), null, String(file))
	}
})

test('problemKey survives a shift of lines but not a change of the offending line', () => {
	const a = problemKey(problem(1), 'const x: any = 1')
	assert.equal(problemKey(problem(3), '\n\nconst x: any = 1'), a)
	assert.notEqual(problemKey(problem(1), 'const y: any = 1'), a)
})

test('newProblems keeps only what the edit added', () => {
	const before = lint('const a: any = 1', problem(1, 'any', 'no any'))
	const after = lint('const a: any = 1\nconst b: any = 2', problem(1, 'any', 'no any'), problem(2, 'any', 'no any'))
	assert.deepEqual(newProblems(after, before), [problem(2, 'any', 'no any')])
})

test('newProblems matches as a multiset: a second identical problem is new', () => {
	const before = lint('x', problem(1))
	const after = lint('x', problem(1), problem(1))
	assert.equal(newProblems(after, before).length, 1)
})

test('newProblems is empty when the edit fixed problems or left them alone', () => {
	const before = lint('x\ny', problem(1, 'a', 'one'), problem(2, 'b', 'two'))
	assert.deepEqual(newProblems(lint('x', problem(1, 'a', 'one')), before), [])
	assert.deepEqual(newProblems(before, before), [])
})

test('formatProblems is terse and clips long reports', () => {
	const many = Array.from({ length: 40 }, (_, i) => problem(i + 1, 'rule', 'message'))
	const output = formatProblems('src/a.ts', many)
	assert.match(output, /^ESLint: 40 new problems in src\/a\.ts\nsrc\/a\.ts:1:1 rule message/)
	assert.match(output, /… \+\d+ more lines$/)
	assert.ok(output.length < 1700)
	assert.equal(formatProblems('a.ts', [problem(2, 'r', 'm', 5)]), 'ESLint: 1 new problem in a.ts\na.ts:2:5 r m')
})

const deps = (current, baseline) => ({
	read: () => 'current',
	lint: (_root, _relative, text) => (text === 'current' ? current : baseline),
	committed: () => 'committed'
})

test('run is silent for files it does not lint, without touching ESLint', () => {
	const boom = () => assert.fail('must not lint')
	assert.deepEqual(run({ tool_input: { file_path: '/repo/README.md' } }, root, { lint: boom, committed: boom, read: boom }), { exitCode: 0, stderr: '' })
	assert.deepEqual(run({}, root, { lint: boom, committed: boom, read: boom }), { exitCode: 0, stderr: '' })
})

test('run is silent when the file passes, and does not even look at HEAD', () => {
	const result = run({ tool_input: { file_path: '/repo/src/a.ts' } }, root, { ...deps(lint('x'), lint('')), committed: () => assert.fail('no need for HEAD') })
	assert.deepEqual(result, { exitCode: 0, stderr: '' })
})

test('run is silent when every problem already existed in HEAD', () => {
	const legacy = problem(1, 'any', 'no any')
	assert.deepEqual(run({ tool_input: { file_path: 'src/a.ts' } }, root, deps(lint('x\ny', legacy), lint('x\ny', legacy))), { exitCode: 0, stderr: '' })
})

test('run reports only the new problems with exit 2', () => {
	const legacy = problem(1, 'any', 'no any')
	const added = problem(2, 'semi', 'no semi', 7)
	const { exitCode, stderr } = run({ tool_input: { file_path: 'src/a.ts' } }, root, deps(lint('x\ny', legacy, added), lint('x\ny', legacy)))
	assert.equal(exitCode, 2)
	assert.equal(stderr, 'ESLint: 1 new problem in src/a.ts\nsrc/a.ts:2:7 semi no semi')
})

test('run treats a file missing from HEAD as all new', () => {
	const { exitCode, stderr } = run({ tool_input: { file_path: 'src/new.ts' } }, root, { ...deps(lint('x', problem(1)), lint('')), committed: () => null })
	assert.equal(exitCode, 2)
	assert.match(stderr, /1 new problem in src\/new\.ts/)
})

test('run is silent when the file no longer exists', () => {
	const read = () => {
		throw new Error('ENOENT')
	}
	assert.deepEqual(run({ tool_input: { file_path: 'src/gone.ts' } }, root, { read }), { exitCode: 0, stderr: '' })
})

test('run separates tooling failures (exit 1) from code problems', () => {
	const broken = () => {
		throw new Error('spawn eslint ENOENT\nstack…')
	}
	const { exitCode, stderr } = run({ tool_input: { file_path: 'src/a.ts' } }, root, { read: () => 'x', lint: broken })
	assert.equal(exitCode, 1)
	assert.equal(stderr, 'post-edit-eslint hook failed (not a code problem): spawn eslint ENOENT')
})

// The real script with the real ESLint config, through stdin, as Claude Code runs it.
const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const script = path.join(here, 'post-edit-eslint.mjs')

function runScript(file) {
	const input = JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: file } })
	return spawnSync('node', [script], { cwd: repoRoot, input, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: repoRoot } })
}

test('script: silent on a clean file, exit 2 with the new problem on a file with `any`', () => {
	const clean = path.join(here, 'zz-fixture-clean.ts')
	const dirty = path.join(here, 'zz-fixture-dirty.ts')
	try {
		writeFileSync(clean, 'export const a: number = 1\n')
		writeFileSync(dirty, 'export const a: any = 1\n')
		const ok = runScript(clean)
		assert.deepEqual([ok.status, ok.stdout, ok.stderr], [0, '', ''])
		const bad = runScript(dirty)
		assert.equal(bad.status, 2)
		assert.equal(bad.stdout, '')
		assert.match(bad.stderr, /^ESLint: 1 new problem in qa\/hooks\/zz-fixture-dirty\.ts\nqa\/hooks\/zz-fixture-dirty\.ts:1:\d+ @typescript-eslint\/no-explicit-any /)
	} finally {
		rmSync(clean, { force: true })
		rmSync(dirty, { force: true })
	}
})

test('script: silent when stdin is not a hook payload', () => {
	const result = spawnSync('node', [script], { cwd: repoRoot, input: 'not json', encoding: 'utf8' })
	assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', ''])
})
