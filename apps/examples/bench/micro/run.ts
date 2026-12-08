import { execFileSync } from 'node:child_process'
import { log, table } from 'node:console'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Session } from 'node:inspector/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { runInContext } from 'node:vm'
import { build } from 'vite'
import { machineId } from '../machine'
import { measureMemory } from './memory'
import { memoryRows, parseReport, rows, type MicroReport } from './report'

type Benchmarks = typeof import('./cases')
const { JSDOM } = createRequire(import.meta.url)('jsdom')

const root = path.resolve(import.meta.dirname, '../../../..')
const usage = `pnpm bench [--filter TEXT] [--quick] [--repeat N] [--time-only]
pnpm bench --compare reference.json candidate.json`

function printMemory(report: MicroReport, reference?: MicroReport) {
	const results = memoryRows(report, reference)
	if (!results.length) return
	log('Estimated JS allocations and post-GC heap change. Sampling can miss small allocations.')
	table(results)
}

async function runMemoryPass(
	micro: Benchmarks,
	report: MicroReport,
	checkErrors: () => Promise<void>
) {
	const session = new Session()
	session.connect()
	try {
		await session.post('HeapProfiler.enable')
		for (const [name, result] of Object.entries(report.cases)) {
			log(name)
			try {
				result.memory = await measureMemory(
					micro,
					session,
					name,
					result.operationsPerSample,
					result.nsPerOperation.length
				)
				await checkErrors()
			} catch (cause) {
				throw Error('Memory benchmark failed: ' + name, { cause })
			}
		}
	} finally {
		session.disconnect()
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
		if (!!reference.environment.node !== !!current.environment.node)
			throw Error('Compare reports from the same runtime (Node or Chrome).')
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
	const dom = new JSDOM('<!doctype html><body></body>', {
		url: 'http://localhost/',
		pretendToBeVisual: true,
		runScripts: 'outside-only',
	})
	try {
		// jsdom reports uncaught listener and timer exceptions without throwing them to the caller.
		let failure: Error | undefined
		dom.virtualConsole.on('jsdomError', (error: Error & { type: string }) => {
			if (error.type === 'unhandled-exception') failure ??= error
		})
		async function checkErrors() {
			await setImmediate()
			if (failure) throw Error('Uncaught error in the SDK benchmark', { cause: failure })
		}
		dom.window.structuredClone = globalThis.structuredClone
		const micro: Benchmarks = runInContext(
			result.output[0].code + '\nmicro',
			dom.getInternalVMContext()
		)
		const filter = values.filter?.toLowerCase() ?? ''
		const names = micro.names.filter((name) => name.toLowerCase().includes(filter))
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
				cpu: os.cpus()[0].model,
				os: [os.platform(), os.release(), os.arch()].join(' '),
				node: process.versions.node,
			},
			cases: {},
		}
		for (const name of names) {
			log(name)
			try {
				report.cases[name] = micro.run(name, repeat)
				await checkErrors()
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
			await runMemoryPass(micro, report, checkErrors)
			writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
			printMemory(report)
		}
		execFileSync('pnpm', ['--config.verifyDepsBeforeRun=false', 'bench:feed', file], {
			cwd: root,
			stdio: 'inherit',
		})
		log('Results', file)
	} finally {
		dom.window.close()
	}
}

main().catch((error) => {
	console.error(error)
	process.exitCode = 1
})
