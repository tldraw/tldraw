import { ExportDelay } from './ExportDelay'

const MAX_DELAY_MS = 5000

beforeEach(() => {
	vi.useFakeTimers()
})

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

describe('ExportDelay', () => {
	it('leaves no timer running once everything has resolved', async () => {
		const delay = new ExportDelay(MAX_DELAY_MS)
		delay.waitUntil(Promise.resolve())
		const resolved = delay.resolve()
		await vi.advanceTimersByTimeAsync(1)
		await resolved
		expect(vi.getTimerCount()).toBe(0)
	})

	it('leaves no timer running when the export fails', async () => {
		const delay = new ExportDelay(MAX_DELAY_MS)
		delay.waitUntil(new Promise(() => {}))
		const resolved = delay.resolve()
		delay.fail(new Error('broken shape'))
		await expect(resolved).rejects.toThrow('broken shape')
		expect(vi.getTimerCount()).toBe(0)
	})

	it('stops waiting after the maximum delay', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
		const delay = new ExportDelay(MAX_DELAY_MS)
		delay.waitUntil(new Promise(() => {}))
		let isDone = false
		const resolved = delay.resolve().then(() => (isDone = true))
		await vi.advanceTimersByTimeAsync(MAX_DELAY_MS - 1)
		expect(isDone).toBe(false)
		await vi.advanceTimersByTimeAsync(1)
		await resolved
		expect(warn).toHaveBeenCalledWith('[tldraw] Export delay timed out after 5000ms')
		expect(vi.getTimerCount()).toBe(0)
	})
})
