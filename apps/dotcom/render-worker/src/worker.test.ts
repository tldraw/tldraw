import { createSentry } from '@tldraw/worker-shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScreenshotRequest } from './api'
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
