import { expect, it } from 'vitest'
import { microAxis, microCharts, microGroups, sizeLabel } from './micro-data'

it('groups arrow counts by operation and gives each size a distinct color within its chart', () => {
	const operations = Object.fromEntries(
		[10, 40, 100, 400, 500, 2000].map((size, i) => [
			`arrows / ${i % 2 ? 'rings' : 'star'} / ${size} arrows`,
			{ operationsPerSample: 2, time: { value: 1, mad: 0 } },
		])
	)
	const runs = [
		{
			operations,
			id: 'run',
			revision: '',
			date: '',
			machine: '',
			os: '',
			chrome: '',
			viewport: '',
			repetitions: 1,
			localChanges: false,
		},
	]
	const charts = microCharts(microGroups(runs).get('arrows')!, runs, 'time')
	expect(
		charts.map((chart) => chart.lines.map((line) => sizeLabel(line.size!, line.noun)))
	).toEqual([
		['10 arrows', '100 arrows', '500 arrows'],
		['40 arrows', '400 arrows', '2,000 arrows'],
	])
	for (const chart of charts) expect(new Set(chart.lines.map((line) => line.color)).size).toBe(3)
})

it('keeps much faster timings visible even when earlier runs lack the case', () => {
	const { logarithmic, ticks, y } = microAxis([undefined, 935000, 1410], 'time', 1000)
	expect(logarithmic).toBe(true)
	expect(ticks).toEqual([100, 1000, 10000, 100000, 1000000])
	expect(y(1410)).toBeLessThan(144 - 4.5)
	expect(y(935000)).toBeLessThan(y(1410))
	expect(y(1000) - y(10000)).toBeCloseTo(y(10000) - y(100000))
})

it('keeps a linear zero baseline for comparable timings and real zero measurements', () => {
	const timing = microAxis([1000, 2000], 'time', 1000)
	expect(timing.logarithmic).toBe(false)
	expect(timing.y(0) - timing.y(1000)).toBeCloseTo(timing.y(1000) - timing.y(2000))
	const allocations = microAxis([0, 1, 10000], 'allocated', 1024)
	expect(allocations.logarithmic).toBe(false)
	expect(allocations.y(0)).toBe(144)
	const heap = microAxis([-100, 0, 100], 'heap', 1)
	expect(heap.ticks).toContain(0)
	expect(heap.y(-100)).toBeGreaterThan(heap.y(0))
	expect(heap.y(0)).toBeGreaterThan(heap.y(100))
})

it('has a finite axis for empty or all-zero series', () => {
	for (const values of [[undefined], [0, 0]]) {
		const axis = microAxis(values, 'allocated', 1)
		expect(axis.ticks).toContain(0)
		expect(axis.ticks.every((v) => Number.isFinite(axis.y(v)))).toBe(true)
	}
})
