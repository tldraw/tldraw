import { execFileSync } from 'node:child_process'
import { log } from 'node:console'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

interface Workspace {
	path: string
}

// Follow the SDK's runtime dependencies so a store change counts, but a dotcom
// deploy or an unrelated lockfile update doesn't trigger a new measurement.
const packages: Workspace[] = JSON.parse(
	execFileSync(
		'pnpm',
		[
			'--filter-prod',
			'tldraw...',
			'--filter-prod',
			'@tldraw/mermaid...',
			'--filter-prod',
			'@tldraw/sync...',
			'list',
			'--prod',
			'--depth',
			'Infinity',
			'--json',
		],
		{ encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
	)
)
if (!packages.length) throw Error('No benchmark dependencies found')

const inputs = [
	...packages.flatMap(({ path }) => {
		const dir = relative(process.cwd(), path)
		return [dir + '/src', dir + '/package.json', dir + '/*.css']
	}),
	'assets',
	'packages/assets/urls.js',
	'packages/assets/utils.js',
	'apps/examples/bench',
	'apps/examples/e2e/fixtures/heavy-board-generator.ts',
	'apps/examples/src/misc/end-to-end.tsx',
	'apps/examples/src/misc/EndToEndApi.tsx',
	'apps/examples/src/misc/mermaidReadability.ts',
	'apps/examples/src/index.html',
	'apps/examples/src/index.tsx',
	'apps/examples/src/styles.css',
	'apps/examples/vite.config.ts',
	':(exclude)**/src/test/**',
	':(exclude)**/*.test.*',
	':(exclude)**/__snapshots__/**',
	':(exclude)**/*.md',
]
const files = execFileSync('git', ['ls-files', '--stage', '--', ...inputs], {
	maxBuffer: 16 * 1024 * 1024,
})
const hash = createHash('sha256').update(files).update(JSON.stringify(packages))
for (const name of ['react', 'react-dom', 'vite', '@playwright/test']) {
	hash.update(readFileSync('apps/examples/node_modules/' + name + '/package.json'))
}
log(hash.digest('hex'))
