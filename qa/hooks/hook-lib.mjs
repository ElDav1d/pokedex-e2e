// Shared helpers for the Claude Code hooks in this folder.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// Built from the character code: a literal ESC in a regex trips no-control-regex, and inline disables are off in this repo
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g')

export const stripAnsi = (text) => text.replace(ANSI, '')

/** Non-blank lines, ANSI removed, trimmed at the end. */
export function cleanLines(text) {
	return stripAnsi(text)
		.split('\n')
		.map((line) => line.trimEnd())
		.filter((line) => line.trim() !== '')
}

/** Keeps the first `maxLines` lines and at most `maxChars` characters; says how many lines were left out. */
export function clip(lines, { maxLines, maxChars }) {
	const kept = []
	let chars = 0
	for (const line of lines) {
		if (kept.length >= maxLines || chars + line.length > maxChars) break
		kept.push(line)
		chars += line.length + 1
	}
	const omitted = lines.length - kept.length
	return omitted > 0 ? [...kept, `… +${omitted} more line${omitted === 1 ? '' : 's'}`] : kept
}

/** The JSON a hook receives on stdin. An empty or invalid payload gives {}. */
export function readHookInput(fd = 0) {
	try {
		return JSON.parse(readFileSync(fd, 'utf8'))
	} catch {
		return {}
	}
}

/**
 * The checkout the session is working in. CLAUDE_PROJECT_DIR always names the ORIGINAL project, even in a
 * worktree session, so the root is the git top-level of the hook's `cwd`, falling back to CLAUDE_PROJECT_DIR.
 */
export function resolveRoot(input, env = process.env) {
	if (typeof input?.cwd === 'string' && input.cwd !== '') {
		try {
			return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: input.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
		} catch {
			// not inside a git checkout (or cwd is gone): use the project dir
		}
	}
	return env.CLAUDE_PROJECT_DIR ?? process.cwd()
}
