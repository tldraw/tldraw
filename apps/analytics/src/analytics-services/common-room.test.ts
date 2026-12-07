import Cookies from 'js-cookie'
import { createCopyEvent } from '../utils/copy-event'
import { commonRoomService } from './common-room'

const tracker = vi.hoisted(() => ({
	enable: vi.fn(),
	disable: vi.fn(),
	reset: vi.fn(),
	page: vi.fn(),
	form: vi.fn(),
	identify: vi.fn(),
}))
const identity = vi.hoisted(() => ({ getCopyIdentity: vi.fn() }))

vi.mock('./posthog', () => ({ posthogService: identity }))
vi.mock('../../../../internal/shared/common-room-tracker', () => ({
	CommonRoomTracker: class {
		enable = tracker.enable
		disable = tracker.disable
		reset = tracker.reset
		page = tracker.page
		form = tracker.form
		identify = tracker.identify
	},
}))

const online = async () => {
	window.dispatchEvent(new Event('online'))
	await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
	vi.useFakeTimers()
	vi.resetAllMocks()
	// eslint-disable-next-line tldraw/no-direct-storage
	localStorage.clear()
	tracker.enable.mockReturnValue(true)
	tracker.reset.mockReturnValue(true)
	;(globalThis as any).jsdom.reconfigure({ url: 'https://tldraw.dev/quick-start' })
	commonRoomService.initialize()
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(null, { status: 202 }))
	)
})
afterEach(async () => {
	vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 202 }))
	commonRoomService.disable()
	await vi.runAllTimersAsync()
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

test('sends metadata only after consent and removes the visitor ID on withdrawal', async () => {
	const event = createCopyEvent({ page_category: 'docs', text_snippet: 'secret text' })
	commonRoomService.trackCopyCode(event)
	expect(fetch).not.toHaveBeenCalled()
	commonRoomService.enable()
	commonRoomService.trackCopyCode(event)
	expect(fetch).toHaveBeenCalledTimes(1)
	const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)
	const visitorId = Cookies.get('tl_copy_visitor')
	expect(visitorId).toMatch(/\S/)
	expect(body.visitor_id).toBe(visitorId)
	expect(body).toMatchObject({
		event_id: event.event_id,
		event: 'click_copy_code',
		visitor_id: commonRoomService.getCopyVisitorId(),
	})
	expect(JSON.stringify(body)).not.toMatch(/secret text|text_snippet/)
	commonRoomService.disable()
	expect(Cookies.get('tl_copy_visitor')).toBeUndefined()
})

test('waits for the next event rather than a timer, resending the same receipt', async () => {
	commonRoomService.enable()
	vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }))
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'code' }))
	await vi.advanceTimersByTimeAsync(60_000)
	expect(fetch).toHaveBeenCalledTimes(1)
	await online()
	expect(fetch).toHaveBeenCalledTimes(2)
	expect(vi.mocked(fetch).mock.calls[0][1]!.body).toBe(vi.mocked(fetch).mock.calls[1][1]!.body)
	vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 202 }))
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'more' }))
	await vi.advanceTimersByTimeAsync(0)
	expect(fetch).toHaveBeenCalledTimes(4)
	expect(vi.mocked(fetch).mock.calls[2][1]!.body).toBe(vi.mocked(fetch).mock.calls[0][1]!.body)
	await online()
	expect(fetch).toHaveBeenCalledTimes(4)
})

test('withdrawal drops a waiting copy and sends its revocation', async () => {
	commonRoomService.enable()
	vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'code' }))
	await vi.advanceTimersByTimeAsync(0)
	commonRoomService.disable()
	await vi.advanceTimersByTimeAsync(0)
	expect(fetch).toHaveBeenCalledTimes(2)
	expect(JSON.parse(vi.mocked(fetch).mock.calls[1][1]!.body as string).event).toBe(
		'revoke_copy_identity'
	)
	await online()
	expect(fetch).toHaveBeenCalledTimes(2)
})

test('adopts a replacement ID only for the visitor who submitted the form', () => {
	commonRoomService.enable()
	const previousCopyVisitorId = commonRoomService.getCopyVisitorId()
	const copyVisitorId = crypto.randomUUID()
	commonRoomService.trackFormSubmission({
		enquiry_type: 'sales',
		user_email: 'other@example.com',
		previousCopyVisitorId,
		copyVisitorId,
	})
	expect(commonRoomService.getCopyVisitorId()).toBe(copyVisitorId)
	commonRoomService.reset()
	const resetId = commonRoomService.getCopyVisitorId()
	commonRoomService.trackFormSubmission({
		enquiry_type: 'sales',
		user_email: 'other@example.com',
		previousCopyVisitorId,
		copyVisitorId,
	})
	expect(commonRoomService.getCopyVisitorId()).toBe(resetId)
	expect(tracker.form).toHaveBeenCalledTimes(1)
})

