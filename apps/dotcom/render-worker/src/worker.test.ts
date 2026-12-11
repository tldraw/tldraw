import { createSentry } from '@tldraw/worker-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScreenshotRequest } from './api'
import { runRenderSession, writeDataPoint } from './render'
import { Environment } from './types'
import { RenderWorker } from './worker'

// The runtime's base class, which does not exist under vitest; it only holds ctx and env.
vi.mock('cloudflare:workers', () => ({
	WorkerEntrypoint: class {
		constructor(
			readonly ctx: unknown,
			readonly env: unknown
		) {}
	},
}))
vi.mock('./render', () => ({ runRenderSession: vi.fn(), writeDataPoint: vi.fn() }))
vi.mock('@tldraw/worker-shared', () => ({ createSentry: vi.fn() }))

const request = {
	payload: { records: [], renderParams: { width: 1200, height: 630 } },
	telemetry: { source: 'queue', reason: 'edit', content: {} },
} as unknown as ScreenshotRequest

function setup() {
	const captureException = vi.fn()
	vi.mocked(createSentry).mockReturnValue({
		withScope: (fn: (scope: { setExtras(): void }) => void) => fn({ setExtras() {} }),
		captureException,
	} as any)
	vi.mocked(runRenderSession).mockRejectedValue(new Error('Render produced an empty screenshot'))
	const worker = new (RenderWorker as any)({ waitUntil() {} }, {} as Environment) as RenderWorker
	return { worker, captureException }
}

afterEach(() => {
	vi.clearAllMocks()
})

describe('RenderWorker.screenshot failure reporting', () => {
	it('reports a failure when the caller does not say a retry follows', async () => {
		const { worker, captureException } = setup()
		expect(await worker.screenshot(request)).toEqual({ ok: false, reason: 'empty_render' })
		expect(captureException).toHaveBeenCalledTimes(1)
	})

	it('reports the last attempt', async () => {
		const { worker, captureException } = setup()
		await worker.screenshot({ ...request, lastAttempt: true })
		expect(captureException).toHaveBeenCalledTimes(1)
	})

	// One failing job should file one event, not one per delivery.
	it('returns the reason without reporting an attempt the caller will retry', async () => {
		const { worker, captureException } = setup()
		expect(await worker.screenshot({ ...request, lastAttempt: false })).toEqual({
			ok: false,
			reason: 'empty_render',
		})
		expect(captureException).not.toHaveBeenCalled()
	})
})

/** The bytes a PNG starts with, signature and IHDR, enough for its size to be read. */
function pngOf(width: number, height: number) {
	const png = new Uint8Array(33)
	png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
	const view = new DataView(png.buffer)
	view.setUint32(8, 13)
	png.set([0x49, 0x48, 0x44, 0x52], 12)
	view.setUint32(16, width)
	view.setUint32(20, height)
	return png
}

