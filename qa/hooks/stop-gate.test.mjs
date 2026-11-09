import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatFailures, MAX_ATTEMPTS, relevantLines, runCheck, runGate, treeFingerprint } from './stop-gate.mjs'

const tmp = () => mkdtempSync(path.join(tmpdir(), 'stop-gate-test-'))
const node = (name, code) => ({ name, command: process.execPath, args: ['-e', code] })
const passing = (name) => node(name, `console.log('${name} ok, lots of passing noise')`)
const failing = (name, text = `${name} broke`) => node(name, `console.error(${JSON.stringify(text)}); process.exit(1)`)
const dirty = () => 'abc123'

function harness(checks, overrides = {}) {
	const stateDir = tmp()
	const root = tmp()
	const notified = []
	const options = { checks, stateDir, fingerprint: dirty, notify: (n) => notified.push(n), ...overrides }
	return { notified, stateDir, root, gate: (input = { prompt_id: 'p1' }) => runGate(input, root, options) }
}

test('a clean working tree is silent and runs nothing', async () => {
	const { gate } = harness([failing('would-fail')], { fingerprint: () => null })
	assert.deepEqual(await gate(), { exitCode: 0, stdout: '', stderr: '' })
})

test('when everything passes the gate says nothing at all', async () => {
	const { gate, notified } = harness([passing('a'), passing('b')])
	assert.deepEqual(await gate(), { exitCode: 0, stdout: '', stderr: '' })
	assert.deepEqual(notified, [])
})

test('a tree identical to the last passing one is skipped without running the checks', async () => {
	const checks = [passing('a')]
	const { gate, stateDir, root } = harness(checks)
	await gate()
	const rerun = runGate({ prompt_id: 'p2' }, root, { checks: [failing('would-fail')], stateDir, fingerprint: dirty, notify: () => {} })
	assert.deepEqual(await rerun, { exitCode: 0, stdout: '', stderr: '' })
})

test('a changed tree is checked again after a pass', async () => {
	const stateDir = tmp()
	const root = tmp()
	const run = (fp, checks) => runGate({ prompt_id: 'p' }, root, { checks, stateDir, fingerprint: () => fp, notify: () => {} })
	await run('v1', [passing('a')])
	assert.equal((await run('v2', [failing('a')])).exitCode, 2)
})

test('only failing checks are reported, in the declared order, and passing output stays out', async () => {
	const { gate } = harness([passing('format:check'), failing('qa:eslint', 'src/a.ts 1 → 2 problems'), passing('typecheck'), failing('test', 'AssertionError: expected 1 to be 2')])
	const { exitCode, stdout, stderr } = await gate()
	assert.equal(exitCode, 2)
	assert.equal(stdout, '')
	assert.match(stderr, /^Stop blocked \(attempt 1\/3\): 2 checks failing\./)
	assert.match(stderr, /✗ qa:eslint \(exit 1\)\n {2}src\/a\.ts 1 → 2 problems\n✗ test \(exit 1\)\n {2}AssertionError: expected 1 to be 2$/)
	assert.doesNotMatch(stderr, /ok, lots of passing noise|format:check|typecheck/)
})

test('after MAX_ATTEMPTS blocks the agent may stop and the human is warned on both channels', async () => {
	const { gate, notified } = harness([failing('test', 'still red')])
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		const blocked = await gate()
		assert.equal(blocked.exitCode, 2)
		assert.match(blocked.stderr, new RegExp(`attempt ${attempt}/${MAX_ATTEMPTS}`))
	}
	const released = await gate()
	assert.equal(released.exitCode, 0)
	assert.equal(released.stderr, '')
	const { systemMessage } = JSON.parse(released.stdout)
	assert.match(systemMessage, /^⚠ The agent could not fix test after 3 attempts and was allowed to stop\. A human needs to look/)
	assert.equal(notified.length, 1)
	assert.match(notified[0].message, /test still failing after 3 attempts/)
})

test('the last blocked attempt tells the agent to hand the problem to the human', async () => {
	const { gate } = harness([failing('test')])
	await gate()
	await gate()
	assert.match((await gate()).stderr, /Last attempt: if you cannot fix it, stop and tell the human/)
})

