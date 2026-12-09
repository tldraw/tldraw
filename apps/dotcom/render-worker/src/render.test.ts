import { THUMBNAIL_RENDER_GLOBAL, THUMBNAIL_RENDER_TIMEOUT_MS } from '@tldraw/dotcom-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RenderContentSummary, RenderPayload } from './api'
import { BrowserRenderError, classifyScreenshotFailure } from './errors'
import { runRenderSession } from './render'
import { Environment } from './types'

const payload = {
	error: false,
	records: [{ id: 'page:one', typeName: 'page' }],
	schema: { schemaVersion: 2, sequences: {} },
	renderParams: { camera: 'content', x: 0, y: 0, z: 1, width: 1200, height: 630, theme: 'light' },
} as unknown as RenderPayload
const content: RenderContentSummary = {
	records: 10,
	pageShapes: 4,
	mediaAssets: 1,
	bboxWidth: 800,
	bboxHeight: 400,
	imageMegapixels: 2.5,
}
const session = { source: 'queue', mode: 'screenshot', reason: 'edit' } as const

function setup(
	quickAction: () => Promise<Response>,
	overrides: Partial<Record<keyof Environment, unknown>> = {}
) {
	const writeDataPoint = vi.fn()
	const browser = { quickAction: vi.fn(quickAction) }
	const env = {
		WORKER_NAME: 'staging-tldraw-render-worker',
		RENDER_PAGE_ORIGIN: 'https://staging.tldraw.com',
		BROWSER: browser,
		MEASURE: { writeDataPoint },
		...overrides,
	} as unknown as Environment
	return {
		browser,
		render: () => runRenderSession(env, { session, payload, content }),
		rows: () => writeDataPoint.mock.calls.map(([row]) => row),
		// The ledger's columns by name, for the tests that are not pinning their positions.
		sessions: () =>
			writeDataPoint.mock.calls.map(([{ blobs, doubles }]) => ({
				outcome: blobs[4].replace('outcome:', ''),
				page: blobs[6].replace('page:', ''),
				durationMs: doubles[2],
				browserMsUsed: doubles[3],
			})),
	}
}

const png = (init?: ResponseInit) => new Response(new Uint8Array([1, 2, 3]), init)
const refusal = (body: string) => new Response(body, { status: 422 })

afterEach(() => {
	vi.useRealTimers()
})

