import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Connect, Plugin } from 'vite'
import {
	parseHistory,
	type BenchmarkRun,
	type History,
	type IndexFile,
} from '../../../../internal/shared/perf'

export const perfDataPattern = '^/perf/data/(history|sdk|micro|runs/[a-f0-9]{64})\\.json$'
export const perfCdn = 'https://cdn.tldraw.com/perf/v1/'

export async function includePublishedRuns(
	local: History<BenchmarkRun>,
	file: IndexFile = 'history.json'
): Promise<History<BenchmarkRun>> {
	try {
		// The SDK fetch wrapper needs window, which is unavailable in Vite's server.
		// eslint-disable-next-line no-restricted-globals
		const response = await fetch(perfCdn + file, { signal: AbortSignal.timeout(4000) })
		if (response.status === 404) return local
		if (!response.ok) throw Error('HTTP ' + response.status)
		const published = parseHistory(await response.json(), file)
		const runs = new Map([...published.runs, ...local.runs].map((run) => [run.id, run]))
		return { version: 1, runs: [...runs.values()].sort((a, b) => a.date.localeCompare(b.date)) }
	} catch (error) {
		console.warn('Published benchmarks unavailable. Showing local runs only.', error)
		return local
	}
}

export function perfDataPlugin(): Plugin {
	const data = new RegExp(perfDataPattern)
	const middleware: Connect.NextHandleFunction = (req, res, next) => {
		const [pathname] = (req.url ?? '').split('?')
		const match = data.exec(pathname)
		if (!match) return next()
		const key = match[1] + '.json'
		const file = fileURLToPath(new URL('../../../../.bench/public/' + key, import.meta.url))
		readFile(file, 'utf8')
			.then(async (body) => {
				if (key === 'history.json' || key === 'sdk.json') {
					body = JSON.stringify(
						await includePublishedRuns(parseHistory(JSON.parse(body), key), key)
					)
				}
				res.setHeader('Content-Type', 'application/json')
				res.setHeader('Cache-Control', 'no-cache')
				res.end(body)
			})
			.catch((error) => {
				if (error.code !== 'ENOENT') return next(error)
				res.writeHead(302, { Location: perfCdn + key, 'Cache-Control': 'no-store' })
				res.end()
			})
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
