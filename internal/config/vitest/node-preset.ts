import path from 'path'
import { defineConfig } from 'vitest/config'

const svgTransform = {
	name: 'svg-transform',
	transform(_code: string, id: string) {
		if (id.endsWith('.svg')) {
			return {
				code: 'export default {};',
				map: null,
			}
		}
		return undefined
	},
}

export default defineConfig({
	plugins: [svgTransform],
	test: {
		globals: true,
		environment: 'jsdom',
		// Persist transformed modules to node_modules/.vitest-cache so reruns skip re-transforming.
		// Only helps a warm cache: a cold run (fresh clone, cleared node_modules) pays full price.
		fsModuleCache: true,
		// Worker threads start much faster than forked processes. Projects needing real process
		// isolation (e.g. sync-worker, which passes node flags via execArgv) override this.
		pool: 'threads',
		// pnpm can link vitest-canvas-mock to a different copy of vitest than the one running the
		// tests, and a second copy breaks every snapshot assertion. Inlining it makes its vitest
		// import resolve to the running copy.
		server: { deps: { inline: ['vitest-canvas-mock'] } },
		setupFiles: [path.resolve(__dirname, './setup.ts')],
		include: ['src/**/*.{test,spec}.{js,ts,jsx,tsx}'],
		exclude: [
			'**/test/__fixtures__/**',
			'**/node_modules/**',
			'**/dist/**',
			'**/.tsbuild/**',
			'**/.tsbuild-dev/**',
			'**/.tsbuild-pub/**',
		],
		coverage: {
			include: ['src/**/*.{ts,tsx}'],
			exclude: ['**/*.test.*', '**/*.spec.*', '**/test/**', '**/__tests__/**'],
		},
	},
	resolve: {
		alias: {
			'~': path.resolve(process.cwd(), 'src'),
		},
	},
	ssr: {
		noExternal: ['@tiptap/react'],
	},
})
