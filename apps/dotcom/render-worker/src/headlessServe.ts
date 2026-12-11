import { HEADLESS_SERVE_TIMEOUT_MS, RenderContentSummary, RenderPayload } from './api'
import { writeDataPoint } from './render'
import { Environment } from './types'

// Thumbnails drawn by the headless editor instead of Browser Run, for the boards sync-worker's
// `headless_thumbnails` flag picks. The headless worker draws the board; when it fails, or hasn't
// answered within HEADLESS_SERVE_TIMEOUT_MS, the render falls back to Browser Run, so headless never
// costs a board its thumbnail, only time. See "Serving from headless" in browser-run-thumbnails.md.

/** The headless worker's `screenshot` call, copied from its own contract. Keep them in step by hand. */
export interface HeadlessScreenshotRequest {
	payload: RenderPayload
}

/**
 * Its answer. `reason` is the headless worker's own vocabulary, wider than this worker's
 * RenderFailureReason (`newer_schema`, `unknown_shape`, `image_too_large`, `engine_error`, …): it is
 * only recorded, never returned to sync-worker.
 */
export type HeadlessScreenshotResult = { ok: true; png: Uint8Array } | { ok: false; reason: string }

/** What the headless worker did with a render it was asked to serve, timed by this worker. */
export type HeadlessServe =
	| { ok: true; png: Uint8Array; headlessMs: number }
	| { ok: false; reason: string; headlessMs: number }

/** Asks the headless worker for the board's PNG. Never throws: a failure is its answer. */
export async function screenshotWithHeadless(
	env: Environment,
	payload: RenderPayload
): Promise<HeadlessServe> {
	const headless = env.HEADLESS_WORKER
	if (!headless) return { ok: false, reason: 'not_configured', headlessMs: 0 }
	const startedAt = Date.now()
	let timer: ReturnType<typeof setTimeout> | undefined
	let result: HeadlessScreenshotResult
	try {
		result = await Promise.race([
			headless.screenshot({ payload }),
			new Promise<HeadlessScreenshotResult>((resolve) => {
				timer = setTimeout(
					() => resolve({ ok: false, reason: 'timeout' }),
					HEADLESS_SERVE_TIMEOUT_MS
				)
			}),
		])
	} catch (error) {
		console.error('[render-worker] headless screenshot failed', error)
		result = { ok: false, reason: 'rpc_error' }
	} finally {
		clearTimeout(timer)
	}
	// The call's wall time; the headless worker can't time itself, since a Worker's clock stands still
	// between I/O.
	const headlessMs = Date.now() - startedAt
	if (!result.ok) return { ok: false, reason: result.reason, headlessMs }
	// Browser Run's screenshot is the viewport, so its PNG is always the size asked for. Headless's is
	// sized from its framing, and the shadow has seen the two differ (`size_mismatch`). A picture of the
	// wrong size, or not a PNG at all, would be cached until the board changes, so it falls back.
	const size = pngSize(result.png)
	if (!size) return { ok: false, reason: 'not_png', headlessMs }
	const { width, height } = payload.renderParams
	if (size.width !== width || size.height !== height) {
		return { ok: false, reason: 'size_mismatch', headlessMs }
	}
	return { ok: true, png: result.png, headlessMs }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** A PNG's width and height, from its IHDR chunk, or null for bytes that aren't a PNG. */
export function pngSize(png: Uint8Array): { width: number; height: number } | null {
	if (png.byteLength < 24 || PNG_SIGNATURE.some((byte, i) => png[i] !== byte)) return null
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
	return { width: view.getUint32(16), height: view.getUint32(20) }
}

/**
 * One `render_headless_serve` row per render headless was asked to serve. blob3 `outcome:` is
 * `served` (headless's PNG went back) or `fell_back` (Browser Run was asked instead), blob4
 * `headless:` its reason or `ok`, blob5 `browser:` Browser Run's reason, `ok`, or `none` when it
 * wasn't asked. Doubles, whose order must not change: [headlessMs, browserMs, records, pageShapes,
 * mediaAssets, imageMegapixels], browserMs -1 when Browser Run wasn't asked. No board identity.
 */
export function writeHeadlessServeTelemetry(
	env: Environment,
	{
		headless,
		browser,
		content,
	}: {
		headless: HeadlessServe
		browser: { ok: boolean; reason?: string; browserMs: number } | null
		content: RenderContentSummary
	}
) {
	writeDataPoint(env.MEASURE, env.WORKER_NAME, 'render_headless_serve', {
		blobs: [
			`outcome:${headless.ok ? 'served' : 'fell_back'}`,
			`headless:${headless.ok ? 'ok' : headless.reason}`,
			`browser:${!browser ? 'none' : browser.ok ? 'ok' : browser.reason}`,
		],
		doubles: [
			headless.headlessMs,
			browser?.browserMs ?? -1,
			content.records,
			content.pageShapes,
			content.mediaAssets,
			content.imageMegapixels,
		],
	})
}