test('a new prompt gets a fresh budget, and so does the turn after an escalation', async () => {
	const { gate } = harness([failing('test')])
	for (let i = 0; i < MAX_ATTEMPTS; i++) await gate({ prompt_id: 'one' })
	assert.match((await gate({ prompt_id: 'two' })).stderr, /attempt 1\/3/)
	for (let i = 1; i < MAX_ATTEMPTS; i++) await gate({ prompt_id: 'two' })
	assert.equal((await gate({ prompt_id: 'two' })).exitCode, 0) // escalated
	assert.match((await gate({ prompt_id: 'two' })).stderr, /attempt 1\/3/)
})

test('a check that cannot even start escalates at once instead of blaming the code', async () => {
	const { gate, notified } = harness([passing('a'), { name: 'typecheck', command: '/definitely/not/a/binary', args: [] }])
	const { exitCode, stdout, stderr } = await gate()
	assert.equal(exitCode, 0)
	assert.equal(stderr, '')
	assert.match(JSON.parse(stdout).systemMessage, /^⚠ Stop gate could not run typecheck \(.*ENOENT.*\)\. This is a tooling problem/)
	assert.equal(notified.length, 1)
})

test('a check that hangs is killed and reported as timed out', async () => {
	const { gate } = harness([node('test', 'setInterval(() => {}, 1000)')], { timeoutMs: 300 })
	const { exitCode, stderr } = await gate()
	assert.equal(exitCode, 2)
	assert.match(stderr, /✗ test \(timed out\)/)
})

test('runCheck merges stdout and stderr and reports the exit code', async () => {
	const result = await runCheck(node('x', "console.log('out'); console.error('err'); process.exit(3)"), process.cwd())
	assert.equal(result.code, 3)
	assert.match(result.output, /out/)
	assert.match(result.output, /err/)
})

test("relevantLines drops ANSI, blanks and vitest's passing lines for the test check", () => {
	const output = ['\u001b[32m ✓ src/a.test.ts (3 tests)\u001b[39m', '', ' FAIL src/b.test.ts > it works', 'AssertionError: expected 1 to be 2', '   ✓ nested pass'].join('\n')
	assert.deepEqual(relevantLines({ name: 'test', output }, { maxLines: 20, maxChars: 1000 }), [' FAIL src/b.test.ts > it works', 'AssertionError: expected 1 to be 2'])
	assert.equal(relevantLines({ name: 'format:check', output: '\u001b[31mbad\u001b[0m\n\n' }, { maxLines: 5, maxChars: 100 })[0], 'bad')
})

test("relevantLines drops pnpm's banner and ELIFECYCLE", () => {
	const output = ['', '> pokedex-e2e@1.0.0 typecheck /repo', '> tsc --noEmit', '', 'src/a.ts(2,14): error TS2322: nope', ' ELIFECYCLE  Command failed with exit code 2.'].join('\n')
	assert.deepEqual(relevantLines({ name: 'typecheck', output }, { maxLines: 20, maxChars: 1000 }), ['src/a.ts(2,14): error TS2322: nope'])
})

test('relevantLines keeps only the failures of vitest, not the console noise of passing tests', () => {
	const output = [
		' RUN  v3.2.4 /repo',
		'stderr | src/ok.test.ts > passes',
		'An update to TestComponent inside a test was not wrapped in act(...)',
		' ❯ src/bad.test.ts (1 test | 1 failed) 12ms',
		'⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯',
		' FAIL  src/bad.test.ts > seeded failure',
		'AssertionError: expected 1 to be 2 // Object.is equality',
		'⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯',
		' Test Files  1 failed | 51 passed (52)',
		'      Tests  1 failed | 240 passed (241)',
		'   Start at  09:55:57',
		'   Duration  11.55s (transform 1.63s)',
		' ELIFECYCLE  Test failed. See above for more details.'
	].join('\n')
	assert.deepEqual(relevantLines({ name: 'test', output }, { maxLines: 20, maxChars: 1000 }), [
		' FAIL  src/bad.test.ts > seeded failure',
		'AssertionError: expected 1 to be 2 // Object.is equality',
		' Test Files  1 failed | 51 passed (52)',
		'      Tests  1 failed | 240 passed (241)'
	])
})

