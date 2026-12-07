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
	const machine = params.get('machine') ?? ''
	const all = [...feed].sort((a, b) => chartDate(b).localeCompare(chartDate(a)))
	const onMachine = all.filter((r) => !machine || machineKey(r) === machine)
	const matches = onMachine.filter(include)
	// Keep the machine picker available even when this machine has no matching measurements.
	const runs = matches.length ? matches : onMachine
	const runId = params.get('run')
	if (runId && !all.some((r) => r.id === runId)) return null
	const comparison = params.get('compare')
	const active =
		runs.find((r) => r.id === runId) ?? runs.find((r) => r.id !== comparison) ?? runs[0]
	if (!active) return null

	const other =
		comparison === null
			? runs.find((r) => chartDate(r) < chartDate(active) && sameEnvironment(active, r))
			: runs.find((r) => r.id === comparison && r !== active)

	const range = ranges.find(([id]) => id === params.get('range'))?.[0] ?? 'all'
	const since = (days: string) => Date.parse(chartDate(runs[0])) - Number(days) * 86400000
	const visible =
		range === 'all' ? runs : runs.filter((r) => Date.parse(chartDate(r)) >= since(range))
	const timeline = visible.includes(active) ? visible : runs
	const period = timeline === visible ? range : 'all'
	return {
		machine,
		all,
		runs,
		active,
		other,
		available: matches.length > 0,
		notice:
			runId && active.id !== runId
				? 'The selected run is outside these filters. Showing another matching run.'
				: comparison && !other
					? 'The reference run is unavailable for this selection.'
					: undefined,
		timeline,
		period,
		rangeFilters(range: string) {
			return range !== 'all' && Date.parse(chartDate(active)) < since(range)
				? { range, run: runs[0].id }
				: { range }
		},
	}
}

export function updateFilters(
	params: URLSearchParams,
	selection: Record<string, string>,
	patch: Record<string, string | undefined>
) {
	const next = new URLSearchParams(selection)
	// Restore pinned runs when switching back to a view that measured them.
	const run = params.get('run')
	if (run) next.set('run', run)
	const comparison = params.get('compare')
	if (comparison === null) next.delete('compare')
	else next.set('compare', comparison)
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) next.delete(key)
		else next.set(key, value)
	}
	if (patch.run && patch.run === next.get('compare')) next.delete('compare')
	return next
}
