import type { Metric, Run } from '../../../../../internal/shared/perf'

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