test('formatFailures clips a flood of output and says how much was left out', () => {
	const output = Array.from({ length: 300 }, (_, i) => `error line ${i}`).join('\n')
	const text = formatFailures([{ name: 'typecheck', code: 2, output }], 1, 3)
	assert.ok(text.length < 1500, `length ${text.length}`)
	assert.match(text, /… \+\d+ more lines$/)
})

// A real repository for the fingerprint: it must tell "nothing changed" from "something changed".
function git(cwd, ...args) {
	const result = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' })
	assert.equal(result.status, 0, result.stderr)
}

test('treeFingerprint: clean tree is null, any change moves it, the same change gives the same hash', () => {
	const repo = tmp()
	git(repo, 'init', '-q')
	writeFileSync(path.join(repo, 'a.ts'), 'one\n')
	git(repo, 'add', '.')
	git(repo, 'commit', '-qm', 'init')
	assert.equal(treeFingerprint(repo), null)
	writeFileSync(path.join(repo, 'a.ts'), 'two\n')
	const modified = treeFingerprint(repo)
	assert.match(modified, /^[0-9a-f]{40}$/)
	assert.equal(treeFingerprint(repo), modified)
	writeFileSync(path.join(repo, 'new.ts'), 'x\n')
	const withUntracked = treeFingerprint(repo)
	assert.notEqual(withUntracked, modified)
	writeFileSync(path.join(repo, 'new.ts'), 'y\n')
	assert.notEqual(treeFingerprint(repo), withUntracked)
	rmSync(repo, { recursive: true, force: true })
})

test('treeFingerprint never skips outside a git repository', () => {
	const dir = tmp()
	assert.match(treeFingerprint(dir), /^unknown-/)
	rmSync(dir, { recursive: true, force: true })
})

// The real script, as Claude Code runs it, over a throwaway project whose four scripts are tiny node programs.
// It pins the same pnpm as the repo: newer pnpm versions may run `pnpm install` before a script, and four of them in parallel would race.
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'stop-gate.mjs')

function project(scripts) {
	const dir = tmp()
	writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', private: true, packageManager: 'pnpm@10.6.5', scripts }))
	git(dir, 'init', '-q')
	git(dir, 'add', '.')
	git(dir, 'commit', '-qm', 'init')
	mkdirSync(path.join(dir, 'src'))
	writeFileSync(path.join(dir, 'src', 'change.ts'), 'export {}\n') // dirty tree
	return dir
}

function runScript(dir, input = { prompt_id: 'p1' }) {
	return spawnSync('node', [script], {
		cwd: dir,
		input: JSON.stringify(input),
		encoding: 'utf8',
		env: { ...process.env, CLAUDE_PROJECT_DIR: dir, STOP_GATE_STATE_DIR: path.join(dir, '.state') }
	})
}

const ok = 'node -e "console.log(\'fine\')"'
const red = 'node -e "console.error(\'1 failed\'); process.exit(1)"'

test('script: silent exit 0 when the four package scripts pass', () => {
	const dir = project({ 'format:check': ok, 'qa:eslint': ok, typecheck: ok, test: ok })
	const result = runScript(dir)
	assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', ''])
	rmSync(dir, { recursive: true, force: true })
})

test('script: exit 2 with only the failing script on stderr', () => {
	const dir = project({ 'format:check': ok, 'qa:eslint': ok, typecheck: ok, test: red })
	const result = runScript(dir)
	assert.equal(result.status, 2)
	assert.equal(result.stdout, '')
	assert.match(result.stderr, /1 check failing/)
	assert.match(result.stderr, /✗ test \(exit 1\)/)
	assert.doesNotMatch(result.stderr, /format:check|qa:eslint|typecheck/)
	rmSync(dir, { recursive: true, force: true })
})
