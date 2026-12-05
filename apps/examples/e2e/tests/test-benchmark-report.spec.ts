import { test, expect } from '@playwright/test'
import { change, frameStats, median, summarize, validate, type Sample } from '../bench/report'

const sample: Sample = {
	frames: [10, 10],
	idle: [10, 10],
	events: [{}],
	longFrames: [],
	metrics: { inputs: 2, updates: 2, cpuMs: 3 },
}

test.describe('local benchmark reports', () => {
	test('counts missed refresh opportunities and weights FPS by elapsed time', () => {
		expect(frameStats([10, 10, 20, 10], 10)).toEqual({
			p50: 10,
			p95: 20,
			p99: 20,
			worst: 20,
			missedPct: 20,
			fps: 80,
		})
		expect(frameStats([8.3, 8.4, 8.3], 8.33).missedPct).toBe(0)
	})
	test('uses the midpoint for even samples and resists a slow outlier', () => {
		expect(median([4, 1, 3, 2])).toBe(2.5)
		expect(
			summarize([10, 12, 100].map((cpuMs) => ({ ...sample, metrics: { cpuMs } }))).cpuMs
		).toEqual({ value: 12, mad: 2, min: 10, max: 100 })
	})
	test('reports percentage points, relative changes and noise without dividing by zero', () => {
		const a = { value: 10, mad: 1, min: 9, max: 11 },
			b = { ...a, value: 12 }
		expect(change('missedPct', b, a)).toBe('+2.00 pp ~')
		expect(change('cpuMs', a, { ...a, value: 20 })).toBe('-10.00 (-50.00%)')
		expect(change('cpuMs', a, { ...a, value: 0 })).toBe('+10.00')
	})
	test('rejects absent work, missing editor events and invalid counters', () => {
		validate(sample)
		for (const invalid of [
			{ events: [] },
			{ frames: [] },
			{ metrics: { ...sample.metrics, updates: 0 } },
			{ metrics: { ...sample.metrics, inputs: 0 } },
			{ metrics: { ...sample.metrics, cpuMs: NaN } },
		]) {
			expect(() => validate({ ...sample, ...invalid })).toThrow()
		}
		expect(() => frameStats([], 10)).toThrow()
		expect(() => frameStats([0, 10], 10)).toThrow()
	})
})
