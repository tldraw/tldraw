import { afterEach, describe, expect, it, vi } from 'vitest'
import { RenderContentSummary, RenderPayload } from './api'
import { compareScreenshotInShadow, HeadlessCompareResult } from './headlessShadow'
import { Environment } from './types'

const payload = {
	records: [],
	renderParams: { width: 1200, height: 630 },
} as unknown as RenderPayload
const content: RenderContentSummary = {
	records: 10,
	pageShapes: 4,
	mediaAssets: 1,
	bboxWidth: 800,
	bboxHeight: 400,
	imageMegapixels: 2.5,
}
const png = new Uint8Array([1, 2, 3])

function setup(compare: (request: unknown) => Promise<HeadlessCompareResult>) {
	const writeDataPoint = vi.fn()
	const compareSpy = vi.fn(compare)
	const env = {
		WORKER_NAME: 'staging-tldraw-render-worker',
		MEASURE: { writeDataPoint },
		HEADLESS_WORKER: { compare: compareSpy },
	} as unknown as Environment
	return { env, compareSpy, rows: () => writeDataPoint.mock.calls.map(([row]) => row) }
}

afterEach(() => {
	vi.useRealTimers()
})

describe('compareScreenshotInShadow', () => {
	it('sends the browser PNG and records the diff with both timings and the content', async () => {
		const { env, compareSpy, rows } = setup(async () => ({
			ok: true,
			diff: { fair: 0.0015, strict: 0.04 },
			headless: [1200, 630],
			reference: [1200, 630],
			leftOut: { images: 2, videos: 1, characters: 0 },
		}))
		await compareScreenshotInShadow(env, { payload, content }, { ok: true, png, browserMs: 750 })

		expect(compareSpy).toHaveBeenCalledWith({ payload, reference: png })
		const [row] = rows()
		expect(row.blobs).toEqual([
			'render_shadow_compare',
			'staging-tldraw-render-worker',
			'op:screenshot',
			'reference:browser_run',
			'outcome:ok',
			'browser:ok',
			'headless:ok',
			'diff:compared',
		])
		expect(row.doubles).toEqual([
			0.0015,
			0.04,
			750,
			expect.any(Number),
			10,
			4,
			1,
			2.5,
			2,
			1,
			0,
			-1,
			-1,
			-1,
			-1,
		])
	})

	it('tells a blank Browser Run picture from a compared one, keeping its diff', async () => {
		const { env, rows } = setup(async () => ({
			ok: true,
			diff: { fair: 0.16, strict: 0.2 },
			headless: [1200, 630],
			reference: [1200, 630],
			blankReference: true,
			leftOut: { images: 0, videos: 0, characters: 0 },
		}))
		await compareScreenshotInShadow(env, { payload, content }, { ok: true, png, browserMs: 750 })
		expect(rows()[0].blobs[7]).toBe('diff:reference_blank')
		expect(rows()[0].doubles.slice(0, 2)).toEqual([0.16, 0.2])
	})

	it('records where the difference is, and one row per kind of shape it is on', async () => {
		const { env, rows } = setup(async () => ({
			ok: true,
			diff: {
				fair: 0.01,
				strict: 0.04,
				where: { images: 0.006, html: 0, text: 0.003, other: 0.001 },
				shapes: [
					{ label: 'image', shapes: 2, pixels: 0.2, differing: 0.006 },
					{
						label: 'geo geo rectangle · size m · text · label',
						shapes: 3,
						pixels: 0.05,
						differing: 0.003,
					},
				],
			},
			headless: [1200, 630],
			reference: [1200, 630],
			leftOut: { images: 0, videos: 0, characters: 0 },
		}))
		await compareScreenshotInShadow(env, { payload, content }, { ok: true, png, browserMs: 750 })

		const [compare, ...shapes] = rows()
		expect(compare.doubles.slice(11)).toEqual([0.006, 0, 0.003, 0.001])
		expect(shapes).toEqual([
			{
				blobs: [
					'render_shadow_shapes',
					'staging-tldraw-render-worker',
					'op:screenshot',
					'shape:image',
				],
				doubles: [1, 2, 0.2, 0.006, 0.01],
			},
			{
				blobs: [
					'render_shadow_shapes',
					'staging-tldraw-render-worker',
					'op:screenshot',
					'shape:geo geo rectangle · size m · text · label',
				],
				doubles: [2, 3, 0.05, 0.003, 0.01],
			},
		])
	})

	it('records left-out counts and where as unknown from a headless worker that gives none', async () => {
		const { env, rows } = setup(async () => ({
			ok: true,
			diff: { fair: 0, strict: 0 },
			headless: [1200, 630],
			reference: [1200, 630],
		}))
		await compareScreenshotInShadow(env, { payload, content }, { ok: true, png, browserMs: 750 })
		expect(rows()[0].doubles.slice(8)).toEqual([-1, -1, -1, -1, -1, -1, -1])
		expect(rows()).toHaveLength(1)
	})

	it('still asks headless to draw when the browser failed, without a reference', async () => {
		const { env, compareSpy, rows } = setup(async () => ({
			ok: true,
			diff: null,
			headless: [1200, 630],
			reference: null,
		}))
		await compareScreenshotInShadow(
			env,
			{ payload, content },
			{ ok: false, reason: 'browser_timeout', browserMs: 45_000 }
		)

		expect(compareSpy).toHaveBeenCalledWith({ payload, reference: undefined })
		expect(rows()[0].blobs.slice(4)).toEqual([
			'outcome:browser_failed',
			'browser:browser_timeout',
			'headless:ok',
			'diff:none',
		])
		expect(rows()[0].doubles.slice(0, 3)).toEqual([-1, -1, 45_000])
	})

	it('tells a size mismatch from an unreadable reference when both drew', async () => {
		const mismatch = setup(async () => ({
			ok: true,
			diff: null,
			headless: [1200, 630],
			reference: [2400, 1260],
		}))
		await compareScreenshotInShadow(
			mismatch.env,
			{ payload, content },
			{ ok: true, png, browserMs: 700 }
		)
		expect(mismatch.rows()[0].blobs.slice(4)).toEqual([
			'outcome:ok',
			'browser:ok',
			'headless:ok',
			'diff:size_mismatch',
		])
		expect(mismatch.rows()[0].doubles.slice(0, 2)).toEqual([-1, -1])

		const unreadable = setup(async () => ({
			ok: true,
			diff: null,
			headless: [1200, 630],
			reference: null,
		}))
		await compareScreenshotInShadow(
			unreadable.env,
			{ payload, content },
			{ ok: true, png, browserMs: 700 }
		)
		expect(unreadable.rows()[0].blobs.at(-1)).toBe('diff:unreadable')
	})

	it('records a headless refusal by its reason', async () => {
		const { env, rows } = setup(async () => ({ ok: false, reason: 'page_error' }))
		await compareScreenshotInShadow(env, { payload, content }, { ok: true, png, browserMs: 700 })
		expect(rows()[0].blobs.slice(4)).toEqual([
			'outcome:headless_failed',
			'browser:ok',
			'headless:page_error',
			'diff:none',
		])
	})

	it('records an RPC that throws as a failed compare, not a headless failure', async () => {
		const { env, rows } = setup(async () => {
			throw new Error('worker exploded')
		})
		vi.spyOn(console, 'error').mockImplementation(() => {})
		await expect(
			compareScreenshotInShadow(env, { payload, content }, { ok: true, png, browserMs: 700 })
		).resolves.toBeUndefined()
		expect(rows()[0].blobs.slice(4)).toEqual([
			'outcome:compare_failed',
			'browser:ok',
			'headless:rpc_error',
			'diff:none',
		])
	})

	it('gives up on a compare that never answers', async () => {
		vi.useFakeTimers()
		const { env, rows } = setup(() => new Promise(() => {}))
		const done = compareScreenshotInShadow(
			env,
			{ payload, content },
			{ ok: false, reason: 'browser_failed', browserMs: 10 }
		)
		await vi.advanceTimersByTimeAsync(20_000)
		await done
		expect(rows()[0].blobs.slice(4)).toEqual([
			'outcome:both_failed',
			'browser:browser_failed',
			'headless:timeout',
			'diff:none',
		])
	})

	it('does nothing where the headless worker is unbound', async () => {
		const writeDataPoint = vi.fn()
		const env = { MEASURE: { writeDataPoint } } as unknown as Environment
		await compareScreenshotInShadow(env, { payload, content }, { ok: true, png, browserMs: 700 })
		expect(writeDataPoint).not.toHaveBeenCalled()
	})
})
