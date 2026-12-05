import { createHash } from 'node:crypto'
import {
	caseKey,
	metrics,
	parseHistory,
	sizes,
	workloads,
	type Details,
	type History,
	type Metric,
	type Run,
	type Values,
	type Workload,
} from '../../shared/perf'

interface Report {
	version: number
	revision: string
	historicalCommitDate?: string
	dirty: string
	environment: {
		machineId?: string
		cores?: number
		memory?: number
		cpu: string
		chrome: string
		os: string
		viewport: string
	}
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

export function normalize(report: Report, date: string) {
	const { machineId, cores, memory, cpu, chrome, os, viewport } = report.environment
	const repetitions = report.cases[0]?.samples.length
	if (
		report.version !== 1 ||
		repetitions < 5 ||
		report.cases.length !== Object.keys(workloads).length * sizes.length * 2
	)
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
	const metadata = {
		date: new Date(date).toISOString(),
		revision: report.revision,
		historicalCommitDate:
			report.historicalCommitDate && new Date(report.historicalCommitDate).toISOString(),
		machine: cpu,
		machineId,
		cores,
		memory,
		chrome,
		os,
		viewport,
		budget: median(budgets),
		repetitions,
		results,
	}
	const id = createHash('sha256')
		.update(JSON.stringify([metadata, details]))
		.digest('hex')
	const run = { id, ...metadata }
	parseHistory({ version: 1, runs: [run] })
	return { run, details }
}

export function append(history: History, run: Run): History {
	return {
		version: 1,
		runs: [...history.runs.filter((r) => r.id !== run.id), run].sort((a, b) =>
			a.date.localeCompare(b.date)
		),
	}
}
