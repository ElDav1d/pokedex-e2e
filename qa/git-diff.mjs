// What git says changed between a base and the working tree: shared by the migration guard and the ESLint ratchet,
// so both read renames the same way (one rule, one place).
import { execFileSync } from 'node:child_process'

export const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

/** Entries { status, path, oldPath? } from `git diff --name-status -z -M`. Copies and type changes read as add and modify. */
export function parseNameStatus(output) {
	const parts = output.split('\0').filter(Boolean)
	const entries = []
	for (let i = 0; i < parts.length; ) {
		const status = parts[i++][0]
		if (status === 'R') entries.push({ status, oldPath: parts[i++], path: parts[i++] })
		else if (status === 'C') {
			i++ // the source of a copy is not touched
			entries.push({ status: 'A', path: parts[i++] })
		} else entries.push({ status: status === 'T' ? 'M' : status, path: parts[i++] })
	}
	return entries
}

/**
 * Changes from `baseRef` to `headRef`, or to the working tree when `headRef` is omitted. The working tree only counts
 * tracked files: a rename made with a plain `mv` reads as a deletion until the new file is staged (`git mv`, `git add`).
 */
export function changedFiles(root, baseRef, headRef) {
	return parseNameStatus(git(root, ['diff', '--name-status', '-z', '-M', baseRef, ...(headRef ? [headRef] : [])]))
}

/** [old, new] pairs of the renames in a list of entries. */
export const renamePairs = (entries) => entries.filter(({ oldPath }) => oldPath).map(({ oldPath, path }) => [oldPath, path])
