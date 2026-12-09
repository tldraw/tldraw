import { log } from 'node:console'
import { readFileSync } from 'node:fs'

export const scenarios = [
	'pan',
	'zoom',
	'hover',
	'select',
	'drag',
	'drag-many',
	'resize',
	'resize-many',
	'rotate',
	'rotate-many',
] as const
export type Scenario = (typeof scenarios)[number]
export interface Workload {
	scenario: Scenario
	size: number
	minimap: boolean
}

export function key(w: Workload) {
	return [w.scenario, w.size, w.minimap ? 'open' : 'closed'].join('-')
}

function sorted(values: number[]) {
	if (!values.length || values.some((v) => !Number.isFinite(v)))
		throw Error('Missing or invalid samples')
	return [...values].sort((a, b) => a - b)
}

function midpoint(ordered: number[]) {
	const mid = Math.floor(ordered.length / 2)
	return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2
}

export function median(values: number[]) {
	return midpoint(sorted(values))
}

export function frameStats(frames: number[], budget: number) {
	const ordered = sorted(frames)
	if (!Number.isFinite(budget) || budget <= 0 || ordered[0] <= 0)
		throw Error('Invalid frame timing')
	const missed = frames.reduce((n, t) => n + Math.max(0, Math.round(t / budget) - 1), 0)
	return {
		p50: midpoint(ordered),
		p95: ordered[Math.ceil(ordered.length * 0.95) - 1],
		p99: ordered[Math.ceil(ordered.length * 0.99) - 1],
		worst: ordered[ordered.length - 1],
		missedPct: (100 * missed) / (frames.length + missed),
		fps: (1000 * frames.length) / frames.reduce((a, b) => a + b, 0),
	}
}

export interface Sample {
	frames: number[]
	idle: number[]
	events: unknown[]
	longFrames: number[]
	metrics: Record<string, number>
}

export function validate(s: Sample) {
	const m = s.metrics
	if (!s.events.length) throw Error('No matching editor interaction or camera event')
	if (s.idle.length < 2 || s.idle.some((v) => !(v > 0 && Number.isFinite(v))))
		throw Error('Invalid idle cadence ' + JSON.stringify(s.idle))
	if (
		s.frames.some((v) => !(v > 0 && Number.isFinite(v))) ||
		s.frames.length < 2 ||
		!(m.inputs > 0 && m.updates > 0 && m.cpuMs > 0) ||
		Object.values(m).some((v) => !Number.isFinite(v))
	)
		throw Error('Incomplete interaction or missing timing data ' + JSON.stringify(m))
}

export function summarize(samples: Sample[]) {
	if (!samples.length) throw Error('No measured samples')
	return Object.fromEntries(
		Object.keys(samples[0].metrics).map((name) => {
			const values = samples.map((s) => s.metrics[name])
			const value = median(values)
			return [
				name,
				{
					value,
					mad: median(values.map((v) => Math.abs(v - value))),
					min: Math.min(...values),
					max: Math.max(...values),
				},
			]
		})
	)
}

export interface Result extends Workload {
	samples: Sample[]
	summary: ReturnType<typeof summarize>
}

export interface Report {
	version: 1
	revision: string
	dirty: string
	environment: Record<string, string | number>
	cases: Result[]
}

export function readReport(path: string): Report {
	const r: Report = JSON.parse(readFileSync(path, 'utf8'))
	if (r.version !== 1 || !r.cases?.length) throw Error('Expected a version 1 benchmark JSON file')
	for (const c of r.cases) {
		c.samples.forEach(validate)
		c.summary = summarize(c.samples)
	}
	return r
}

type Stat = Result['summary'][string]
const fmt = (n: number) => (Math.abs(n) < 0.005 ? '0.00' : n.toFixed(2))
export function change(name: string, current: Stat, base: Stat) {
	const delta = current.value - base.value
	const relative =
		name === 'missedPct' ? ' pp' : base.value ? ' (' + fmt((100 * delta) / base.value) + '%)' : ''
	const spread = Math.max(current.mad, base.mad)
	return (
		(delta >= 0.005 ? '+' : '') +
		fmt(delta) +
		relative +
		(Math.abs(delta) <= 2 * spread ? ' ~' : '')
	)
}

export function printReport(current: Report, base?: Report, details = false) {
	const label = (r: Report) => r.revision.slice(0, 12) + (r.dirty ? ' (dirty)' : '')
	log(base ? label(base) + ' → ' + label(current) : label(current))
	if (base && JSON.stringify(base.environment) !== JSON.stringify(current.environment))
		console.warn('Environment differs. Treat comparisons as exploratory.')
	log(
		'Median ± MAD in ms unless labeled. * indicates high variation. ~ indicates a change within twice the larger MAD.'
	)
	let matched = 0
	for (const c of current.cases) {
		const b = base?.cases.find((x) => key(x) === key(c))
		if (base && !b) {
			console.warn('No reference for', key(c))
			continue
		}
		matched++
		log(
			'\n' + key(c) + ' (' + (b ? b.samples.length + ' vs ' : '') + c.samples.length + ' samples)'
		)
		if (c.samples.length < 3 || (b && b.samples.length < 3))
			console.warn('Too few samples to assess noise reliably.')
		if (b && Math.abs(c.summary.budgetMs.value / b.summary.budgetMs.value - 1) > 0.1)
			console.warn('Idle cadence differs by more than 10%.')
		if (b && Math.abs(c.summary.updates.value / b.summary.updates.value - 1) > 0.1)
			console.warn(
				'Observed updates differ by more than 10%. Check input coalescing before comparing CPU time.'
			)
		const cell = (x: Stat) =>
			(fmt(x.value) + ' ± ' + fmt(x.mad) + (x.mad > Math.abs(x.value) * 0.1 ? ' *' : '')).padStart(
				23
			)
		log(
			'Metric'.padEnd(16) +
				(b ? 'Reference'.padStart(23) : '') +
				'Current'.padStart(23) +
				(b ? '    Change' : '')
		)
		for (const name of details
			? Object.keys(c.summary)
			: ['p95', 'p99', 'missedPct', 'cpuMs', 'updates']) {
			const v = c.summary[name],
				old = b?.summary[name]
			log(
				name.padEnd(16) +
					(old ? cell(old) : '') +
					cell(v) +
					(old ? '    ' + change(name, v, old) : '')
			)
		}
	}
	if (!matched) throw Error('No matching workloads')
	if (base && matched < base.cases.length)
		console.warn('Some reference workloads were absent from the candidate.')
}
