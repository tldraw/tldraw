import type { MicroMetric, MicroRun } from '../../../../../internal/shared/perf'
import { fmt } from './data'

export interface Line {
	key: string
	size?: number
	noun?: string
	color: number
}
export interface Chart {
	name: string
	lines: Line[]
	unit: string
	scale: number
}

export function sizeLabel(size: number, noun = 'shape') {
	return fmt(size) + ' ' + noun + (size === 1 ? '' : 's')
}
export function capitalize(s: string) {
	return s.charAt(0).toUpperCase() + s.slice(1)
}
export function groupTitle(group: string) {
	if (group === 'shapes') return 'Shape operations'
	if (group === 'camera') return 'Camera updates'
	return capitalize(group)
}

const priority = ['editor', 'shapes', 'arrows', 'camera', 'state', 'store', 'sync']
export function orderedGroups(catalog: Map<string, unknown>) {
	const rank = (k: string) => (priority.includes(k) ? priority.indexOf(k) : priority.length)
	return [...catalog.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

// Case names are stable comparison keys. The optional size suffix only affects presentation.
export function microGroups(runs: MicroRun[]) {
	const keys = new Set(runs.flatMap((r) => Object.keys(r.operations)))
	const groups = new Map<string, Map<string, Line[]>>()
	for (const key of keys) {
		const [first, ...rest] = key.split(' / ')
		const group = rest.length ? first : 'other'
		const suffix = rest.length > 1 && /^(\d+) (shape|signal|arrow)s?$/.exec(rest[rest.length - 1])
		const size = suffix ? Number(suffix[1]) : undefined
		if (suffix) rest.pop()
		const name = capitalize(rest.join(' / ') || key)
		if (!groups.has(group)) groups.set(group, new Map())
		const charts = groups.get(group)!
		if (!charts.has(name)) charts.set(name, [])
		charts.get(name)!.push({ key, size, noun: suffix ? suffix[2] : undefined, color: 0 })
	}
	return groups
}

export function microCharts(
	group: Map<string, Line[]>,
	runs: MicroRun[],
	measure: MicroMetric
): Chart[] {
	return Array.from(group, ([name, lines]) => {
		const peak = Math.max(
			0,
			...lines.flatMap(({ key }) => runs.map((r) => Math.abs(reading(r, key, measure) ?? 0)))
		)
		const [unit, scale]: [string, number] =
			measure === 'time'
				? peak >= 1e6
					? ['ms', 1e6]
					: peak >= 1e3
						? ['µs', 1e3]
						: ['ns', 1]
				: peak >= 1048576
					? ['MiB', 1048576]
					: peak >= 1024
						? ['KiB', 1024]
						: ['B', 1]
		return {
			name,
			unit,
			scale,
			lines: [...lines]
				.sort((a, b) => (a.size ?? 0) - (b.size ?? 0))
				.map((line, i) => ({ ...line, color: i % 4 })),
		}
	})
}

export function microAxis(values: (number | undefined)[], measure: MicroMetric, scale: number) {
	const measured = values.filter((v) => v !== undefined)
	const smallest = Math.min(...measured) / scale
	const largest = Math.max(...measured) / scale

	// At a 100× spread the smallest point is within 1.3 pixels of zero on a linear axis.
	if (measure === 'time' && smallest > 0 && largest / smallest >= 100) {
		// Leave room below the fastest marker even when it falls on a power of ten.
		const min = Math.floor(Math.log10(smallest / 2))
		const max = Math.ceil(Math.log10(largest))
		const stride = Math.ceil((max - min) / 5)
		const ticks = []
		for (let i = min; i <= max; i += stride) ticks.push(10 ** i * scale)
		const y = (v: number) => 144 - (130 * (Math.log10(v / scale) - min)) / (max - min)
		return { logarithmic: true, ticks, y }
	}

	const low = Math.min(0, smallest)
	const high = Math.max(0, largest)
	const step = 10 ** Math.floor(Math.log10((high - low || 1) / 4))
	const interval =
		step * [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((v) => 4 * step * v >= high - low)!
	const first = Math.floor(low / interval)
	const count = Math.max(1, Math.ceil(high / interval) - first)
	const y = (v: number) => 144 - (130 * (v / scale / interval - first)) / count
	const ticks = Array.from({ length: count + 1 }, (_, i) => (first + i) * interval * scale)
	return { logarithmic: false, ticks, y }
}

export function summary(run: MicroRun, key: string, measure: MicroMetric) {
	return run.operations[key]?.[measure]
}
export function reading(run: MicroRun, key: string, measure: MicroMetric) {
	return summary(run, key, measure)?.value
}
export function formatValue(n: number | undefined, chart: Chart) {
	if (n === undefined) return '—'
	return (n / chart.scale).toLocaleString('en-US', { maximumSignificantDigits: 4 })
}
export function microChange(
	current: MicroRun,
	reference: MicroRun,
	key: string,
	measure: MicroMetric,
	chart: Chart
) {
	const prev = reading(reference, key, measure)
	const next = reading(current, key, measure)
	if (prev === undefined || next === undefined) return { short: '—', full: '—' }
	const delta = next - prev
	const sign = delta > 0 ? '+' : ''
	const absolute = sign + formatValue(delta, chart)
	const relative =
		measure !== 'heap' && prev && !(measure === 'allocated' && !next)
			? sign + fmt((delta / prev) * 100) + '%'
			: null
	const a = summary(current, key, measure)
	const b = summary(reference, key, measure)
	const prefix = a && b && Math.abs(delta) <= 2 * Math.max(a.mad, b.mad) ? '≈ ' : ''
	return {
		short: prefix + (relative ?? absolute),
		full: prefix + (relative ? absolute + ' (' + relative + ')' : absolute),
	}
}
