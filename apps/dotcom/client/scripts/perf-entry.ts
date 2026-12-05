import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Connect, Plugin } from 'vite'

export const perfDataPattern = '^/perf/data/(history|runs/[a-f0-9]{64})\\.json$'
export const perfCdn = 'https://cdn.tldraw.com/perf/v1/'

// Only the sanitized feed is visible in development. Never serve raw .bench reports or profiles.
export function perfEntryPlugin(): Plugin {
	const data = new RegExp(perfDataPattern)
	const middleware: Connect.NextHandleFunction = (req, res, next) => {
		const [pathname] = (req.url ?? '').split('?')
		if (/^\/perf\/?$/.test(pathname)) req.url = '/perf.html'
		const match = data.exec(pathname)
		if (!match) return next()
		const key = match[1] + '.json'
		const file = fileURLToPath(new URL('../../../../.bench/public/' + key, import.meta.url))
		readFile(file).then(
			(body) => {
				res.setHeader('Content-Type', 'application/json')
				res.setHeader('Cache-Control', 'no-cache')
				res.end(body)
			},
			(error) => {
				if (error.code !== 'ENOENT') return next(error)
				res.writeHead(302, { Location: perfCdn + key, 'Cache-Control': 'no-store' })
				res.end()
			}
		)
	}
	return {
		name: 'perf-entry',
		// Adding another HTML input to the editor build changes shared chunks and preloads.
		// Compile the dashboard independently into the same deployment.
		async writeBundle(options, bundle) {
			if (!options.dir) return
			for (const item of Object.values(bundle)) {
				if (
					item.type === 'chunk' &&
					item.moduleIds.some(
						(id) =>
							id.includes('/apps/dotcom/client/src/perf/') ||
							id.endsWith('/internal/shared/perf.ts')
					)
				)
					throw Error('Dashboard code entered the editor build')
			}
			const { build } = await import('vite')
			await build({
				configFile: false,
				publicDir: false,
				logLevel: 'error',
				build: {
					outDir: options.dir,
					emptyOutDir: false,
					modulePreload: false,
					rollupOptions: { input: fileURLToPath(new URL('../perf.html', import.meta.url)) },
				},
			})
		},
		configureServer(server) {
			server.middlewares.use(middleware)
		},
		configurePreviewServer(server) {
			server.middlewares.use(middleware)
		},
	}
}
