import { expect, it } from 'vitest'
import { microCharts, microGroups, sizeLabel } from './micro-data'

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
