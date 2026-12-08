import { act, fireEvent, render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import { Tldraw } from '../../lib/Tldraw'
import {
	hideAllTooltips,
	TldrawUiTooltip,
	TldrawUiTooltipProvider,
} from '../../lib/ui/components/primitives/TldrawUiTooltip'
import { renderTldrawComponentWithEditor } from '../testutils/renderTldrawComponent'

const DELAY = 400
// How long a visible tooltip stays up after the pointer leaves its target.
const LINGER = 300

async function setup(options?: { tooltipDelayMs: number }) {
	const result = await renderTldrawComponentWithEditor(
		(onMount) => (
			<Tldraw onMount={onMount} options={options}>
				<TldrawUiTooltip content="Tip A" delayDuration={options ? undefined : DELAY}>
					<button data-testid="a">a</button>
				</TldrawUiTooltip>
				<TldrawUiTooltip content="Tip B" delayDuration={options ? undefined : DELAY}>
					<button data-testid="b">b</button>
				</TldrawUiTooltip>
			</Tldraw>
		),
		{ waitForPatterns: false }
	)
	vi.useFakeTimers()
	return result
}

const enter = (id: string) => fireEvent.mouseEnter(screen.getByTestId(id))
const leave = (id: string) => fireEvent.mouseLeave(screen.getByTestId(id))
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const isShowing = (text: string) => screen.queryAllByText(text).length > 0

afterEach(() => {
	act(() => hideAllTooltips())
	vi.useRealTimers()
})

describe('tooltip timing', () => {
	it('shows a tooltip once the pointer has rested for the delay', async () => {
		await setup()
		enter('a')
		wait(DELAY - 1)
		expect(isShowing('Tip A')).toBe(false)
		wait(1)
		expect(isShowing('Tip A')).toBe(true)
	})

	it('never shows a tooltip the pointer left before the delay was up', async () => {
		await setup()
		enter('a')
		wait(DELAY - 150)
		leave('a')
		for (let elapsed = 0; elapsed < DELAY + LINGER; elapsed += 50) {
			wait(50)
			expect(isShowing('Tip A')).toBe(false)
		}
	})

	it('restarts the delay when the pointer moves to another target before the first tooltip shows', async () => {
		await setup()
		enter('a')
		wait(DELAY - 100)
		leave('a')
		enter('b')
		wait(DELAY - 1)
		expect(isShowing('Tip A')).toBe(false)
		expect(isShowing('Tip B')).toBe(false)
		wait(1)
		expect(isShowing('Tip B')).toBe(true)
	})

	it('keeps a visible tooltip up briefly after the pointer leaves, then hides it', async () => {
		await setup()
		enter('a')
		wait(DELAY)
		leave('a')
		wait(LINGER - 1)
		expect(isShowing('Tip A')).toBe(true)
		wait(1)
		expect(isShowing('Tip A')).toBe(false)
	})

	it('swaps to a neighbouring tooltip without the delay while one is still up', async () => {
		await setup()
		enter('a')
		wait(DELAY)
		leave('a')
		wait(LINGER - 100)
		enter('b')
		wait(0)
		expect(isShowing('Tip A')).toBe(false)
		expect(isShowing('Tip B')).toBe(true)
	})

	it('waits for the full delay again once the previous tooltip has gone', async () => {
		await setup()
		enter('a')
		wait(DELAY)
		leave('a')
		wait(LINGER)
		enter('b')
		wait(DELAY - 1)
		expect(isShowing('Tip B')).toBe(false)
		wait(1)
		expect(isShowing('Tip B')).toBe(true)
	})

	it('does not show a tooltip when the pointer is pressed during the delay', async () => {
		await setup()
		enter('a')
		wait(DELAY - 100)
		// Without a pointer type the editor takes the press for touch, which hides every tooltip.
		fireEvent.pointerDown(screen.getByTestId('a'), { pointerType: 'mouse' })
		fireEvent.pointerUp(screen.getByTestId('a'), { pointerType: 'mouse' })
		wait(DELAY)
		expect(isShowing('Tip A')).toBe(false)
	})

	it('does not show a tooltip that was hidden with hideAllTooltips during the delay', async () => {
		await setup()
		enter('a')
		wait(DELAY - 100)
		act(() => hideAllTooltips())
		wait(DELAY)
		expect(isShowing('Tip A')).toBe(false)
	})

	it('does not leave cancelled delays tracked by the editor', async () => {
		const { editor } = await setup()
		const scheduled = vi.spyOn(editor.timers, 'setTimeout')
		const clearTimeoutSpy = vi.spyOn(editor.timers, 'clearTimeout')
		try {
			enter('a')
			const index = scheduled.mock.calls.findIndex(([, delay]) => delay === DELAY)
			expect(index).toBeGreaterThanOrEqual(0)
			const handle = scheduled.mock.results[index].value
			wait(DELAY - 100)
			leave('a')
			expect(clearTimeoutSpy).toHaveBeenCalledWith(handle)
			wait(DELAY)
			expect(isShowing('Tip A')).toBe(false)
		} finally {
			scheduled.mockRestore()
			clearTimeoutSpy.mockRestore()
		}
	})

	it('shows tooltips at once when the tooltipDelayMs option is 0', async () => {
		await setup({ tooltipDelayMs: 0 })
		enter('a')
		wait(0)
		expect(isShowing('Tip A')).toBe(true)
	})
})

describe('tooltip timing outside of an editor', () => {
	function setupWithoutEditor() {
		render(
			<TldrawUiTooltipProvider>
				<TldrawUiTooltip content="Tip A" delayDuration={DELAY}>
					<button data-testid="a">a</button>
				</TldrawUiTooltip>
				<TldrawUiTooltip content="Tip B" delayDuration={DELAY}>
					<button data-testid="b">b</button>
				</TldrawUiTooltip>
			</TldrawUiTooltipProvider>
		)
		vi.useFakeTimers()
	}

	it('never shows a tooltip the pointer left before the delay was up', () => {
		setupWithoutEditor()
		enter('a')
		wait(DELAY - 150)
		leave('a')
		wait(DELAY + LINGER)
		expect(isShowing('Tip A')).toBe(false)
	})

	it('swaps to a neighbouring tooltip without the delay', () => {
		setupWithoutEditor()
		enter('a')
		wait(DELAY)
		expect(isShowing('Tip A')).toBe(true)
		// One pointer move from a to b, as the browser reports it.
		fireEvent.mouseOut(screen.getByTestId('a'), { relatedTarget: screen.getByTestId('b') })
		fireEvent.mouseOver(screen.getByTestId('b'), { relatedTarget: screen.getByTestId('a') })
		wait(0)
		expect(isShowing('Tip B')).toBe(true)
	})
})
