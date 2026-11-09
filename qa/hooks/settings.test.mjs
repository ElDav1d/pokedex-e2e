import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const settings = JSON.parse(readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'))
const commandsOf = (event) => (settings.hooks?.[event] ?? []).flatMap((group) => group.hooks.map((hook) => ({ matcher: group.matcher, ...hook })))

function scriptOf(command) {
	const match = /\$\{?CLAUDE_PROJECT_DIR\}?\/(\S+\.mjs)/.exec(command)
	assert.ok(match, `no hook script found in: ${command}`)
	return match[1]
}

test('PostToolUse runs the ESLint hook on Edit, Write and MultiEdit', () => {
	const [hook, ...rest] = commandsOf('PostToolUse')
	assert.equal(rest.length, 0)
	assert.equal(hook.type, 'command')
	assert.equal(hook.matcher, 'Edit|Write|MultiEdit')
	assert.equal(scriptOf(hook.command), 'qa/hooks/post-edit-eslint.mjs')
	assert.ok(existsSync(path.join(root, 'qa/hooks/post-edit-eslint.mjs')))
})

test('Stop runs the gate with a timeout longer than its checks', () => {
	const [hook, ...rest] = commandsOf('Stop')
	assert.equal(rest.length, 0)
	assert.equal(hook.type, 'command')
	assert.equal(scriptOf(hook.command), 'qa/hooks/stop-gate.mjs')
	assert.ok(existsSync(path.join(root, 'qa/hooks/stop-gate.mjs')))
	assert.ok(hook.timeout >= 300, 'the Stop timeout must outlast the 240 s per-check limit')
})
