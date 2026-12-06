import { CONSENT_COOKIE_NAME } from './constants'
import { readAttribution } from './utils/attribution'

vi.mock('posthog-js', () => ({
	default: {
		init: vi.fn(),
		opt_in_capturing: vi.fn(),
		opt_out_capturing: vi.fn(),
		clear_opt_in_out_capturing: vi.fn(),
		setPersonProperties: vi.fn(),
		identify: vi.fn(),
		reset: vi.fn(),
		capture: vi.fn(),
		get_property: vi.fn(),
		get_distinct_id: vi.fn(),
		has_opted_out_capturing: vi.fn(() => false),
	},
}))

vi.mock('../../../internal/shared/common-room-tracker', () => ({
	CommonRoomTracker: class {
		enable() {
			return true
		}
		disable() {}
		reset() {
			return true
		}
		page() {}
		form() {}
		identify() {}
	},
}))

async function loadAnalytics({ requiresConsent }: { requiresConsent: boolean }) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => ({ ok: true, json: async () => ({ requires_consent: requiresConsent }) }))
	)
	await import('./index')
}

function clickBannerButton(action: 'accept' | 'opt-out') {
	document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click()
}

beforeEach(() => {
	// Fake timers so each test's navigation poll is dropped with it.
	vi.useFakeTimers()
	vi.resetModules()
	vi.clearAllMocks()
	;(globalThis as any).jsdom.cookieJar.removeAllCookiesSync()
	;(globalThis as any).jsdom.reconfigure({ url: 'https://computer.tldraw.com/?utm_source=google' })
	document.head.innerHTML = ''
	document.body.innerHTML = ''
})

afterEach(() => {
	vi.clearAllTimers()
	vi.useRealTimers()
	vi.unstubAllGlobals()
	;(globalThis as any).jsdom.reconfigure({ url: 'http://localhost:3000/' })
})

describe('tl_attribution consent gate', () => {
	test('writes nothing while the visitor has not chosen, or after they opt out', async () => {
		await loadAnalytics({ requiresConsent: true })
		await vi.waitFor(() => expect(document.querySelector('[data-action="accept"]')).not.toBeNull())
		expect(readAttribution()).toBeNull()
		expect(window.tlanalytics.getAttribution()).toBeNull()

		clickBannerButton('opt-out')
		expect(readAttribution()).toBeNull()
		const { default: posthog } = await import('posthog-js')
		expect(posthog.opt_out_capturing).toHaveBeenCalled()
	})

	test('writes the cookie once the visitor accepts', async () => {
		await loadAnalytics({ requiresConsent: true })
		await vi.waitFor(() => expect(document.querySelector('[data-action="accept"]')).not.toBeNull())

		clickBannerButton('accept')

		expect(readAttribution()?.first).toEqual({
			s: 'google',
			l: 'https://computer.tldraw.com/?utm_source=google',
			t: expect.any(String),
		})
		expect(window.tlanalytics.getAttribution()).toEqual(readAttribution())
	})

	test('removes an existing cookie for a visitor who opted out earlier', async () => {
		document.cookie = `${CONSENT_COOKIE_NAME}=${JSON.stringify({ consent: 'opted-in', optInType: 'manual' })}; Path=/`
		await loadAnalytics({ requiresConsent: true })
		await vi.waitFor(() => expect(readAttribution()).not.toBeNull())

		vi.resetModules()
		document.cookie = `${CONSENT_COOKIE_NAME}=${JSON.stringify({ consent: 'opted-out', optInType: 'manual' })}; Path=/`
		await loadAnalytics({ requiresConsent: true })
		await vi.waitFor(() => expect(readAttribution()).toBeNull())
	})
})

test('fans one action ID out to all copy destinations', async () => {
	await loadAnalytics({ requiresConsent: true })
	const { gtmService } = await import('./analytics-services/gtm')
	const { posthogService } = await import('./analytics-services/posthog')
	const { commonRoomService } = await import('./analytics-services/common-room')
	const spies = [gtmService, posthogService, commonRoomService].map((service) =>
		vi.spyOn(service, 'trackCopyCode').mockImplementation(() => {})
	)
	window.tlanalytics.trackCopyCode({ page_category: 'docs', text_snippet: 'code' })
	const ids = spies.map((spy) => spy.mock.calls[0][0].event_id)
	expect(new Set(ids).size).toBe(1)
	expect(ids[0]).toMatch(/^[a-f0-9-]{36}$/)
	spies.forEach((spy) => spy.mockRestore())
})

test('a late form response cannot identify the next visitor after reset', async () => {
	;(globalThis as any).jsdom.reconfigure({ url: 'https://tldraw.dev/quick-start' })
	await loadAnalytics({ requiresConsent: true })
	await vi.waitFor(() => expect(document.querySelector('[data-action="accept"]')).not.toBeNull())
	clickBannerButton('accept')
	const previousCopyVisitorId = window.tlanalytics.getCopyVisitorId()
	expect(previousCopyVisitorId).toMatch(/^[a-f0-9-]{36}$/)
	window.tlanalytics.reset()
	expect(window.tlanalytics.getCopyVisitorId()).not.toBe(previousCopyVisitorId)
	const { default: posthog } = await import('posthog-js')
	window.tlanalytics.trackFormSubmission({
		enquiry_type: 'sales',
		user_email: 'old-visitor@example.com',
		user_email_sha256: 'old-visitor-hash',
		user_first_name: 'Old',
		user_last_name: 'Visitor',
		prospectId: 'e5707a9e-2487-4d5e-a3a5-e97d0d51bdc3',
		previousCopyVisitorId,
	})
	expect(posthog.identify).not.toHaveBeenCalled()
	window.tlanalytics.trackFormSubmission({
		enquiry_type: 'sales',
		user_email: 'current-visitor@example.com',
		user_email_sha256: 'current-visitor-hash',
		user_first_name: 'Current',
		user_last_name: 'Visitor',
		prospectId: 'e5707a9e-2487-4d5e-a3a5-e97d0d51bdc3',
	})
	expect(posthog.identify).toHaveBeenCalledWith(
		'e5707a9e-2487-4d5e-a3a5-e97d0d51bdc3',
		expect.objectContaining({ email: 'current-visitor@example.com' })
	)
})
