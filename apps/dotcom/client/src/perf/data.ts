import { fetch } from '@tldraw/utils'
import { type BenchmarkRun, type Metric } from '../../../../../internal/shared/perf'

export function chartDate(r: BenchmarkRun) {
	return r.historicalCommitDate ?? r.date
}

export function machineKey(r: BenchmarkRun) {
	return r.machineId ?? 'legacy-' + r.machine
}

export function fmt(n: number) {
	return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

export async function fetchJson(key: string) {
	const response = await fetch('/perf/data/' + key, {
		credentials: 'omit',
	})
	if ((key === 'history.json' || key === 'sdk.json') && response.status === 404)
		return { version: 1, runs: [] }
	if (!response.ok) throw Error('Benchmark request failed')
	return response.json()
}

export function change(v: number, prev: number, m: Metric) {
	const delta = v - prev
	return (
		(delta > 0 ? '+' : '') +
		fmt(delta) +
		(m === 'missedPct' ? ' pp' : prev ? ' (' + fmt((delta / prev) * 100) + '%)' : '')
	)
}

export const canvasMetrics: Metric[] = [
	'p95',
	'p99',
	'p50',
	'fps',
	'missedPct',
	'longFrames',
	'cpuMs',
	'scriptMs',
	'styleMs',
	'layoutMs',
	'updates',
]

export function direction(m: Metric) {
	return m === 'updates' ? '' : m === 'fps' ? 'Higher is better' : 'Lower is better'
}

export const ranges: [string, string][] = [
	['all', 'All time'],
	['7', 'Last 7 days'],
	['30', 'Last 30 days'],
	['90', 'Last 90 days'],
]

export function machineLabel(r: BenchmarkRun) {
	return r.machine + ' · ' + (r.machineId?.slice(0, 8) ?? 'CPU only')
}

export function timestamp(date: string) {
	return date.slice(0, 10) + ' ' + date.slice(11, 16) + ' UTC'
}

export function sameEnvironment(a: BenchmarkRun, b: BenchmarkRun) {
	return (
		!!a.machineId &&
		a.machineId === b.machineId &&
		a.machine === b.machine &&
		a.cores === b.cores &&
		a.memory === b.memory &&
		a.os === b.os &&
		a.chrome === b.chrome &&
		a.viewport === b.viewport &&
		('budget' in a && 'budget' in b
			? Math.abs(a.budget / b.budget - 1) < 0.1
			: 'operations' in a && 'operations' in b)
	)
}

// Historical builds share the timeline with recorded runs, plotted at their commit date.
export function selectRuns<T extends BenchmarkRun>(
	feed: T[],
	params: URLSearchParams,
	include: (r: T) => boolean = () => true
) {
	const runId = params.get('run')
	const all = [...feed].sort((a, b) => chartDate(b).localeCompare(chartDate(a)))
	const machine = params.get('machine') ?? ''
	const runs = all.filter((r) => (!machine || machineKey(r) === machine) && include(r))
	const active = runId ? runs.find((r) => r.id === runId) : runs[0]
	const comparison = params.get('compare')
	const other =
		comparison === null && active
			? runs.find((r) => chartDate(r) < chartDate(active) && sameEnvironment(active, r))
			: runs.find((r) => r.id === comparison)
	if (!active || (comparison && !other)) return null
	return { machine, all, runs, active, other }
}

// A run pinned from another view may lack the cases shown here. Show the latest matching run
// rather than an error, unless the linked run doesn't exist at all.
export function selectRunsOrLatest<T extends BenchmarkRun>(
	feed: T[],
	params: URLSearchParams,
	include?: (r: T) => boolean
) {
	const selected = selectRuns(feed, params, include)
	if (selected || !feed.some((r) => r.id === params.get('run') || r.id === params.get('compare')))
		return selected
	const latest = new URLSearchParams(params)
	latest.delete('run')
	latest.delete('compare')
	return selectRuns(feed, latest, include)
}
