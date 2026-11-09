// PostToolUse hook (Edit|Write|MultiEdit): ESLint on the file the agent just edited.
//
// - Silent (exit 0, no output) when the file is not lintable or the edit added no problems.
// - Only problems the edit ADDED are reported: the file's problems in its committed version (HEAD)
//   are the baseline, so legacy debt that the ratchet already tracks never reaches the agent.
//   A file that is not in HEAD yet (new file) has an empty baseline, like the ratchet's "a new file must have none".
// - Exit 2 + stderr when there are new problems: Claude Code shows stderr to the agent (the edit already happened).
// - Exit 1 + stderr when the tooling itself fails (a non-blocking error shown to the human, never blamed on the code).
//
// The authority is still `pnpm qa:eslint` (Stop hook and CI); this is the fast, narrow version of the same sensor.
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clip, readHookInput, resolveRoot } from './hook-lib.mjs'

const EXTENSIONS = new Set(['.ts', '.tsx', '.mjs'])
const SKIPPED_DIRS = ['.claude', 'node_modules']
const LIMITS = { maxLines: 12, maxChars: 1500 }

// /tmp and /private/tmp (macOS) are the same place; compare real paths when both exist
function realOrSelf(p) {
	try {
		return realpathSync(p)
	} catch {
		return p
	}
}

/** Path relative to root if the file is one this hook lints, otherwise null. */
export function lintableRelativePath(filePath, root) {
	if (typeof filePath !== 'string' || filePath === '') return null
	const relative = path
		.relative(realOrSelf(root), realOrSelf(path.resolve(root, filePath)))
		.split(path.sep)
		.join('/')
	if (relative.startsWith('..') || path.isAbsolute(relative)) return null
	if (!EXTENSIONS.has(path.extname(relative))) return null
	if (SKIPPED_DIRS.some((dir) => relative === dir || relative.startsWith(`${dir}/`))) return null
	return relative
}

/** Identity of a problem that survives line shifts: rule, message and the text of its line. */
export function problemKey(message, text) {
	const line = text.split('\n')[message.line - 1] ?? ''
	return [message.ruleId ?? '', message.message, line.trim()].join('\u0000')
}

/** Problems of `current` that are not in `baseline`, matched as a multiset (two equal problems need two in the baseline). */
export function newProblems(current, baseline) {
	const remaining = new Map()
	for (const message of baseline.messages) {
		const key = problemKey(message, baseline.text)
		remaining.set(key, (remaining.get(key) ?? 0) + 1)
	}
	return current.messages.filter((message) => {
		const key = problemKey(message, current.text)
		const left = remaining.get(key) ?? 0
		if (left > 0) {
			remaining.set(key, left - 1)
			return false
		}
		return true
	})
}

export function formatProblems(relative, problems) {
	const lines = problems.map((p) => `${relative}:${p.line}:${p.column} ${p.ruleId ?? 'parse-error'} ${p.message}`)
	const header = `ESLint: ${problems.length} new problem${problems.length === 1 ? '' : 's'} in ${relative}`
	return [header, ...clip(lines, LIMITS)].join('\n')
}

/** ESLint messages for `text` as if it were the file `relative` (so the repo's config and ignores apply). */
function lintText(root, relative, text) {
	const eslint = path.join(root, 'node_modules', '.bin', 'eslint')
	const args = ['--stdin', '--stdin-filename', relative, '--format', 'json', '--no-warn-ignored']
	let stdout
	try {
		stdout = execFileSync(eslint, args, { cwd: root, input: text, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] })
	} catch (error) {
		// ESLint exits 1 when it finds problems; the JSON report is still on stdout.
		if (error.status === 1 && error.stdout) stdout = error.stdout
		else throw error
	}
	const [result] = JSON.parse(stdout)
	return { text, messages: result?.messages ?? [] }
}

function committedText(root, relative) {
	try {
		return execFileSync('git', ['show', `HEAD:${relative}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
	} catch {
		return null // not in HEAD (new file) or no commits yet
	}
}

/** The whole hook as a function: returns what to print and the exit code. */
export function run(input, root, { lint = lintText, committed = committedText, read = (p) => readFileSync(p, 'utf8') } = {}) {
	const relative = lintableRelativePath(input?.tool_input?.file_path, root)
	if (!relative) return { exitCode: 0, stderr: '' }
	let text
	try {
		text = read(path.resolve(root, relative))
	} catch {
		return { exitCode: 0, stderr: '' } // the file is gone (a Write that was undone, a rename)
	}
	try {
		const current = lint(root, relative, text)
		if (current.messages.length === 0) return { exitCode: 0, stderr: '' }
		const before = committed(root, relative)
		const baseline = before === null ? { text: '', messages: [] } : lint(root, relative, before)
		const added = newProblems(current, baseline)
		if (added.length === 0) return { exitCode: 0, stderr: '' }
		return { exitCode: 2, stderr: formatProblems(relative, added) }
	} catch (error) {
		return { exitCode: 1, stderr: `post-edit-eslint hook failed (not a code problem): ${error.message.split('\n')[0]}` }
	}
}

function main() {
	const input = readHookInput()
	const { exitCode, stderr } = run(input, resolveRoot(input))
	if (stderr) process.stderr.write(stderr + '\n')
	process.exit(exitCode)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
