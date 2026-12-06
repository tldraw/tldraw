import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Connect, Plugin } from 'vite'

export const perfDataPattern = '^/perf/data/(history|micro|runs/[a-f0-9]{64})\\.json$'
export const perfCdn = 'https://cdn.tldraw.com/perf/v1/'

export function perfDataPlugin(): Plugin {
	const data = new RegExp(perfDataPattern)
	const middleware: Connect.NextHandleFunction = (req, res, next) => {
		const [pathname] = (req.url ?? '').split('?')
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
		name: 'perf-data',
		configureServer(server) {
			server.middlewares.use(middleware)
		},
		configurePreviewServer(server) {
			server.middlewares.use(middleware)
		},
	}
}
