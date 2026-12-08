import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from '../file'

const paths = ['packages/*/src/*.ts', 'packages/*/src/*.tsx']
const maxBuffer = 128 * 1024 * 1024

function sources(list: string) {
	return list.split('\0').filter((file) => file && !/\.(test|spec|d)\.tsx?$/.test(file))
}

export function workspaceFiles(ref?: string): Record<string, string> {
	if (!ref) {
		const files = execFileSync(
			'git',
			['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths],
			{ cwd: REPO_ROOT, encoding: 'utf8', maxBuffer }
		)
		return Object.fromEntries(
			sources(files)
				.filter((file) => existsSync(join(REPO_ROOT, file)))
				.map((file) => [file, readFileSync(join(REPO_ROOT, file), 'utf8')])
		)
	}

	// Read every dependency from the same tree. A helper-only change would
	// disappear from a comparison if both sides used the working copy.
	const tree = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{tree}'], {
		cwd: REPO_ROOT,
		encoding: 'utf8',
	}).trim()
	const listing = execFileSync('git', ['ls-tree', '-rz', tree, 'packages'], {
		cwd: REPO_ROOT,
		encoding: 'utf8',
		maxBuffer,
	})
	// Send object IDs so even filenames containing newlines work with older Git's batch protocol.
	const files = sources(listing).flatMap((entry) => {
		const tab = entry.indexOf('\t')
		const file = entry.slice(tab + 1)
		return /^packages\/[^/]+\/src\/.*\.tsx?$/.test(file)
			? [{ file, id: entry.slice(0, tab).split(' ')[2] }]
			: []
	})
	const blobs = execFileSync('git', ['cat-file', '--batch'], {
		cwd: REPO_ROOT,
		input: files.map(({ id }) => id + '\n').join(''),
		maxBuffer,
	})
	let offset = 0
	return Object.fromEntries(
		files.map(({ file }) => {
			const end = blobs.indexOf(10, offset)
			const header = blobs.toString('utf8', offset, end).match(/^\w+ blob (\d+)$/)
			if (!header) throw new Error('Could not read ' + file + ' at ' + ref)
			offset = end + 1 + Number(header[1])
			const content = blobs.toString('utf8', end + 1, offset)
			offset++
			return [file, content]
		})
	)
}
