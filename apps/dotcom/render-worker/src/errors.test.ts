import { describe, expect, it } from 'vitest'
import { BrowserRenderError, browserRenderContextOf, classifyScreenshotFailure } from './errors'

function makeBrowserRenderError(
	overrides: Partial<ConstructorParameters<typeof BrowserRenderError>[0]> = {}
) {
	return new BrowserRenderError({
		status: 422,
		detail: undefined,
		durationMs: 1_000,
		timeoutMs: 45_000,
		...overrides,
	})
}

describe('BrowserRenderError', () => {
	// Sentry groups on the message, so the detail has to stay off it: a body that names the failing
	// asset would turn one recurring issue into a new one per distinct string.
	it('keeps the status-only message that Sentry groups on', () => {
		const error = makeBrowserRenderError({ detail: 'Navigation timeout of 45000 ms exceeded' })
		expect(error.message).toBe('Browser Rendering screenshot failed (422)')
	})
})

describe('classifyScreenshotFailure', () => {
	// 422 is Cloudflare's answer to a crashed page, an out-of-memory render, and every one of its
	// timers expiring alike, so the status can't split them and the response body has to.
	it('reads the timer out of the response body', () => {
		const error = makeBrowserRenderError({
			detail: 'Navigation timeout of 45000 ms exceeded',
			durationMs: 900,
		})
		expect(classifyScreenshotFailure(error)).toBe('browser_timeout')
	})

	// The other half of the same 422: our own render page marked data-thumbnail-error, the capture
	// selector (success-only) was therefore absent, and the call came back long before the budget.
	it('classifies an early failure with no timer named as a render failure', () => {
		const error = makeBrowserRenderError({
			detail: 'Element with selector "body[data-thumbnail-ready=\\"true\\"]" not found',
			durationMs: 3_000,
		})
		expect(classifyScreenshotFailure(error)).toBe('browser_failed')
	})

	// Fallback for a body that says nothing useful: a call that spent essentially the whole budget
	// waited a timer out, whatever it was called.
	it('falls back to the elapsed budget when the body names no timer', () => {
		expect(classifyScreenshotFailure(makeBrowserRenderError({ durationMs: 44_000 }))).toBe(
			'browser_timeout'
		)
		expect(classifyScreenshotFailure(makeBrowserRenderError({ durationMs: 5_000 }))).toBe(
			'browser_failed'
		)
	})

	it('keeps classifying the untyped errors the render still throws', () => {
		expect(classifyScreenshotFailure(new Error('Browser Rendering is not configured.'))).toBe(
			'not_configured'
		)
		expect(classifyScreenshotFailure(new Error('Render produced an empty screenshot'))).toBe(
			'empty_render'
		)
		expect(classifyScreenshotFailure(new Error('something else entirely'))).toBe('render_error')
	})
})

describe('browserRenderContextOf', () => {
	// Without this the report says only "Browser Rendering screenshot failed (422)", which is equally
	// true of a crashed page, an OOM render and a timeout — the whole point of reporting is to know
	// which.
	it('carries the cause Cloudflare gave', () => {
		const error = makeBrowserRenderError({
			detail: 'Navigation timeout of 45000 ms exceeded',
			durationMs: 45_100,
		})

		expect(browserRenderContextOf(error)).toEqual({
			browser_render_status: 422,
			browser_render_detail: 'Navigation timeout of 45000 ms exceeded',
			browser_render_duration_ms: 45_100,
			browser_render_timeout_ms: 45_000,
			browser_render_reason: 'browser_timeout',
		})
	})

	// An empty body is itself a fact worth seeing, so it is recorded rather than omitted.
	it('records the absence of a response body', () => {
		expect(browserRenderContextOf(makeBrowserRenderError())).toMatchObject({
			browser_render_detail: '(no response body)',
		})
	})

	it('leaves errors that are not render failures alone', () => {
		expect(browserRenderContextOf(new Error('Render produced an empty screenshot'))).toBeNull()
	})
})
