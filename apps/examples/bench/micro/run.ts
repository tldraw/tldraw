import { execFileSync } from 'node:child_process'
import { log, table } from 'node:console'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Page } from '@playwright/test'
import { build } from 'vite'
import { machineId } from '../machine'
import { measureMemory } from './memory'
import { memoryRows, parseReport, rows, type MicroReport } from './report'

declare const micro: typeof import('./cases')

const root = path.resolve(import.meta.dirname, '../../../..')
const usage = `pnpm bench:micro [--filter TEXT] [--quick] [--repeat N] [--time-only]
pnpm bench:micro --compare reference.json candidate.json`

function printMemory(report: MicroReport, reference?: MicroReport) {
	const results = memoryRows(report, reference)
	if (!results.length) return
	log('Estimated JS allocations and post-GC heap change. Sampling can miss small allocations.')
	table(results)
}

async function runMemoryPass(page: Page, report: MicroReport, errors: string[]) {
	const session = await page.context().newCDPSession(page)
	try {
		await session.send('HeapProfiler.enable')
		for (const [name, result] of Object.entries(report.cases)) {
			log(name)
			try {
				result.memory = await measureMemory(
					page,
					session,
					name,
					result.operationsPerSample,
					result.nsPerOperation.length
				)
				if (errors.length) throw Error(errors.join(', '))
			} catch (cause) {
				throw Error('Memory benchmark failed: ' + name, { cause })
			}
		}
	} finally {
		await session.detach()
	}
}

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			filter: { type: 'string' },
			quick: { type: 'boolean' },
			'time-only': { type: 'boolean' },
			repeat: { type: 'string' },
			compare: { type: 'boolean' },
			help: { type: 'boolean' },
		},
	})
	if (values.help) return log(usage)
	if (values.compare) {
		if (positionals.length !== 2 || Object.keys(values).length !== 1) throw Error(usage)
		const [reference, current] = positionals.map((file) => parseReport(readFileSync(file, 'utf8')))
		if (JSON.stringify(reference.environment) !== JSON.stringify(current.environment))
			console.warn('Benchmark environments differ.')
		const label = (report: MicroReport) =>
			`${report.revision.slice(0, 12)}${report.dirty ? ' (dirty)' : ''} at ${report.measuredAt}`
		log(
			label(reference),
			'→',
			label(current),
			'(negative percentages mean less time or allocation)'
		)
		table(rows(current, reference))
		printMemory(current, reference)
		return
	}
	const repeat = Number(values.repeat ?? (values.quick ? 5 : 15))
	if (positionals.length || !Number.isSafeInteger(repeat) || repeat < 1) throw Error(usage)

	const bundle = await build({
		configFile: false,
		root: import.meta.dirname,
		logLevel: 'error',
		define: { 'process.env.NODE_ENV': '"production"' },
		build: {
			write: false,
			lib: { entry: path.join(import.meta.dirname, 'cases.ts'), name: 'micro', formats: ['iife'] },
		},
	})
	const result = Array.isArray(bundle) ? bundle[0] : bundle
	if (!('output' in result)) throw Error('Expected a benchmark bundle')
	const browser = await chromium.launch({ channel: 'chrome' })
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
		const errors: string[] = []
		page.on('pageerror', (error) => errors.push(error.message))
		// A secure, isolated origin gives Chrome a high resolution clock without a dev server.
		const url = 'http://localhost/'
		await page.route('**/*', (route) =>
			route.request().url() === url
				? route.fulfill({
						contentType: 'text/html',
						headers: {
							'Cross-Origin-Opener-Policy': 'same-origin',
							'Cross-Origin-Embedder-Policy': 'require-corp',
						},
						body: '<!doctype html><body></body>',
					})
				: route.abort()
		)
		await page.goto(url)
		await page.addScriptTag({ content: result.output[0].code })
		if (!(await page.evaluate(() => crossOriginIsolated))) throw Error('Expected an isolated page')
		const filter = values.filter?.toLowerCase() ?? ''
		const names = (await page.evaluate(() => micro.names)).filter((name) =>
			name.toLowerCase().includes(filter)
		)
		if (!names.length) throw Error('No microbenchmarks match ' + filter)
		const git = (...args: string[]) =>
			execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
		const report: MicroReport = {
			kind: 'micro',
			version: 1,
			measuredAt: new Date().toISOString(),
			revision: git('rev-parse', 'HEAD'),
			dirty: Boolean(git('status', '--porcelain')),
			environment: {
				machineId: machineId(),
				cores: os.cpus().length,
				memory: os.totalmem(),
				viewport: '1280x720',
				cpu: os.cpus()[0].model,
				os: [os.platform(), os.release(), os.arch()].join(' '),
				chrome: browser.version(),
			},
			cases: {},
		}
		for (const name of names) {
			log(name)
			try {
				report.cases[name] = await page.evaluate(({ name, repeat }) => micro.run(name, repeat), {
					name,
					repeat,
				})
				if (errors.length) throw Error(errors.join(', '))
			} catch (cause) {
				throw Error('Benchmark failed: ' + name, { cause })
			}
		}
		const dir = path.join(root, '.bench', report.measuredAt.replaceAll(':', '-'))
		mkdirSync(dir, { recursive: true })
		const file = path.join(dir, 'micro.json')
		writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
		table(rows(report))
		if (!values['time-only']) {
			log('Timings saved in', file)
			log('Profiling memory in a separate pass…')
			await runMemoryPass(page, report, errors)
			writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
			printMemory(report)
		}
		execFileSync('pnpm', ['--config.verifyDepsBeforeRun=false', 'bench:feed', file], {
			cwd: root,
			stdio: 'inherit',
		})
		log('Results', file)
	} finally {
		await browser.close()
	}
}

main().catch((error) => {
	console.error(error)
	process.exitCode = 1
})
