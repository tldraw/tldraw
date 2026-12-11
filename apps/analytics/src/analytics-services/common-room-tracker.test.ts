import { CommonRoomTracker } from '../../../../internal/shared/common-room-tracker'
import { commonRoomService } from './common-room'

vi.mock('../../../../internal/shared/common-room-signals', () => ({ COMMON_ROOM_SNIPPET: '' }))
vi.mock('./posthog', () => ({ posthogService: { getCopyIdentity: vi.fn() } }))

test('decorates only vendor page URLs and keeps navigation deduplication through reset', () => {
	const tracker = new CommonRoomTracker()
	const originalUrl = 'https://tldraw.dev/quick-start?utm_source=search#code'
	;(globalThis as any).jsdom.reconfigure({ url: originalUrl })
	const page = vi.fn()
	const replace = vi.fn()
	// eslint-disable-next-line @typescript-eslint/no-deprecated
	const create = document.createElement.bind(document)
	vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
		const element = create(tag, options)
		if (tag === 'iframe') {
			const append = document.body.appendChild.bind(document.body)
			vi.spyOn(document.body, 'appendChild').mockImplementationOnce((child) => {
				const result = append(child)
				const frame = element as HTMLIFrameElement
				vi.spyOn(frame.contentWindow!.history, 'replaceState').mockImplementation(replace)
				const frameDocument = frame.contentDocument!
				// eslint-disable-next-line @typescript-eslint/no-deprecated
				const createFrameElement = frameDocument.createElement.bind(frameDocument)
				vi.spyOn(frameDocument, 'createElement').mockImplementation((frameTag, frameOptions) => {
					if (frameTag === 'script')
						(frame.contentWindow as any).signals = {
							_opts: {},
							page,
							identify: vi.fn(),
							form: vi.fn(),
						}
					return createFrameElement(frameTag, frameOptions)
				})
				return result
			})
		}
		return element
	})
	let visitor = crypto.randomUUID()
	try {
		expect(
			tracker.enable({
				decoratePageUrl: (actualUrl) => {
					const tracked = new URL(actualUrl)
					tracked.searchParams.set('tl_copy_visitor', visitor)
					return tracked.href
				},
			})
		).toBe(true)
		expect(page).toHaveBeenCalledWith(
			`https://tldraw.dev/quick-start?utm_source=search&tl_copy_visitor=${visitor}#code`
		)
		expect(window.location.href).toBe(originalUrl)
		for (const call of replace.mock.calls) expect(call[2]).toBe(originalUrl)
		visitor = crypto.randomUUID()
		tracker.page()
		expect(tracker.reset()).toBe(true)
		expect(page).toHaveBeenCalledTimes(1)
		;(globalThis as any).jsdom.reconfigure({ url: 'https://tldraw.dev/docs?utm_campaign=next' })
		tracker.page()
		expect(page).toHaveBeenCalledTimes(2)
		expect(page).toHaveBeenLastCalledWith(
			`https://tldraw.dev/docs?utm_campaign=next&tl_copy_visitor=${visitor}`
		)
		tracker.disable()
		tracker.page()
		expect(page).toHaveBeenCalledTimes(2)
	} finally {
		tracker.disable()
		vi.restoreAllMocks()
	}
})

test('preserves the referring website in the isolated tracking document', () => {
	const tracker = new CommonRoomTracker()
	const referrer = vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://www.google.com/')
	let vendorReferrer: string | undefined
	// bind selects the deprecated string-options overload; calls below use ElementCreationOptions.
	// eslint-disable-next-line @typescript-eslint/no-deprecated
	const create = document.createElement.bind(document)
	const createElement = vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
		const element = create(tag, options)
		if (tag === 'iframe') {
			const append = document.body.appendChild.bind(document.body)
			vi.spyOn(document.body, 'appendChild').mockImplementationOnce((child) => {
				const result = append(child)
				const frameDocument = (element as HTMLIFrameElement).contentDocument!
				vi.spyOn(
					(element as HTMLIFrameElement).contentWindow!.history,
					'replaceState'
				).mockImplementation(() => {})
				// eslint-disable-next-line @typescript-eslint/no-deprecated
				const createFrameElement = frameDocument.createElement.bind(frameDocument)
				vi.spyOn(frameDocument, 'createElement').mockImplementation((frameTag, frameOptions) => {
					if (frameTag === 'script') vendorReferrer = frameDocument.referrer
					return createFrameElement(frameTag, frameOptions)
				})
				return result
			})
		}
		return element
	})
	try {
		tracker.enable()
		expect(vendorReferrer).toBe('https://www.google.com/')
	} finally {
		tracker.disable()
		createElement.mockRestore()
		referrer.mockRestore()
		vi.restoreAllMocks()
	}
})

test('reports the landing referrer on the first page view after consent and never again', async () => {
	vi.useFakeTimers()
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(null, { status: 202 }))
	)
	;(globalThis as any).jsdom.reconfigure({ url: 'https://tldraw.dev/quick-start' })
	vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://www.github.com/tldraw/tldraw')
	const page = vi.fn()
	// eslint-disable-next-line @typescript-eslint/no-deprecated
	const create = document.createElement.bind(document)
	vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
		const element = create(tag, options)
		if (tag === 'iframe') {
			const append = document.body.appendChild.bind(document.body)
			vi.spyOn(document.body, 'appendChild').mockImplementationOnce((child) => {
				const result = append(child)
				const frame = element as HTMLIFrameElement
				vi.spyOn(frame.contentWindow!.history, 'replaceState').mockImplementation(() => {})
				const frameDocument = frame.contentDocument!
				// eslint-disable-next-line @typescript-eslint/no-deprecated
				const createFrameElement = frameDocument.createElement.bind(frameDocument)
				vi.spyOn(frameDocument, 'createElement').mockImplementation((frameTag, frameOptions) => {
					if (frameTag === 'script')
						(frame.contentWindow as any).signals = {
							_opts: {},
							page,
							identify: vi.fn(),
							form: vi.fn(),
						}
					return createFrameElement(frameTag, frameOptions)
				})
				return result
			})
		}
		return element
	})
	try {
		commonRoomService.initialize()
		// The visitor moves on by client-side navigation while the consent banner is still open.
		window.history.pushState(null, '', '/docs?utm_source=newsletter')
		commonRoomService.enable()
		const visitor = commonRoomService.getCopyVisitorId()
		expect(page.mock.calls).toEqual([
			[
				`https://tldraw.dev/docs?utm_source=newsletter&tl_copy_visitor=${visitor}&tl_ref=github.com`,
			],
		])

		window.history.pushState(null, '', '/pricing')
		vi.advanceTimersByTime(1000)
		expect(page).toHaveBeenCalledTimes(2)
		expect(page).toHaveBeenLastCalledWith(`https://tldraw.dev/pricing?tl_copy_visitor=${visitor}`)

		// Renewed consent reports the current page again, as a new visitor and without the referrer.
		commonRoomService.disable()
		commonRoomService.enable()
		expect(page).toHaveBeenCalledTimes(3)
		expect(page).toHaveBeenLastCalledWith(
			`https://tldraw.dev/pricing?tl_copy_visitor=${commonRoomService.getCopyVisitorId()}`
		)
	} finally {
		commonRoomService.disable()
		await vi.runAllTimersAsync()
		vi.useRealTimers()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	}
})
