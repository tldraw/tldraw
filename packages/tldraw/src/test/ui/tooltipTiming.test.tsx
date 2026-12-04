import { act, fireEvent, render, screen } from '@testing-library/react'
import { tlenvReactive } from '@tldraw/editor'
import { vi } from 'vitest'
import { Tldraw } from '../../lib/Tldraw'
import {
	hideAllTooltips,
	TldrawUiTooltip,
	TldrawUiTooltipProvider,
} from '../../lib/ui/components/primitives/TldrawUiTooltip'
import { renderTldrawComponentWithEditor } from '../testutils/renderTldrawComponent'

const DELAY = 400
// Radix's skipDelayDuration: how long after a tooltip closes the next one opens without the delay.
const SKIP_DELAY = 300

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
				<TldrawUiTooltip content="Tip M" delayDuration={DELAY} showOnMobile>
					<button data-testid="m">m</button>
				</TldrawUiTooltip>
				<div data-testid="stops-propagation" onPointerDown={(e) => e.stopPropagation()} />
			</Tldraw>
		),
		{ waitForPatterns: false }
	)
	vi.useFakeTimers()
	return result
}

// Radix opens tooltips on pointermove rather than on enter.
const enter = (id: string, init?: { buttons: number }) =>
	fireEvent.pointerMove(screen.getByTestId(id), { pointerType: 'mouse', ...init })
const leave = (id: string) =>
	fireEvent.pointerLeave(screen.getByTestId(id), { pointerType: 'mouse' })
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
		for (let elapsed = 0; elapsed < DELAY * 2; elapsed += 50) {
			wait(50)
			expect(isShowing('Tip A')).toBe(false)
		}
	})

	it('hides a tooltip as soon as the pointer leaves', async () => {
		await setup()
		enter('a')
		wait(DELAY)
		leave('a')
		expect(isShowing('Tip A')).toBe(false)
	})

	it('swaps to a neighbouring tooltip without the delay', async () => {
		await setup()
		enter('a')
		wait(DELAY)
		leave('a')
		wait(SKIP_DELAY - 100)
		enter('b')
		expect(isShowing('Tip B')).toBe(true)
	})

	it('waits for the full delay again once the previous tooltip has been gone a while', async () => {
		await setup()
		enter('a')
		wait(DELAY)
		leave('a')
		wait(SKIP_DELAY)
		enter('b')
		wait(DELAY - 1)
		expect(isShowing('Tip B')).toBe(false)
		wait(1)
		expect(isShowing('Tip B')).toBe(true)
	})

	it('does not show tooltips for controls dragged over', async () => {
		await setup()
		enter('a', { buttons: 1 })
		wait(DELAY)
		expect(isShowing('Tip A')).toBe(false)
	})

	it('hides a tooltip on a press anywhere, even one that stops propagating', async () => {
		await setup()
		enter('a')
		wait(DELAY)
		expect(isShowing('Tip A')).toBe(true)
		fireEvent.pointerDown(screen.getByTestId('stops-propagation'), { pointerType: 'mouse' })
		expect(isShowing('Tip A')).toBe(false)
	})

	it('hides a tooltip with hideAllTooltips', async () => {
		await setup()
		enter('a')
		wait(DELAY)
		act(() => hideAllTooltips())
		expect(isShowing('Tip A')).toBe(false)
	})

	it('shows tooltips at once when the tooltipDelayMs option is 0', async () => {
		await setup({ tooltipDelayMs: 0 })
		enter('a')
		wait(0)
		expect(isShowing('Tip A')).toBe(true)
	})

	describe('with a coarse pointer', () => {
		let prev: ReturnType<typeof tlenvReactive.get>
		beforeEach(() => {
			prev = tlenvReactive.get()
			act(() => tlenvReactive.set({ ...prev, isCoarsePointer: true }))
		})
		afterEach(() => {
			act(() => tlenvReactive.set(prev))
		})

		const tap = (id: string) => {
			fireEvent.pointerDown(screen.getByTestId(id), { pointerType: 'touch' })
			fireEvent.pointerUp(screen.getByTestId(id), { pointerType: 'touch' })
			fireEvent.click(screen.getByTestId(id))
		}

		it('does not show tooltips', async () => {
			await setup()
			enter('a')
			wait(DELAY)
			tap('a')
			wait(DELAY)
			expect(isShowing('Tip A')).toBe(false)
		})

		it('toggles a showOnMobile tooltip on tap', async () => {
			await setup()
			tap('m')
			expect(isShowing('Tip M')).toBe(true)
			tap('m')
			expect(isShowing('Tip M')).toBe(false)
		})
	})

	it('keeps the same element when the tooltips preference is toggled', async () => {
		const { editor } = await setup()
		const before = screen.getByTestId('a')
		act(() => editor.user.updateUserPreferences({ showTooltips: false }))
		expect(screen.getByTestId('a')).toBe(before)
		act(() => editor.user.updateUserPreferences({ showTooltips: true }))
		expect(screen.getByTestId('a')).toBe(before)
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

	it('shows a tooltip after the delay and swaps to a neighbour without it', () => {
		setupWithoutEditor()
		enter('a')
		wait(DELAY - 1)
		expect(isShowing('Tip A')).toBe(false)
		wait(1)
		expect(isShowing('Tip A')).toBe(true)
		leave('a')
		enter('b')
		expect(isShowing('Tip A')).toBe(false)
		expect(isShowing('Tip B')).toBe(true)
	})
})
