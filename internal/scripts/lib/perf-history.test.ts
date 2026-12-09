import { describe, expect, it } from 'vitest'
import { metrics, benchmarkCases, parseDetails, parseHistory } from '../../shared/perf'
import { append, normalize, normalizeMicro } from './perf-history'

function fixture() {
	const samples = [10, 12, 8, 9, 100].map((n) => ({
		events: ['private URL'],
		metrics: {
			...Object.fromEntries(Object.keys(metrics).map((k) => [k, n])),
			budgetMs: 16.7,
			privateValue: 123,
		},
	}))
	return {
		version: 1,
		revision: 'a'.repeat(40),
		dirty: 'private path',
		environment: { cpu: 'M4', chrome: '158', os: 'macOS', viewport: '1280x720' },
		cases: benchmarkCases.map(({ scenario, size, minimap }) => ({
			scenario,
			size,
			minimap,
			samples,
		})),
	}
}
describe('public benchmark feed', () => {
	it('publishes medians and only the allowed sample fields', () => {
		const { run, details } = normalize(fixture(), '2026-01-02')
		expect(run.results['zoom-3500-open'].p95).toBe(10)
		expect(details['zoom-3500-open'].map((v) => v.p95)).toEqual([10, 12, 8, 9, 100])
		expect(JSON.stringify({ run, details })).not.toContain('private')
	})
	it('checks individual measurements against the published repetition count', () => {
		const { run, details } = normalize(fixture(), '2026-01-02')
		expect(parseDetails(details, run.repetitions)).toBe(details)
		details['pan-100-open'].pop()
		expect(() => parseDetails(details, run.repetitions)).toThrow()
	})
	it('keeps the runner identity and hardware across publication without exposing hostnames', () => {
		const report = fixture()
		const hardware = { machineId: 'abc123456789abcd', cores: 10, memory: 16 * 2 ** 30 }
		Object.assign(report.environment, hardware, { hostname: 'private-host' })
		const { run } = normalize(report, '2026-01-02')
		expect(run).toMatchObject(hardware)
		expect(run).not.toHaveProperty('hostname')
		Object.assign(report.environment, { machineId: 'private-host' })
		expect(() => normalize(report, '2026-01-02')).toThrow()
	})
	it('preserves the measurement time when plotting historical commits', () => {
		const historicalCommitDate = '2025-12-13T15:41:15.000Z'
		const { run } = normalize({ ...fixture(), historicalCommitDate }, '2026-12-05')
		expect(run).toMatchObject({ historicalCommitDate, date: '2026-12-05T00:00:00.000Z' })
	})
	it('rejects partial or duplicate workloads and missing metrics', () => {
		const report = fixture()
		report.cases.pop()
		expect(() => normalize(report, '2026-01-02')).toThrow()
		report.cases.push(report.cases[0])
		expect(() => normalize(report, '2026-01-02')).toThrow()
		const invalid = fixture()
		invalid.cases[0].samples[0].metrics.budgetMs = NaN
		expect(() => normalize(invalid, '2026-01-02')).toThrow()

		const missing = fixture()
		Reflect.deleteProperty(missing.cases[0].samples[0].metrics, 'budgetMs')
		expect(() => normalize(missing, '2026-01-02')).toThrow()
	})
	it('reads runs recorded before resize and rotate, but publishes only full runs', () => {
		const { run, details } = normalize(fixture(), '2026-01-02')
		const older = (key: string) => /^(resize|rotate)/.test(key)
		for (const key of Object.keys(run.results).filter(older)) {
			delete run.results[key]
			delete details[key]
		}
		expect(parseHistory({ version: 1, runs: [run] }).runs).toEqual([run])
		expect(parseDetails(details, run.repetitions)).toBe(details)
		const partial = fixture()
		partial.cases = partial.cases.filter((c) => !older(c.scenario))
		expect(() => normalize(partial, '2026-01-02')).toThrow()
	})
	it('keeps history chronological and retries idempotent', () => {
		const a = normalize(fixture(), '2026-01-01').run,
			b = normalize(fixture(), '2026-01-02').run
		expect(append({ version: 1, runs: [b, a] }, a).runs).toEqual([a, b])
	})
})

describe('microbenchmark history', () => {
	const report = {
		kind: 'micro' as const,
		version: 1 as const,
		revision: 'a'.repeat(40),
		dirty: true,
		measuredAt: '2026-01-02T01:02:03.000Z',
		environment: { cpu: 'M4', os: 'macOS', chrome: '158', hostname: 'private' },
		cases: {
			'camera / pan / 100 shapes': {
				operationsPerSample: 60,
				nsPerOperation: [5, 4, 90],
				memory: {
					samplingInterval: 16384,
					samples: [60, 120, 180].map((allocatedBytes) => ({
						allocatedBytes,
						heapBefore: 240,
						heapAfter: 120,
					})),
				},
			},
		},
	}
	it('records the Node version without changing the format of existing Chrome runs', () => {
		const { run } = normalizeMicro({
			...report,
			environment: { cpu: 'M4', os: 'macOS', node: '24.23.0' },
		})
		expect(run.node).toBe('24.23.0')
		expect(run.chrome).toBe('')
		const chrome = normalizeMicro(report).run
		const history = { version: 1, runs: [chrome, run] }
		expect(parseHistory(history, 'sdk.json')).toEqual(history)
		expect(() =>
			parseHistory({ version: 1, runs: [{ ...run, chrome: '158' }] }, 'sdk.json')
		).toThrow()
	})
	it('keeps summaries small, normalizes bytes per step and preserves signed samples', () => {
		const { run, details } = normalizeMicro(report)
		expect(run.operations['camera / pan / 100 shapes']).toEqual({
			operationsPerSample: 60,
			time: { value: 5, mad: 1 },
			allocated: { value: 2, mad: 1 },
			heap: { value: -2, mad: 0 },
		})
		expect(details['camera / pan / 100 shapes']).toEqual({
			time: [5, 4, 90],
			allocated: [1, 2, 3],
			heap: [-2, -2, -2],
		})
		expect(JSON.stringify({ run, details })).not.toContain('private')
		expect(() => parseHistory({ version: 1, runs: [run] })).toThrow()
	})
	it('accepts filtered timing-only reports and rejects invalid summaries and inconsistent samples', () => {
		const { run } = normalizeMicro({
			...report,
			cases: { bounds: { operationsPerSample: 8, nsPerOperation: [0.005] } },
		})
		expect(run.operations.bounds).toEqual({
			operationsPerSample: 8,
			time: { value: 0.005, mad: 0 },
		})
		run.operations.bounds.time.value = 0
		expect(() => parseHistory({ version: 1, runs: [run] }, 'sdk.json')).toThrow()
		expect(() =>
			normalizeMicro({
				...report,
				cases: { ...report.cases, other: { operationsPerSample: 2, nsPerOperation: [2] } },
			})
		).toThrow()
	})
})
