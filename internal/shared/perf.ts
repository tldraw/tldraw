export const workloads = {
	pan: 'Pan',
	zoom: 'Zoom',
	drag: 'Drag one shape',
	'drag-many': 'Drag 100 shapes',
	resize: 'Resize one shape',
	'resize-many': 'Resize 100 shapes',
	rotate: 'Rotate one shape',
	'rotate-many': 'Rotate 100 shapes',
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
export const microMetrics = {
	time: 'Time',
	allocated: 'Allocated bytes',
	heap: 'Post-GC heap change',
}
export type MicroMetric = keyof typeof microMetrics
export interface Summary {
	value: number
	mad: number
}
export interface MicroValues<T> {
	time: T
	allocated?: T
	heap?: T
}
export type MicroDetails = Record<string, MicroValues<number[]>>
interface RunInfo {
	id: string
	date: string
	historicalCommitDate?: string
	revision: string
	machine: string
	machineId?: string
	cores?: number
	memory?: number
	chrome: string
	node?: string
	os: string
	viewport: string
	repetitions: number
}
export interface Run extends RunInfo {
	budget: number
	results: Record<string, Values>
}

export interface MicroRun extends RunInfo {
	localChanges: boolean
	operations: Record<
		string,
		MicroValues<Summary> & { operationsPerSample: number; memoryOperationsPerSample?: number }
	>
}
export type BenchmarkRun = Run | MicroRun
export interface History<T extends BenchmarkRun = Run> {
	version: 1
	runs: T[]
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
// Runs recorded before resize and rotate were added only measured these, so later cases are
// optional when reading the feed or a run's details.
const requiredScenarios: Workload[] = ['pan', 'zoom', 'drag', 'drag-many']
const isRequired = (c: { scenario: Workload }) => requiredScenarios.includes(c.scenario)
const metricNames = Object.keys(metrics) as Metric[]
function validValues(values: Values) {
	return values && metricNames.every((key) => Number.isFinite(values[key]))
}

export function parseDetails(value: unknown, repetitions: number): Details {
	const details = value as Details
	for (const c of benchmarkCases) {
		const samples = details?.[c.key]
		if (samples === undefined && !isRequired(c)) continue
		if (!Array.isArray(samples) || samples.length !== repetitions || !samples.every(validValues))
			throw Error('Invalid benchmark samples')
	}
	return details
}

export type IndexFile = 'history.json' | 'sdk.json'
export function parseHistory(value: unknown): History
export function parseHistory(value: unknown, file: IndexFile): History<BenchmarkRun>
export function parseHistory(
	value: unknown,
	file: IndexFile = 'history.json'
): History<BenchmarkRun> {
	const history = value as History<BenchmarkRun>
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
			(r.node !== undefined && (typeof r.node !== 'string' || !r.node || r.chrome !== '')) ||
			!Number.isInteger(r.repetitions) ||
			![r.machine, r.chrome, r.os, r.viewport].every((v) => typeof v === 'string')
		)
			throw Error('Invalid benchmark run')
		if (file === 'sdk.json') {
			if (
				!('operations' in r) ||
				typeof r.localChanges !== 'boolean' ||
				r.repetitions < 1 ||
				!Object.keys(r.operations).length
			)
				throw Error('Invalid microbenchmark')
			for (const [name, result] of Object.entries(r.operations)) {
				if (
					!name.trim() ||
					!Number.isSafeInteger(result.operationsPerSample) ||
					result.operationsPerSample < 1 ||
					(result.memoryOperationsPerSample !== undefined &&
						(!Number.isSafeInteger(result.memoryOperationsPerSample) ||
							result.memoryOperationsPerSample < 1)) ||
					!result.time ||
					!!result.allocated !== !!result.heap
				)
					throw Error('Incomplete microbenchmark')
				for (const key of Object.keys(microMetrics) as MicroMetric[]) {
					const stat = result[key]
					if (stat === undefined) continue
					if (
						!Number.isFinite(stat.value) ||
						!Number.isFinite(stat.mad) ||
						stat.mad < 0 ||
						(key === 'time' && stat.value <= 0) ||
						(key === 'allocated' && stat.value < 0)
					)
						throw Error('Invalid microbenchmark summary')
				}
			}
			continue
		}
		if ('operations' in r || !Number.isFinite(r.budget)) throw Error('Invalid canvas benchmark')
		if (
			!benchmarkCases.every(
				(c) => (r.results[c.key] === undefined && !isRequired(c)) || validValues(r.results[c.key])
			)
		)
			throw Error('Incomplete benchmark history')
	}
	return history
}
