// Stop hook: the agent may not finish while format:check, qa:eslint, typecheck or test fail.
//
// - Silent (exit 0, no output) when everything passes, when the working tree is clean, or when the tree is
//   byte-identical to the last one that passed (a conversational turn must not cost a full test run).
// - The four checks run in parallel; only the ones that fail are reported, clipped, with exit 2
//   (Claude Code shows stderr to the agent and keeps the conversation going).
// - Bounded: after MAX_ATTEMPTS blocks for the same prompt the gate lets the agent stop and escalates to the human
//   (systemMessage in the terminal + a desktop notification), so an unfixable failure never becomes an endless loop.
// - A tooling failure (the command cannot even start) is not blamed on the code: it escalates straight away.
//
// `pnpm qa:eslint` rewrites qa/eslint-baseline.json locally when a count goes down; that is the ratchet's normal behavior.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanLines, clip, readHookInput, resolveRoot } from './hook-lib.mjs'

export const MAX_ATTEMPTS = 3
const CHECK_TIMEOUT_MS = 240_000
const TOTAL_CHARS = 4000
const MAX_LINES_PER_CHECK = 20

export const CHECKS = [
	{ name: 'format:check', command: 'pnpm', args: ['format:check'] },
	{ name: 'qa:eslint', command: 'pnpm', args: ['qa:eslint'] },
	{ name: 'typecheck', command: 'pnpm', args: ['typecheck'] },
	{ name: 'test', command: 'pnpm', args: ['test'] }
]

/** Runs one check; resolves (never rejects) with its exit code and merged output. */
export function runCheck({ name, command, args }, root, timeoutMs = CHECK_TIMEOUT_MS) {
	return new Promise((resolve) => {
		let output = ''
		let timedOut = false
		const child = spawn(command, args, { cwd: root, detached: true, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
		const timer = setTimeout(() => {
			timedOut = true
			try {
				process.kill(-child.pid, 'SIGKILL') // the whole group: pnpm spawns the real tool
			} catch {
				child.kill('SIGKILL')
			}
		}, timeoutMs)
		child.stdout.on('data', (chunk) => (output += chunk))
		child.stderr.on('data', (chunk) => (output += chunk))
		child.on('error', (error) => {
			clearTimeout(timer)
			resolve({ name, code: null, output, timedOut, spawnError: error.message })
		})
		child.on('close', (code) => {
			clearTimeout(timer)
			resolve({ name, code: timedOut ? null : code, output, timedOut, spawnError: null })
		})
	})
}

// pnpm echoes the script it runs ("> pkg@1.0.0 test /path") and ends with ELIFECYCLE: noise for the agent
const PNPM_NOISE = [/^>\s/, /^\s*ELIFECYCLE\b/, /^\s*⎯+/]
const VITEST_NOISE = [/^\s*(Start at|Duration)\b/]

/** The lines of a failing check worth showing the agent. */
export function relevantLines(result, limits) {
	let lines = cleanLines(result.output)
	if (result.name === 'test') {
		// vitest prints every test's console output first and the failures last, under "Failed Tests"
		const failed = lines.findIndex((line) => /Failed (Tests|Suites)/.test(line))
		lines = failed === -1 ? lines.filter((line) => !/^\s*[✓√]/.test(line)) : lines.slice(failed + 1)
	}
	return clip(
		lines.filter((line) => ![...PNPM_NOISE, ...VITEST_NOISE].some((noise) => noise.test(line))),
		limits
	)
}

export function formatFailures(failures, attempt, maxAttempts) {
	const limits = { maxLines: MAX_LINES_PER_CHECK, maxChars: Math.floor(TOTAL_CHARS / failures.length) }
	const head = `Stop blocked (attempt ${attempt}/${maxAttempts}): ${failures.length} check${failures.length === 1 ? '' : 's'} failing. Fix the code; do not edit the ESLint baseline, the config or the tests to get around them.`
	const last = attempt >= maxAttempts ? ['Last attempt: if you cannot fix it, stop and tell the human exactly what fails and why.'] : []
	const blocks = failures.map((failure) => {
		const why = failure.timedOut ? 'timed out' : `exit ${failure.code}`
		return [`✗ ${failure.name} (${why})`, ...relevantLines(failure, limits).map((line) => `  ${line}`)].join('\n')
	})
	return [head, ...last, ...blocks].join('\n')
}

/** Hash of everything that differs from HEAD (tracked diff + untracked files). null: clean tree. */
export function treeFingerprint(root) {
	const git = (args, encoding = 'utf8') => spawnSync('git', args, { cwd: root, encoding, maxBuffer: 256 * 1024 * 1024 })
	const status = git(['status', '--porcelain', '-uall'])
	if (status.status !== 0) return `unknown-${Date.now()}` // not a git repo: never skip
	if (status.stdout.trim() === '') return null
	const hash = createHash('sha1')
	hash.update(git(['rev-parse', 'HEAD']).stdout ?? '')
	hash.update(git(['diff', 'HEAD'], 'buffer').stdout)
	const untracked = git(['ls-files', '-o', '--exclude-standard', '-z']).stdout.split('\0').filter(Boolean).sort()
	for (const file of untracked) {
		hash.update(file)
		try {
			hash.update(readFileSync(path.join(root, file)))
		} catch {
			// unreadable or vanished: the name alone still changes the hash
		}
	}
	return hash.digest('hex')
}

function stateFile(stateDir, root) {
	return path.join(stateDir, `${createHash('sha1').update(root).digest('hex').slice(0, 12)}.json`)
}

function readState(file) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'))
	} catch {
		return {}
	}
}

