import { expect, it } from 'vitest'
import {
	formatValue,
	groupTitle,
	microAxis,
	microCharts,
	microGroups,
	sdkHistory,
	sizeLabel,
} from './micro-data'

it('rounds readings to hundredths after choosing a unit for each value', () => {
	expect(formatValue(2.666666, 'time')).toBe('2.67 ns')
	expect(formatValue(123456.789, 'time')).toBe('123.46 µs')
	expect(formatValue(2674123, 'time')).toBe('2.67 ms')
	expect(formatValue(0, 'allocated')).toBe('0 B')
	expect(formatValue(2730, 'allocated')).toBe('2.67 KiB')
	expect(formatValue(-2800000, 'heap')).toBe('-2.67 MiB')
})

it('groups arrow counts by operation and gives each size a distinct color within its chart', () => {
	const operations = Object.fromEntries(
		[10, 40, 100, 400, 500, 2000].map((size, i) => [
			`arrows / ${i % 2 ? 'rings' : 'star'} / ${size} arrows`,
			{ operationsPerSample: 2, time: { value: size === 500 ? 2e6 : 19188, mad: 0 } },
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
	const arrows = microGroups(runs).get('arrows')!
	const charts = microCharts(arrows, runs, 'time')
	expect(
		charts.map((chart) => chart.lines.map((line) => sizeLabel(line.size!, line.noun)))
	).toEqual([
		['10 arrows', '100 arrows', '500 arrows'],
		['40 arrows', '400 arrows', '2,000 arrows'],
	])
	for (const chart of charts) expect(new Set(chart.lines.map((line) => line.color)).size).toBe(3)
	expect(charts[0].unit).toBe('ms')
	expect(microCharts(arrows, runs, 'time', 100)[0]).toMatchObject({
		unit: 'µs',
		lines: [charts[0].lines[1]],
	})
})

it('keeps Node and Chrome series separate and honors existing links to Chrome runs', () => {
	const info = {
		date: '',
		revision: '',
		machine: '',
		os: '',
		viewport: '',
		repetitions: 1,
		localChanges: false,
		operations: {},
	}
	const chrome = { ...info, id: 'old', chrome: '123' }
	const node = { ...info, id: 'new', chrome: '', node: '24.23.0' }
	const runs = [chrome, node]
	expect(sdkHistory(runs, new URLSearchParams())).toEqual({
		feed: [node],
		runtime: 'node',
		canSwitch: true,
	})
	expect(sdkHistory(runs, new URLSearchParams('run=old')).feed).toEqual([chrome])
	expect(sdkHistory(runs, new URLSearchParams('runtime=chrome')).feed).toEqual([chrome])
	expect(sdkHistory([chrome], new URLSearchParams())).toEqual({
		feed: [chrome],
		runtime: 'chrome',
		canSwitch: false,
	})
	expect(groupTitle('camera')).toBe('Camera')
})

it('groups historical editor cases without changing the measurement keys', () => {
	const operations = {
		'editor / cached page bounds / 100 shapes': 'editor',
		'editor / deselect half / 100 shapes': 'selection',
		'editor / check a selected ancestor / 100 shapes': 'selection',
		'editor / read shapes in separate rows / 100 shapes': 'accessibility',
		'editor / navigate from one selected shape / 100 shapes': 'accessibility',
		'editor / snapping on a grid after a target moves / 25 shapes': 'snapping',
	}
	const groups = microGroups([
		{
			id: 'run',
			date: '',
			revision: '',
			machine: '',
			os: '',
			viewport: '',
			repetitions: 1,
			chrome: '123',
			localChanges: false,
			operations: Object.fromEntries(
				Object.keys(operations).map((key) => [
					key,
					{ operationsPerSample: 1, time: { value: 1, mad: 0 } },
				])
			),
		},
	])
	expect(
		Object.fromEntries(
			[...groups].flatMap(([group, charts]) =>
				[...charts.values()].flat().map((line) => [line.key, group])
			)
		)
	).toEqual(operations)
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
