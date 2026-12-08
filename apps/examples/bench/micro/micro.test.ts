import { describe, expect, test } from 'vitest'
import { createBatch, measure } from './measure'
import { allocatedBytes } from './memory'
import { memoryRows, parseReport, rows, type MicroReport } from './report'

describe('SDK microbenchmarks', () => {
	test('excludes calibration and normalizes each timed batch to nanoseconds per operation', () => {
		let ms = 0
		const batch = createBatch([0, 1], (i) => {
			ms += ms < 2 ? 1 : 2
			return i
		})
		const result = measure(3, batch, () => ms)
		expect(result).toEqual({
			operationsPerSample: 8,
			nsPerOperation: [2_000_000, 2_000_000, 2_000_000],
		})
	})

	test('keeps input resets and checks out of single mutation or camera timings', () => {
		let clock = 0,
			ready = false,
			checks = 0
		const result = measure(
			3,
			{
				operationsPerSample: 60,
				setup() {
					clock += 100
					ready = true
				},
				run() {
					expect(ready).toBe(true)
					clock += 3
					ready = false
				},
				check() {
					clock += 200
					checks++
				},
			},
			() => clock
		)
		expect(checks).toBeGreaterThan(8)
		expect(result).toEqual({ operationsPerSample: 240, nsPerOperation: [50000, 50000, 50000] })
	})

	test('rejects stale results even when the sum across both inputs is correct', () => {
		expect(() => createBatch([0, 2], () => 1)(1)).toThrow('Expected 0,2, got 1,1')
	})

	const report: MicroReport = {
		kind: 'micro',
		version: 1,
		revision: 'abc',
		dirty: false,
		measuredAt: '2026-01-01T00:00:00.000Z',
		environment: { cpu: 'test', os: 'test', chrome: 'test' },
		cases: { bounds: { operationsPerSample: 8, nsPerOperation: [8, 10, 90] } },
	}

	test('matches names across different batch sizes and reports median, spread and signed change', () => {
		const baseline = { operationsPerSample: 4, nsPerOperation: [20] }
		expect(
			rows(parseReport(JSON.stringify(report)), {
				...report,
				cases: { other: report.cases.bounds, bounds: baseline },
			})
		).toEqual([
			{
				operation: 'bounds',
				'median ns/op': '10.0',
				'ops/sample': 8,
				'ms/sample': '0.00',
				'MAD ns/op': '2.0',
				samples: 3,
				'reference ns/op': '20.0',
				'reference MAD': '0.0',
				change: '-50.0%',
			},
		])
	})

	test('rejects unrelated reports, invalid timings and comparisons with no common cases', () => {
		expect(() => parseReport(JSON.stringify({ ...report, kind: 'editor' }))).toThrow(
			'microbenchmark report'
		)
		for (const environment of [{}, { node: '' }, { node: '24', chrome: '123' }]) {
			expect(() => parseReport(JSON.stringify({ ...report, environment }))).toThrow('version')
		}
		for (const samples of [[], [0], [-1], [null]]) {
			const cases = { bounds: { operationsPerSample: 2, nsPerOperation: samples } }
			expect(() => parseReport(JSON.stringify({ ...report, cases }))).toThrow('Invalid samples')
		}
		expect(() => rows(report, { ...report, cases: { other: report.cases.bounds } })).toThrow(
			'No matching'
		)
	})

	test('counts only allocations on the benchmark stack, including nested calls', () => {
		const node = (functionName: string, selfSize: number) => ({
			callFrame: { functionName },
			selfSize,
			children: [],
		})
		expect(
			allocatedBytes({
				...node('evaluate', 100),
				children: [
					node('unrelated callback', 500),
					{ ...node('profileMicroBatch', 10), children: [node('operation', 20)] },
				],
			})
		).toBe(30)
	})

	test('normalizes memory by batch size and keeps negative heap changes', () => {
		const withMemory = (operationsPerSample: number, allocatedBytes: number): MicroReport => ({
			...report,
			cases: {
				bounds: {
					operationsPerSample,
					nsPerOperation: [10],
					memory: {
						samplingInterval: 16384,
						samples: [{ allocatedBytes, heapBefore: 120, heapAfter: 100 }],
					},
				},
			},
		})
		const current = parseReport(JSON.stringify(withMemory(4, 40)))
		expect(memoryRows(current, withMemory(8, 160))).toEqual([
			{
				operation: 'bounds',
				'est. allocated B/op': '10.0',
				'allocation MAD': '0.0',
				'post-GC Δ B/op': '-5.00',
				'heap MAD': '0.00',
				samples: 1,
				'ref. allocated B/op': '20.0',
				'allocation change': '-50.0%',
				'ref. post-GC Δ B/op': '-2.50',
			},
		])
		expect(memoryRows(report)).toEqual([])
		expect(memoryRows(current, report)[0]).toMatchObject({ 'allocation change': 'no reference' })
		expect(memoryRows(current, withMemory(8, 0))[0]).toMatchObject({ 'allocation change': 'n/a' })
		expect(() => parseReport(JSON.stringify(withMemory(4, -1)))).toThrow('Invalid memory samples')
	})
})