function writeState(file, state) {
	try {
		mkdirSync(path.dirname(file), { recursive: true })
		writeFileSync(file, JSON.stringify(state))
	} catch {
		// the cache is an optimization: without it every stop just runs the checks
	}
}

/** Best-effort desktop notification (macOS). The terminal systemMessage is the guaranteed channel. */
export function desktopNotify({ title, message }) {
	if (process.platform !== 'darwin') return
	const escape = (text) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
	spawnSync('osascript', ['-e', `display notification "${escape(message)}" with title "${escape(title)}" sound name "Basso"`], { stdio: 'ignore' })
}

const escalation = (message) => ({ exitCode: 0, stdout: JSON.stringify({ systemMessage: message }), stderr: '' })

/** The whole hook as a function: returns what to print and the exit code. */
export async function runGate(input, root, options = {}) {
	const {
		checks = CHECKS,
		stateDir = path.join(tmpdir(), 'pokedex-e2e-stop-gate'),
		maxAttempts = MAX_ATTEMPTS,
		fingerprint = treeFingerprint,
		notify = desktopNotify,
		timeoutMs = CHECK_TIMEOUT_MS
	} = options
	const file = stateFile(stateDir, root)
	const state = readState(file)

	const before = fingerprint(root)
	if (before === null || before === state.passed) return { exitCode: 0, stdout: '', stderr: '' }

	const results = await Promise.all(checks.map((check) => runCheck(check, root, timeoutMs)))
	const failures = results.filter((result) => result.code !== 0)

	if (failures.length === 0) {
		// fingerprint AFTER the run: qa:eslint may have lowered the baseline file
		writeState(file, { passed: fingerprint(root), attempts: null })
		return { exitCode: 0, stdout: '', stderr: '' }
	}

	const broken = failures.filter((failure) => failure.spawnError)
	if (broken.length > 0) {
		const message = `Stop gate could not run ${broken.map((failure) => `${failure.name} (${failure.spawnError})`).join(', ')}. This is a tooling problem, not a code one: check that dependencies are installed (pnpm install).`
		notify({ title: 'pokedex-e2e: stop gate', message })
		return escalation(`⚠ ${message}`)
	}

	const key = input?.prompt_id ?? input?.session_id ?? 'unknown'
	const used = state.attempts?.key === key ? state.attempts.count : 0
	if (used >= maxAttempts) {
		writeState(file, { passed: null, attempts: null }) // a human-guided next turn gets a fresh budget
		const names = failures.map((failure) => failure.name).join(', ')
		const commands = failures.map((failure) => `pnpm ${failure.name}`).join(', ')
		const message = `The agent could not fix ${names} after ${maxAttempts} attempts and was allowed to stop. A human needs to look: run ${commands} in ${path.basename(root)}.`
		notify({ title: 'pokedex-e2e: needs a human', message: `${names} still failing after ${maxAttempts} attempts` })
		return escalation(`⚠ ${message}`)
	}
	writeState(file, { passed: null, attempts: { key, count: used + 1 } })
	return { exitCode: 2, stdout: '', stderr: formatFailures(failures, used + 1, maxAttempts) }
}

async function main() {
	const input = readHookInput()
	const { exitCode, stdout, stderr } = await runGate(input, resolveRoot(input), { stateDir: process.env.STOP_GATE_STATE_DIR })
	if (stdout) process.stdout.write(stdout + '\n')
	if (stderr) process.stderr.write(stderr + '\n')
	process.exit(exitCode)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
