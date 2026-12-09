import { createSentry } from '@tldraw/worker-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScreenshotRequest } from './api'
import { BrowserRenderError } from './errors'
import { runRenderSession } from './render'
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
vi.mock('./render', () => ({ runRenderSession: vi.fn() }))
vi.mock('@tldraw/worker-shared', () => ({ createSentry: vi.fn() }))

const request = {
	payload: { records: [], renderParams: { width: 1200, height: 630 } },
	telemetry: { source: 'queue', reason: 'edit', content: {} },
} as unknown as ScreenshotRequest

function setup() {
	const captureException = vi.fn()
	const setExtras = vi.fn()
	vi.mocked(createSentry).mockReturnValue({
		withScope: (fn: (scope: { setExtras: typeof setExtras }) => void) => fn({ setExtras }),
		captureException,
	} as any)
	vi.mocked(runRenderSession).mockRejectedValue(new Error('Render produced an empty screenshot'))
	const worker = new (RenderWorker as any)({ waitUntil() {} }, {} as Environment) as RenderWorker
	return { worker, captureException, setExtras }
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

	// The bounded reason crosses the RPC boundary; what Browser Run actually said goes to Sentry only.
	it('reports what Browser Run said and returns only the reason', async () => {
		const { worker, captureException, setExtras } = setup()
		const error = new BrowserRenderError({
			status: 422,
			detail: 'Navigation timeout of 45000 ms exceeded',
			durationMs: 45_100,
			timeoutMs: 45_000,
		})
		vi.mocked(runRenderSession).mockRejectedValue(error)

		expect(await worker.screenshot(request)).toEqual({ ok: false, reason: 'browser_timeout' })

		expect(setExtras).toHaveBeenCalledExactlyOnceWith({
			browser_render_status: 422,
			browser_render_detail: 'Navigation timeout of 45000 ms exceeded',
			browser_render_duration_ms: 45_100,
			browser_render_timeout_ms: 45_000,
			browser_render_reason: 'browser_timeout',
		})
		expect(captureException).toHaveBeenCalledExactlyOnceWith(error)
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