test('creates its token before the first native page and never adopts incoming URL identity', () => {
	const incoming = crypto.randomUUID()
	const url = `https://tldraw.dev/quick-start?utm_source=google&tl_copy_visitor=${incoming}&email=private%40example.com#code`
	;(globalThis as any).jsdom.reconfigure({ url })
	let tracked: string | undefined
	tracker.enable.mockImplementationOnce((options) => {
		tracked = options.decoratePageUrl(window.location.href)
		expect(Cookies.get('tl_copy_visitor')).toBe(
			new URL(tracked!).searchParams.get('tl_copy_visitor')
		)
		return true
	})
	commonRoomService.enable()
	const trackedUrl = new URL(tracked!)
	expect(trackedUrl.searchParams.get('tl_copy_visitor')).toBe(commonRoomService.getCopyVisitorId())
	expect(commonRoomService.getCopyVisitorId()).not.toBe(incoming)
	expect(trackedUrl.searchParams.get('utm_source')).toBe('google')
	expect(window.location.href).toBe(url)
	commonRoomService.trackCopyCode(
		createCopyEvent({ page_category: 'docs', text_snippet: 'secret' })
	)
	expect(vi.mocked(fetch).mock.calls[0][1]!.body).not.toMatch(/email|private|secret|utm_source/)
})

test('snapshots PostHog identity once for a copy and reuses it on retries', async () => {
	commonRoomService.enable()
	identity.getCopyIdentity.mockReturnValue({
		posthog_distinct_id: '019b82ce-69f3-74f6-9e12-7c1de184c1dc',
		posthog_is_identified: false,
	})
	vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }))
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'code' }))
	const first = vi.mocked(fetch).mock.calls[0][1]!.body
	await vi.advanceTimersByTimeAsync(0)
	identity.getCopyIdentity.mockReturnValue({
		posthog_distinct_id: 'another-person',
		posthog_is_identified: true,
	})
	await online()
	expect(identity.getCopyIdentity).toHaveBeenCalledOnce()
	expect(vi.mocked(fetch).mock.calls[1][1]!.body).toBe(first)
	expect(JSON.parse(first as string).identity).toEqual({
		posthog_distinct_id: '019b82ce-69f3-74f6-9e12-7c1de184c1dc',
		posthog_is_identified: false,
	})
})

test('revokes the old token before reset and decorates future pages with the new token', () => {
	commonRoomService.enable()
	const oldId = commonRoomService.getCopyVisitorId()
	const decorate = tracker.enable.mock.calls[0][0].decoratePageUrl
	tracker.reset.mockImplementationOnce(() => {
		expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toEqual({
			event: 'revoke_copy_identity',
			visitor_id: oldId,
			timestamp: new Date().toISOString(),
		})
		expect(Cookies.get('tl_copy_visitor')).not.toBe(oldId)
		return true
	})
	commonRoomService.reset()
	expect(commonRoomService.getCopyVisitorId()).not.toBe(oldId)
	expect(new URL(decorate(window.location.href)).searchParams.get('tl_copy_visitor')).toBe(
		commonRoomService.getCopyVisitorId()
	)
})

test.each(['identify', 'form'] as const)(
	'revokes pending passive identity on explicit %s while normal copying keeps its token',
	async (action) => {
		commonRoomService.enable()
		const visitorId = commonRoomService.getCopyVisitorId()
		vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
		commonRoomService.trackCopyCode(
			createCopyEvent({ page_category: 'docs', text_snippet: 'code' })
		)
		const originalCopy = vi.mocked(fetch).mock.calls[0][1]!.body
		if (action === 'identify') commonRoomService.identify('account-id')
		else
			commonRoomService.trackFormSubmission({
				enquiry_type: 'sales',
				user_email: 'known@example.com',
				previousCopyVisitorId: visitorId,
				copyVisitorId: visitorId,
			})
		expect(JSON.parse(vi.mocked(fetch).mock.calls[1][1]!.body as string)).toMatchObject({
			event: 'revoke_copy_identity',
			visitor_id: visitorId,
		})
		expect(commonRoomService.getCopyVisitorId()).toBe(visitorId)
		expect(tracker.reset).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(60_000)
		expect(fetch).toHaveBeenCalledTimes(2)
		await online()
		expect(vi.mocked(fetch).mock.calls[2][1]!.body).toBe(originalCopy)
		expect(JSON.parse(vi.mocked(fetch).mock.calls[2][1]!.body as string)).toMatchObject({
			event: 'click_copy_code',
			visitor_id: visitorId,
		})
	}
)

test('a declined visitor sends no identity, copy, page or revocation requests', () => {
	commonRoomService.disable()
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'code' }))
	commonRoomService.identify('account-id', { email: 'private@example.com' })
	commonRoomService.reset()
	expect(fetch).not.toHaveBeenCalled()
	expect(identity.getCopyIdentity).not.toHaveBeenCalled()
	expect(tracker.enable).not.toHaveBeenCalled()
})

