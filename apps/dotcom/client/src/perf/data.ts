import { fetch, getFromLocalStorage, setInLocalStorage } from '@tldraw/utils'
import { type BenchmarkRun, type Metric } from '../../../../../internal/shared/perf'

export function chartDate(r: BenchmarkRun) {
	return r.historicalCommitDate ?? r.date
}

export function machineKey(r: BenchmarkRun) {
	return r.machineId ?? 'legacy-' + r.machine
}

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export function fmt(n: number) {
	return numberFormat.format(n)
}

export function canvasValue(n: number, metric: Metric) {
	const value = fmt(n)
	switch (metric) {
		case 'missedPct':
			return value + '%'
		case 'fps':
			return value + ' fps'
		case 'updates':
			return value + (Math.abs(n) === 1 ? ' update' : ' updates')
		case 'longFrames':
			return value + (Math.abs(n) === 1 ? ' frame' : ' frames')
		default:
			return value + ' ms'
	}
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
		(m === 'missedPct'
			? fmt(delta) + ' pp'
			: canvasValue(delta, m) + (prev ? ' (' + fmt((delta / prev) * 100) + '%)' : ''))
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
		a.node === b.node &&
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

	const range = ranges.find(([id]) => id === params.get('range'))?.[0] ?? '30'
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
				? 'Selected run outside filters.'
				: comparison && !other
					? 'Reference run unavailable.'
					: undefined,
		timeline,
		range,
		period,
		rangeFilters(range: string) {
			return range !== 'all' && Date.parse(chartDate(active)) < since(range)
				? { range, run: runs[0].id }
				: { range }
		},
	}
}

const storageKey = 'tldraw-perf-filters'
const filterKeys = {
	sdk: ['runtime', 'group', 'measure', 'size', 'machine'],
	canvas: ['interaction', 'view', 'selected', 'size', 'machine'],
}
type Suite = keyof typeof filterKeys

export function loadFilters() {
	return new URLSearchParams(getFromLocalStorage(storageKey) ?? '')
}

// Run IDs belong to a link. Returning to /perf should still show new results.
export function saveFilters(suite: Suite, params: URLSearchParams) {
	const saved = loadFilters()
	saved.set('suite', suite)
	const range = params.get('range')
	if (range) saved.set('range', range)
	if (params.get('compare') === '') saved.set('compare', '')
	else saved.delete('compare')
	for (const key of filterKeys[suite]) {
		const value = params.get(key)
		if (value !== null) saved.set(suite + '.' + key, value)
	}
	setInLocalStorage(storageKey, saved.toString())
	return saved
}

export function restoreFilters(
	suite: Suite,
	query: URLSearchParams,
	saved: URLSearchParams,
	feed: BenchmarkRun[]
) {
	const params = new URLSearchParams(query)
	if (params.has('run')) return params
	const range = saved.get('range')
	if (!params.has('range') && range) params.set('range', range)
	if (!params.has('compare') && saved.get('compare') === '') params.set('compare', '')
	for (const key of filterKeys[suite]) {
		const value = saved.get(suite + '.' + key)
		if (value === null || params.has(key)) continue
		if (key === 'machine' && value && !feed.some((r) => machineKey(r) === value)) continue
		params.set(key, value)
	}
	return params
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

// The feed is newest first. Never substitute a later run for an unmeasured date.
export function comparisonRuns<T extends BenchmarkRun>(
	runs: T[],
	active: T,
	measured: (run: T) => boolean
) {
	const time = Date.parse(chartDate(active))
	const earlier = runs.filter(
		(run) => chartDate(run) < chartDate(active) && sameEnvironment(active, run) && measured(run)
	)
	return [
		{ label: 'Previous', run: earlier[0] },
		...([7, 30] as const).map((days) => ({
			label: days + ' days ago',
			run: earlier.find((run) => Date.parse(chartDate(run)) <= time - days * 86400000),
		})),
	]
}

export function sparkScale(values: number[]) {
	if (!values.length) return () => 16
	// Shared frame-time scales can exceed the argument limit for Math.min(...values).
	let low = values[0]
	let high = values[0]
	for (const value of values) {
		low = Math.min(low, value)
		high = Math.max(high, value)
	}
	// Keep tiny fluctuations in a nearly constant series from filling the row.
	const span = Math.max(high - low, Math.max(Math.abs(low), Math.abs(high)) * 0.25) || 1
	const middle = (high + low) / 2
	return (value: number) => 16 - ((value - middle) / span) * 20
}
