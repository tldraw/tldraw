import { describe, expect, it } from 'vitest'
import { metrics, sizes, workloads, type Workload } from '../../shared/perf'
import { append, normalize } from './perf-history'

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
		cases: (Object.keys(workloads) as Workload[]).flatMap((scenario) =>
			sizes.flatMap((size) =>
				[true, false].map((minimap) => ({ scenario, size, minimap, samples }))
			)
		),
	}
}
describe('public benchmark feed', () => {
	it('publishes medians and only the allowed sample fields', () => {
		const { run, details } = normalize(fixture(), '2026-01-02')
		expect(run.results['zoom-3500-open'].p95).toBe(10)
		expect(details['zoom-3500-open'].map((v) => v.p95)).toEqual([10, 12, 8, 9, 100])
		expect(JSON.stringify({ run, details })).not.toContain('private')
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
	})
	it('keeps history chronological and retries idempotent', () => {
		const a = normalize(fixture(), '2026-01-01').run,
			b = normalize(fixture(), '2026-01-02').run
		expect(append({ version: 1, runs: [b, a] }, a).runs).toEqual([a, b])
	})
})