test('an unsendable revocation waits for the next page load, and the copy is not revived', async () => {
	commonRoomService.enable()
	const visitorId = commonRoomService.getCopyVisitorId()
	vi.mocked(fetch).mockRejectedValue(new Error('offline'))
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'code' }))
	commonRoomService.disable()
	await vi.advanceTimersByTimeAsync(10_000)
	expect(fetch).toHaveBeenCalledTimes(2)
	expect(vi.mocked(fetch).mock.calls[1][1]).toMatchObject({ keepalive: true })
	expect(Cookies.get('tl_copy_visitor')).toBeUndefined()
	// eslint-disable-next-line tldraw/no-direct-storage
	const saved = JSON.parse(localStorage.getItem('tl_copy_revocations')!)
	expect(JSON.parse(saved[0])).toMatchObject({
		event: 'revoke_copy_identity',
		visitor_id: visitorId,
	})
	vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 202 }))
	commonRoomService.initialize()
	await vi.advanceTimersByTimeAsync(0)
	expect(fetch).toHaveBeenCalledTimes(3)
	expect(vi.mocked(fetch).mock.calls[2][1]!.body).toBe(saved[0])
	// eslint-disable-next-line tldraw/no-direct-storage
	expect(localStorage.getItem('tl_copy_revocations')).toBeNull()
})

test('renewed consent sends a waiting revocation while the old copy stays cancelled', async () => {
	commonRoomService.enable()
	const oldVisitor = commonRoomService.getCopyVisitorId()
	const timestamp = new Date().toISOString()
	vi.mocked(fetch)
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
		.mockResolvedValueOnce(new Response(null, { status: 202 }))
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'code' }))
	commonRoomService.disable()
	await vi.advanceTimersByTimeAsync(0)
	const revocation = vi.mocked(fetch).mock.calls[1][1]!.body
	commonRoomService.enable()
	const newVisitor = commonRoomService.getCopyVisitorId()
	expect(newVisitor).not.toBe(oldVisitor)
	await vi.advanceTimersByTimeAsync(0)
	expect(fetch).toHaveBeenCalledTimes(3)
	expect(vi.mocked(fetch).mock.calls[2][1]!.body).toBe(revocation)
	expect(commonRoomService.getCopyVisitorId()).toBe(newVisitor)
	expect(JSON.parse(revocation as string)).toEqual({
		event: 'revoke_copy_identity',
		visitor_id: oldVisitor,
		timestamp,
	})
})

test.each([
	[400, false],
	[429, true],
])('settles a revocation on HTTP %s unless it should wait (%s)', async (status, waits) => {
	commonRoomService.enable()
	vi.mocked(fetch).mockResolvedValue(new Response(null, { status }))
	commonRoomService.disable()
	await vi.advanceTimersByTimeAsync(10_000)
	expect(fetch).toHaveBeenCalledTimes(1)
	await online()
	expect(fetch).toHaveBeenCalledTimes(waits ? 2 : 1)
	const requests = vi.mocked(fetch).mock.calls.map((call) => call[1]!.body)
	expect(new Set(requests).size).toBe(1)
	expect(JSON.parse(requests[0] as string).event).toBe('revoke_copy_identity')
})

test.each([202, 400])(
	'an older receiver gets one base-copy fallback, ending on HTTP %s',
	async (status) => {
		commonRoomService.enable()
		identity.getCopyIdentity.mockReturnValue({
			posthog_distinct_id: 'anonymous-id',
			posthog_is_identified: false,
		})
		vi.mocked(fetch)
			.mockResolvedValueOnce(new Response(null, { status: 400 }))
			.mockResolvedValueOnce(new Response(null, { status }))
		const event = createCopyEvent({ page_category: 'docs', text_snippet: 'code' })
		commonRoomService.trackCopyCode(event)
		await vi.advanceTimersByTimeAsync(10000)
		expect(fetch).toHaveBeenCalledTimes(2)
		const original = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)
		const fallback = JSON.parse(vi.mocked(fetch).mock.calls[1][1]!.body as string)
		expect(original.identity).toEqual(identity.getCopyIdentity())
		delete original.identity
		expect(fallback).toEqual(original)
		expect(fallback.event_id).toBe(event.event_id)
	}
)

test('a receiver accepting identity needs no compatibility request', async () => {
	commonRoomService.enable()
	identity.getCopyIdentity.mockReturnValue({
		posthog_distinct_id: 'anonymous-id',
		posthog_is_identified: false,
	})
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'code' }))
	await vi.advanceTimersByTimeAsync(10000)
	expect(fetch).toHaveBeenCalledOnce()
})

test('withdrawal cancels a compatibility fallback awaiting the old receiver response', async () => {
	commonRoomService.enable()
	identity.getCopyIdentity.mockReturnValue({
		posthog_distinct_id: 'anonymous-id',
		posthog_is_identified: false,
	})
	let respond!: (response: Response) => void
	vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (respond = resolve)))
	commonRoomService.trackCopyCode(createCopyEvent({ page_category: 'docs', text_snippet: 'code' }))
	commonRoomService.disable()
	respond(new Response(null, { status: 400 }))
	await vi.advanceTimersByTimeAsync(10000)
	expect(fetch).toHaveBeenCalledTimes(2)
	expect(JSON.parse(vi.mocked(fetch).mock.calls[1][1]!.body as string).event).toBe(
		'revoke_copy_identity'
	)
})
