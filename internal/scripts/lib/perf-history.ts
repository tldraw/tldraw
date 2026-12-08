import { createHash } from 'node:crypto'
import { memorySamples, stats, type MicroReport } from '../../../apps/examples/bench/micro/report'
import {
	caseKey,
	type MicroDetails,
	type MicroRun,
	type BenchmarkRun,
	metrics,
	parseHistory,
	benchmarkCases,
	type Details,
	type History,
	type Metric,
	type Run,
	type Values,
	type Workload,
} from '../../shared/perf'

interface Metadata {
	version: number
	revision: string
	historicalCommitDate?: string
	dirty: string | boolean
	environment: {
		machineId?: string
		cores?: number
		memory?: number
		cpu: string
		chrome?: string
		node?: string
		os: string
		viewport?: string
	}
}
interface Report extends Metadata {
	environment: Metadata['environment'] & { chrome: string }
	cases: {
		scenario: Workload
		size: number
		minimap: boolean
		samples: { metrics: Record<string, number> }[]
	}[]
}

function median(values: number[]) {
	if (!values.length || !values.every(Number.isFinite))
		throw Error('Missing or invalid measurements')
	const sorted = values.slice().sort((a, b) => a - b)
	const mid = Math.floor(sorted.length / 2)
	return Number(((sorted[mid] + sorted[Math.ceil(sorted.length / 2) - 1]) / 2).toFixed(3))
}

// Only these numeric measurements can leave the runner. Raw editor events may include URLs.
function select(read: (key: Metric) => number): Values {
	return Object.fromEntries((Object.keys(metrics) as Metric[]).map((k) => [k, read(k)])) as Values
}

function metadata(report: Metadata, date: string) {
	const { machineId, cores, memory, cpu, chrome, os, viewport } = report.environment
	return {
		date: new Date(date).toISOString(),
		revision: report.revision,
		historicalCommitDate:
			report.historicalCommitDate && new Date(report.historicalCommitDate).toISOString(),
		machine: cpu,
		machineId,
		cores,
		memory,
		os,
		// Older v1 dashboard clients require a Chrome string even for Node runs.
		chrome: report.environment.node ? '' : chrome!,
		node: report.environment.node,
		viewport: viewport ?? 'Unknown',
	}
}

export function normalizeMicro(report: MicroReport) {
	const repetitions = Object.values(report.cases)[0].nsPerOperation.length
	const operations: MicroRun['operations'] = Object.create(null)
	const details: MicroDetails = Object.create(null)
	for (const [name, result] of Object.entries(report.cases)) {
		const time = result.nsPerOperation
		const memory = memorySamples(result)
		if (time.length !== repetitions || (memory && memory.heap.length !== repetitions))
			throw Error('Inconsistent sample counts')
		details[name] = { time, ...memory }
		operations[name] = {
			operationsPerSample: result.operationsPerSample,
			memoryOperationsPerSample: result.memory?.operationsPerSample,
			time: stats(time),
			...(memory && { allocated: stats(memory.allocated), heap: stats(memory.heap) }),
		}
	}
	const data = {
		...metadata(report, report.measuredAt),
		localChanges: report.dirty,
		repetitions,
		operations,
	}
	const id = createHash('sha256')
		.update(JSON.stringify([data, details]))
		.digest('hex')
	const run = { id, ...data }
	parseHistory({ version: 1, runs: [run] }, 'sdk.json')
	return { run, details }
}

export function normalize(report: Report, date: string) {
	if (!report.environment.chrome || report.environment.node !== undefined)
		throw Error('Expected a Chrome version for canvas benchmarks')
	const repetitions = report.cases[0]?.samples.length
	if (report.version !== 1 || repetitions < 5 || report.cases.length !== benchmarkCases.length)
		throw Error('Expected a full benchmark matrix with at least five repetitions')
	const details: Details = {}
	const results: Run['results'] = {}
	const budgets: number[] = []
	for (const c of report.cases) {
		const key = caseKey(c.scenario, c.size, c.minimap)
		if (c.samples.length !== repetitions) throw Error('Inconsistent sample counts')
		details[key] = c.samples.map(({ metrics: m }) => {
			if (!(m.budgetMs > 0 && m.updates > 0 && m.cpuMs > 0)) throw Error('Invalid benchmark sample')
			budgets.push(m.budgetMs)
			return select((k) => Number(m[k].toFixed(3)))
		})
		results[key] = select((k) => median(c.samples.map((s) => s.metrics[k])))
	}
	// The feed accepts older runs without resize and rotate, so check new runs here.
	if (!benchmarkCases.every(({ key }) => key in results)) throw Error('Missing benchmark cases')
	const data = {
		...metadata(report, date),
		budget: median(budgets),
		repetitions,
		results,
	}
	const id = createHash('sha256')
		.update(JSON.stringify([data, details]))
		.digest('hex')
	const run = { id, ...data }
	parseHistory({ version: 1, runs: [run] })
	return { run, details }
}

export function append<T extends BenchmarkRun>(history: History<T>, run: T): History<T> {
	return {
		version: 1,
		runs: [...history.runs.filter((r) => r.id !== run.id), run].sort((a, b) =>
			a.date.localeCompare(b.date)
		),
	}
}
