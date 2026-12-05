export const workloads = {
	pan: 'Pan',
	zoom: 'Zoom',
	drag: 'Drag one shape',
	'drag-many': 'Drag 100 shapes',
}

export const sizes = [100, 1000, 3500]
export const metrics = {
	p95: 'P95 frame time (ms)',
	p99: 'P99 frame time (ms)',
	p50: 'Median frame time (ms)',
	missedPct: 'Missed frames (%)',
	cpuMs: 'Main thread CPU (ms)',
	updates: 'Observed updates',
	fps: 'Frames per second',
	longFrames: 'Long animation frames',
	scriptMs: 'Script (ms)',
	layoutMs: 'Layout (ms)',
	styleMs: 'Style (ms)',
}

export type Metric = keyof typeof metrics
export type Workload = keyof typeof workloads
export type Values = Record<Metric, number>
export interface Run {
	id: string
	date: string
	historicalCommitDate?: string
	revision: string
	machine: string
	machineId?: string
	cores?: number
	memory?: number
	chrome: string
	os: string
	viewport: string
	budget: number
	repetitions: number
	results: Record<string, Values>
}

export interface History {
	version: 1
	runs: Run[]
}

export type Details = Record<string, Values[]>
export function caseKey(scenario: Workload, size: number, minimap: boolean) {
	return [scenario, size, minimap ? 'open' : 'closed'].join('-')
}

export const scenarios = Object.keys(workloads) as Workload[]
export const benchmarkCases = scenarios.flatMap((scenario) =>
	sizes.flatMap((size) =>
		[false, true].map((minimap) => ({
			scenario,
			size,
			minimap,
			key: caseKey(scenario, size, minimap),
		}))
	)
)
const metricNames = Object.keys(metrics) as Metric[]
function validValues(values: Values) {
	return values && metricNames.every((key) => Number.isFinite(values[key]))
}

export function parseDetails(value: unknown, repetitions: number): Details {
	const details = value as Details
	for (const { key } of benchmarkCases) {
		const samples = details?.[key]
		if (!Array.isArray(samples) || samples.length !== repetitions || !samples.every(validValues))
			throw Error('Invalid benchmark samples')
	}
	return details
}

export function parseHistory(value: unknown): History {
	const history = value as History
	if (history?.version !== 1 || !Array.isArray(history.runs))
		throw Error('Unsupported benchmark history')
	for (const r of history.runs) {
		if (
			!/^[a-f0-9]{64}$/.test(r.id) ||
			!/^[a-f0-9]{40}$/.test(r.revision) ||
			new Date(r.date).toISOString() !== r.date ||
			(r.historicalCommitDate !== undefined &&
				new Date(r.historicalCommitDate).toISOString() !== r.historicalCommitDate) ||
			(r.machineId !== undefined &&
				(typeof r.machineId !== 'string' || !/^[a-f0-9]{16}$/.test(r.machineId))) ||
			[r.cores, r.memory].some((v) => v !== undefined && (!Number.isSafeInteger(v) || v <= 0)) ||
			!Number.isFinite(r.budget) ||
			!Number.isInteger(r.repetitions) ||
			![r.machine, r.chrome, r.os, r.viewport].every((v) => typeof v === 'string')
		)
			throw Error('Invalid benchmark run')
		if (!benchmarkCases.every(({ key }) => validValues(r.results[key])))
			throw Error('Incomplete benchmark history')
	}
	return history
}
