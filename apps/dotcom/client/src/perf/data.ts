import { type Metric, type Run } from '../../../../../internal/shared/perf'

export function chartDate(r: Run) {
	return r.historicalCommitDate ?? r.date
}

export function machineKey(r: Run) {
	return r.machineId ?? 'legacy-' + r.machine
}

export function fmt(n: number) {
	return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

export async function fetchJson(key: string) {
	// Keep the standalone entry independent of SDK version registration.
	// eslint-disable-next-line tldraw/no-restricted-properties
	const response = await window.fetch('/perf/data/' + key, {
		credentials: 'omit',
		referrerPolicy: 'strict-origin-when-cross-origin',
	})
	if (key === 'history.json' && response.status === 404) return { version: 1, runs: [] }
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

export const ranges: [string, string][] = [
	['all', 'All time'],
	['7', 'Last 7 days'],
	['30', 'Last 30 days'],
	['90', 'Last 90 days'],
]

export function machineLabel(r: Run) {
	return r.machine + ' · ' + (r.machineId?.slice(0, 8) ?? 'CPU only')
}

export function timestamp(date: string) {
	return date.slice(0, 10) + ' ' + date.slice(11, 16) + ' UTC'
}

export function sameEnvironment(a: Run, b: Run) {
	return (
		!!a.machineId &&
		a.machineId === b.machineId &&
		a.machine === b.machine &&
		a.cores === b.cores &&
		a.memory === b.memory &&
		a.os === b.os &&
		a.chrome === b.chrome &&
		a.viewport === b.viewport &&
		Math.abs(a.budget / b.budget - 1) < 0.1
	)
}

function seriesFor(run: Run) {
	return run.historicalCommitDate ? 'weekly' : 'regular'
}

export function selectRuns(feed: Run[], params: URLSearchParams) {
	const runId = params.get('run')
	const linked = runId ? feed.find((r) => r.id === runId) : undefined
	const series = linked ? seriesFor(linked) : (params.get('series') ?? seriesFor(feed[0]))
	const sorted = [...feed].sort((a, b) => chartDate(b).localeCompare(chartDate(a)))
	const all = sorted.filter((r) => seriesFor(r) === series)
	const alternate = sorted.find((r) => seriesFor(r) !== series)
	const machine =
		params.get('machine') ??
		(params.has('run') || params.has('compare') ? '' : machineKey(all[0] ?? feed[0]))
	const runs = all.filter((r) => !machine || machineKey(r) === machine)
	const active = runId ? runs.find((r) => r.id === runId) : runs[0]
	const comparison = params.get('compare')
	const other =
		comparison === null && active
			? runs.find((r) => chartDate(r) < chartDate(active) && sameEnvironment(active, r))
			: runs.find((r) => r.id === comparison)
	if (!active || (comparison && !other)) return null
	return { series, machine, all, runs, active, other, alternate }
}