describe('RenderWorker.screenshot from headless', () => {
	const png = pngOf(1200, 630)
	const browserPng = new Uint8Array([4, 5, 6])

	function setupHeadless(screenshot: () => Promise<unknown>) {
		const headless = {
			screenshot: vi.fn(screenshot),
			compare: vi.fn(async () => ({ ok: false, reason: 'render_error' })),
		}
		const waitUntil = vi.fn()
		vi.mocked(runRenderSession).mockResolvedValue({
			buffer: browserPng.buffer,
			durationMs: 900,
		} as any)
		const env = { HEADLESS_WORKER: headless } as unknown as Environment
		const worker = new (RenderWorker as any)({ waitUntil }, env) as RenderWorker
		const rows = () =>
			vi.mocked(writeDataPoint).mock.calls.map(([, , name, row]) => ({ name, ...row }))
		return { worker, headless, waitUntil, rows }
	}

	it("serves headless's PNG without asking Browser Run", async () => {
		const { worker, headless, rows } = setupHeadless(async () => ({ ok: true, png }))
		expect(await worker.screenshot({ ...request, headless: true })).toEqual({
			ok: true,
			png,
			renderer: 'headless',
		})
		expect(headless.screenshot).toHaveBeenCalledWith({ payload: request.payload })
		expect(runRenderSession).not.toHaveBeenCalled()
		expect(rows()).toMatchObject([
			{ name: 'render_headless_serve', blobs: ['outcome:served', 'headless:ok', 'browser:none'] },
		])
	})

	it('falls back to Browser Run when headless fails, and compares nothing in shadow', async () => {
		const { worker, waitUntil, rows } = setupHeadless(async () => ({
			ok: false,
			reason: 'newer_schema',
		}))
		expect(await worker.screenshot({ ...request, headless: true, shadow: true })).toEqual({
			ok: true,
			png: browserPng,
			renderer: 'browser_run',
		})
		expect(waitUntil).not.toHaveBeenCalled()
		expect(rows()).toMatchObject([
			{
				name: 'render_headless_serve',
				blobs: ['outcome:fell_back', 'headless:newer_schema', 'browser:ok'],
			},
		])
	})

	it('falls back to Browser Run when headless throws', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {})
		const { worker, rows } = setupHeadless(async () => {
			throw new Error('the RPC dropped')
		})
		expect(await worker.screenshot({ ...request, headless: true })).toMatchObject({
			ok: true,
			renderer: 'browser_run',
		})
		expect(rows()[0].blobs).toEqual(['outcome:fell_back', 'headless:rpc_error', 'browser:ok'])
	})

	it('falls back to Browser Run when headless takes over 10s', async () => {
		vi.useFakeTimers()
		try {
			const { worker, rows } = setupHeadless(() => new Promise(() => {}))
			const result = worker.screenshot({ ...request, headless: true })
			await vi.advanceTimersByTimeAsync(10_000)
			expect(await result).toMatchObject({ ok: true, renderer: 'browser_run' })
			expect(rows()[0].blobs).toEqual(['outcome:fell_back', 'headless:timeout', 'browser:ok'])
		} finally {
			vi.useRealTimers()
		}
	})

	it.each([
		['an empty buffer', new Uint8Array(), 'not_png'],
		['bytes that are not a PNG', new Uint8Array(40).fill(7), 'not_png'],
		['a PNG of another size', pngOf(1200, 700), 'size_mismatch'],
	])('falls back to Browser Run when headless returns %s', async (_, bad, reason) => {
		const { worker, rows } = setupHeadless(async () => ({ ok: true, png: bad }))
		expect(await worker.screenshot({ ...request, headless: true })).toEqual({
			ok: true,
			png: browserPng,
			renderer: 'browser_run',
		})
		expect(rows()[0].blobs).toEqual(['outcome:fell_back', `headless:${reason}`, 'browser:ok'])
	})

	describe('when Browser Run fails after headless did', () => {
		function setupBothFail() {
			const sentry = setup()
			const both = setupHeadless(async () => ({ ok: false, reason: 'render_error' }))
			vi.mocked(runRenderSession).mockRejectedValue(
				new Error('Render produced an empty screenshot')
			)
			return { ...both, captureException: sentry.captureException }
		}

		it("returns Browser Run's reason and records both", async () => {
			const { worker, rows, captureException } = setupBothFail()
			expect(await worker.screenshot({ ...request, headless: true })).toEqual({
				ok: false,
				reason: 'empty_render',
			})
			expect(rows()[0].blobs).toEqual([
				'outcome:fell_back',
				'headless:render_error',
				'browser:empty_render',
			])
			expect(captureException).toHaveBeenCalledTimes(1)
		})

		it('leaves an attempt the caller will retry out of Sentry, as without headless', async () => {
			const { worker, captureException } = setupBothFail()
			await worker.screenshot({ ...request, headless: true, lastAttempt: false })
			expect(captureException).not.toHaveBeenCalled()
		})
	})

	it('leaves headless out of a render it was not asked for', async () => {
		const { worker, headless, waitUntil } = setupHeadless(async () => ({ ok: true, png }))
		expect(await worker.screenshot({ ...request, shadow: true })).toMatchObject({
			ok: true,
			renderer: 'browser_run',
		})
		expect(headless.screenshot).not.toHaveBeenCalled()
		// The shadow still runs for boards headless doesn't serve.
		expect(waitUntil).toHaveBeenCalledTimes(1)
	})
})
