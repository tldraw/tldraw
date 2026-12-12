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

export function sdkHistory(runs: MicroRun[], params: URLSearchParams) {
	const node = runs.filter((r) => r.node)
	const chrome = runs.filter((r) => !r.node)
	const pinned = runs.find((r) => r.id === params.get('run'))
	const preferChrome = pinned ? !pinned.node : params.get('runtime') === 'chrome'
	const useChrome = !node.length || (preferChrome && chrome.length > 0)
	return {
		feed: useChrome ? chrome : node,
		runtime: useChrome ? 'chrome' : 'node',
		canSwitch: !!node.length && !!chrome.length,
	}
}

export function sizeLabel(size: number, noun = 'shape') {
	return fmt(size) + ' ' + noun + (size === 1 ? '' : 's')
}
export function capitalize(s: string) {
	return s.charAt(0).toUpperCase() + s.slice(1)
}
export function groupTitle(group: string) {
	if (group === 'shapes') return 'Shape operations'
	return capitalize(group)
}

const priority = [
	'editor',
	'selection',
	'accessibility',
	'snapping',
	'shapes',
	'arrows',
	'camera',
	'state',
	'store',
	'sync',
]
export function orderedGroups(catalog: Map<string, unknown>) {
	const rank = (k: string) => (priority.includes(k) ? priority.indexOf(k) : priority.length)
	return [...catalog.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

// Preserve report keys so existing measurements move with their dashboard category.
function editorGroup(operation: string) {
	if (operation === 'deselect half' || operation === 'check a selected ancestor') return 'selection'
	if (
		operation === 'read shapes in separate rows' ||
		operation === 'navigate from one selected shape'
	)
		return 'accessibility'
	if (operation.startsWith('snapping ')) return 'snapping'
	return 'editor'
}

export function microGroups(runs: MicroRun[]) {
	const keys = new Set(runs.flatMap((r) => Object.keys(r.operations)))
	const groups = new Map<string, Map<string, Line[]>>()
	for (const key of keys) {
		const [first, ...rest] = key.split(' / ')
		const group = !rest.length ? 'other' : first === 'editor' ? editorGroup(rest[0]) : first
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

function microUnit(value: number, measure: MicroMetric) {
	const magnitude = Math.abs(value)
	if (measure === 'time') {
		if (magnitude >= 1e6) return { unit: 'ms', scale: 1e6 }
		if (magnitude >= 1e3) return { unit: 'µs', scale: 1e3 }
		return { unit: 'ns', scale: 1 }
	}
	if (magnitude >= 2 ** 20) return { unit: 'MiB', scale: 2 ** 20 }
	if (magnitude >= 2 ** 10) return { unit: 'KiB', scale: 2 ** 10 }
	return { unit: 'B', scale: 1 }
}

export function microCharts(
	group: Map<string, Line[]>,
	runs: MicroRun[],
	measure: MicroMetric,
	size?: number
): Chart[] {
	return Array.from(group, ([name, inputs]) => {
		const lines = [...inputs]
			.sort((a, b) => (a.size ?? 0) - (b.size ?? 0))
			.map((line, i) => ({ ...line, color: i % 4 }))
			.filter((line) => !size || line.size === size)
		const peak = Math.max(
			0,
			...lines.flatMap(({ key }) => runs.map((r) => Math.abs(reading(r, key, measure) ?? 0)))
		)
		return { name, lines, ...microUnit(peak, measure) }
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
// Sizes on the same chart can span nanoseconds to milliseconds.
export function formatValue(n: number, measure: MicroMetric) {
	const { unit, scale } = microUnit(n, measure)
	return fmt(n / scale) + ' ' + unit
}
export function microChange(
	current: MicroRun,
	reference: MicroRun,
	key: string,
	measure: MicroMetric
) {
	const prev = reading(reference, key, measure)
	const next = reading(current, key, measure)
	if (prev === undefined || next === undefined) return { short: '—', full: '—' }
	const delta = next - prev
	const sign = delta > 0 ? '+' : ''
	const absolute = sign + formatValue(delta, measure)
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