describe('runRenderSession', () => {
	it('asks Browser Run for a screenshot of the render page, with the board pushed in', async () => {
		const { browser, render } = setup(async () => png())

		await render()

		expect(browser.quickAction).toHaveBeenCalledTimes(1)
		const [action, body] = browser.quickAction.mock.calls[0] as unknown as [
			string,
			{ url: string; addScriptTag: { content: string }[] },
		]
		expect(action).toBe('screenshot')
		const url = new URL(body.url)
		expect(url.origin).toBe('https://staging.tldraw.com')
		// Without the announcement the page would not wait for the push.
		expect(url.searchParams.get('push')).toBe('1')
		const page: Record<string, unknown> = {}
		new Function('window', body.addScriptTag[0].content)(page)
		expect(page[THUMBNAIL_RENDER_GLOBAL]).toEqual(payload)
	})

	// Dashboards read these columns by position, so the whole row is pinned.
	it('returns the PNG and writes one ledger row for the session', async () => {
		const { render, rows } = setup(async () => png({ headers: { 'X-Browser-Ms-Used': '1234' } }))

		const { buffer } = await render()

		expect(new Uint8Array(buffer)).toEqual(new Uint8Array([1, 2, 3]))
		expect(rows()).toEqual([
			{
				blobs: [
					'browser_run_session',
					'staging-tldraw-render-worker',
					'source:queue',
					'mode:screenshot',
					'outcome:ok',
					'reason:edit',
					'page:reached',
					'capture:export',
					'transport:push',
				],
				doubles: [1200, 630, expect.any(Number), 1234, 10, 4, 1, 800, 400, expect.any(Number), 2.5],
			},
		])
	})

	// Browser Run answers 422 for a crashed page, an out-of-memory render and every one of its timers
	// alike, so the reason code has to come from the response body. Classify on the status alone and
	// every timeout files as `browser_failed`, leaving the dashboard's timeout rate structurally zero.
	it('classifies a Browser Run timeout from the response body, not the status', async () => {
		const { render, sessions } = setup(async () =>
			refusal(
				JSON.stringify({
					success: false,
					errors: [{ code: 500, message: 'Navigation timeout of 45000 ms exceeded' }],
				})
			)
		)

		const error = await render().catch((e) => e)

		expect(error).toBeInstanceOf(BrowserRenderError)
		// The unbounded original is kept for Sentry, the only place that says what went wrong.
		expect(error).toMatchObject({
			status: 422,
			detail: 'Navigation timeout of 45000 ms exceeded',
		})
		expect(classifyScreenshotFailure(error)).toBe('browser_timeout')
		expect(sessions().map((row) => row.outcome)).toEqual(['browser_timeout'])
	})

	// The same 422 with a different cause: the render page marked data-thumbnail-error, so the
	// success-only capture selector was absent and the call came back early.
	it('classifies an early 422 as a render failure', async () => {
		const { render, sessions } = setup(async () =>
			refusal('Element not found: body[data-thumbnail-ready="true"]')
		)

		const error = await render().catch((e) => e)

		expect(error.detail).toBe('Element not found: body[data-thumbnail-ready="true"]')
		expect(classifyScreenshotFailure(error)).toBe('browser_failed')
		expect(sessions().map((row) => row.outcome)).toEqual(['browser_failed'])
	})

	// A failed capture created a browser and held it, sometimes for the whole timeout. Leaving it off
	// the ledger would understate what the render path costs.
	it('puts a failed render on the session ledger, and nothing where no browser ran', async () => {
		const failed = setup(async () => refusal('boom'))

		await expect(failed.render()).rejects.toBeInstanceOf(BrowserRenderError)

		expect(failed.rows()).toEqual([
			{
				blobs: [
					'browser_run_session',
					'staging-tldraw-render-worker',
					'source:queue',
					'mode:screenshot',
					'outcome:browser_failed',
					'reason:edit',
					// Pushed, so the page never fetches: with no stamp, nothing says where this died.
					'page:unknown',
					'capture:export',
					'transport:push',
				],
				doubles: [1200, 630, expect.any(Number), 0, 10, 4, 1, 800, 400, expect.any(Number), 2.5],
			},
		])

		const unbound = setup(async () => png(), { BROWSER: undefined })
		const unboundError = await unbound.render().catch((e) => e)
		expect(classifyScreenshotFailure(unboundError)).toBe('not_configured')
		expect(unbound.rows()).toEqual([])

		const noPage = setup(async () => png(), { RENDER_PAGE_ORIGIN: undefined })
		const noPageError = await noPage.render().catch((e) => e)
		expect(classifyScreenshotFailure(noPageError)).toBe('not_configured')
		expect(noPage.browser.quickAction).not.toHaveBeenCalled()
		expect(noPage.rows()).toEqual([])
	})

	// A body stream that fails outright is still a session that existed and spent: it must land on
	// the ledger like any other died session, not vanish because the error left the transport as a
	// raw stream error instead of a Browser Run refusal.
	it('puts a failed body read on the session ledger', async () => {
		const { render, sessions } = setup(async () => {
			const response = png()
			response.arrayBuffer = () => Promise.reject(new TypeError('network connection lost'))
			return response
		})

		const error = await render().catch((e) => e)

		expect(error).toBeInstanceOf(BrowserRenderError)
		expect(error.detail).toContain('network connection lost')
		expect(sessions().map((row) => row.outcome)).toEqual(['browser_failed'])
	})

	// The session ran to completion, so the spend is real even though nothing usable came back.
	it('files an empty capture as empty_render, with its spend', async () => {
		const { render, sessions } = setup(
			async () => new Response(new Uint8Array(), { headers: { 'X-Browser-Ms-Used': '900' } })
		)

		const error = await render().catch((e) => e)

		expect(classifyScreenshotFailure(error)).toBe('empty_render')
		expect(sessions()).toEqual([
			expect.objectContaining({ outcome: 'empty_render', page: 'reached', browserMsUsed: 900 }),
		])
	})

	// A ledger that cannot be written must not turn a good render into a failed one.
	it('returns the capture when the ledger write throws', async () => {
		const { render } = setup(async () => png(), {
			MEASURE: {
				writeDataPoint() {
					throw new Error('dataset unavailable')
				},
			},
		})

		expect(new Uint8Array((await render()).buffer)).toEqual(new Uint8Array([1, 2, 3]))
	})

	describe('the whole-call deadline', () => {
		// The pipeline prices a capture at one THUMBNAIL_RENDER_TIMEOUT_MS. The quick action's own
		// timers are per phase and allow roughly twice that, so only this deadline makes it a ceiling.
		it('abandons a capture at the render timeout instead of waiting out both quick action timers', async () => {
			vi.useFakeTimers()
			// A capture that never returns: the shape of a page stalling through both phases.
			const { render, sessions } = setup(() => new Promise<never>(() => {}))

			const failure = render().catch((e) => e)
			await vi.advanceTimersByTimeAsync(THUMBNAIL_RENDER_TIMEOUT_MS)
			const error = await failure

			expect(error).toBeInstanceOf(BrowserRenderError)
			expect(classifyScreenshotFailure(error)).toBe('browser_timeout')
			// The abandoned session spent its whole budget holding a browser; the ledger records that
			// rather than losing the session that cost the most.
			expect(sessions()).toEqual([
				{
					outcome: 'browser_timeout',
					durationMs: THUMBNAIL_RENDER_TIMEOUT_MS,
					page: 'unknown',
					browserMsUsed: 0,
				},
			])
		})

		it('does not abandon a capture that answers just inside the timeout', async () => {
			vi.useFakeTimers()
			const { render, sessions } = setup(
				() =>
					new Promise<Response>((resolve) =>
						setTimeout(() => resolve(png()), THUMBNAIL_RENDER_TIMEOUT_MS - 1)
					)
			)

			const capture = render()
			await vi.advanceTimersByTimeAsync(THUMBNAIL_RENDER_TIMEOUT_MS - 1)
			await capture
			// The deadline's timer is cleared, not left to fire after the answer.
			await vi.advanceTimersByTimeAsync(THUMBNAIL_RENDER_TIMEOUT_MS)

			expect(vi.getTimerCount()).toBe(0)
			expect(sessions().map((row) => row.outcome)).toEqual(['ok'])
		})

		// The ceiling has to cover the body read too: a 200 whose headers arrive in time but whose body
		// stream then stalls would otherwise hold the caller's delivery unbounded.
		it('abandons a capture whose response body stalls after the headers arrive', async () => {
			vi.useFakeTimers()
			const { render, sessions } = setup(async () => {
				const response = png()
				response.arrayBuffer = () => new Promise<never>(() => {})
				return response
			})

			const failure = render().catch((e) => e)
			await vi.advanceTimersByTimeAsync(THUMBNAIL_RENDER_TIMEOUT_MS)

			expect(classifyScreenshotFailure(await failure)).toBe('browser_timeout')
			expect(sessions().map((row) => row.outcome)).toEqual(['browser_timeout'])
		})
	})
})
