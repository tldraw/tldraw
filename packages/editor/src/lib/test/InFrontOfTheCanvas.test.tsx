import { act, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import { createTLStore } from '../config/createTLStore'
import { StateNode } from '../editor/tools/StateNode'
import { type TLPointerEventInfo } from '../editor/types/event-types'
import { TldrawEditor } from '../TldrawEditor'

// Mock component that will be placed in front of the canvas
function TestInFrontOfTheCanvas() {
	return (
		<div data-testid="in-front-element">
			<button data-testid="front-button">Click me</button>
			<div data-testid="front-div" style={{ width: 100, height: 100, background: 'red' }} />
		</div>
	)
}

// Tool that tracks events for testing
class TrackingTool extends StateNode {
	static override id = 'tracking'
	static override isLockable = false

	events: Array<{ type: string; pointerId: number }> = []
	override onPointerDown(info: TLPointerEventInfo) {
		this.events.push({ type: 'pointerdown', pointerId: info.pointerId })
	}
	override onPointerUp(info: TLPointerEventInfo) {
		this.events.push({ type: 'pointerup', pointerId: info.pointerId })
	}
}
describe('InFrontOfTheCanvas event handling', () => {
	let tool: TrackingTool
	beforeEach(async () => {
		const store = createTLStore({ shapeUtils: [], bindingUtils: [] })
		await act(async () => {
			render(
				<TldrawEditor
					store={store}
					tools={[TrackingTool]}
					initialState="tracking"
					components={{ InFrontOfTheCanvas: TestInFrontOfTheCanvas }}
					onMount={(editor) => {
						tool = editor.getCurrentTool() as TrackingTool
					}}
				/>
			)
		})
		expect(tool).toBeInstanceOf(TrackingTool)
	})
	it.each([
		['mouse', 'front-button'],
		['touch', 'front-div'],
	])(
		'routes %s pointers only to the canvas before and after a foreground interaction',
		(pointerType, frontId) => {
			const canvas = screen.getByTestId('canvas')
			function press(target: HTMLElement, pointerId: number) {
				const init = { pointerType, pointerId, button: 0, clientX: 10, clientY: 20, bubbles: true }
				fireEvent.pointerDown(target, init)
				fireEvent.pointerUp(target, init)
			}
			press(canvas, 1)
			expect(tool.events).toEqual([
				{ type: 'pointerdown', pointerId: 1 },
				{ type: 'pointerup', pointerId: 1 },
			])
			tool.events.length = 0
			press(screen.getByTestId(frontId), 2)
			expect(tool.events).toEqual([])
			press(canvas, 3)
			expect(tool.events).toEqual([
				{ type: 'pointerdown', pointerId: 3 },
				{ type: 'pointerup', pointerId: 3 },
			])
		}
	)
	it.each(['touchStart', 'touchEnd'] as const)(
		'prevents default on canvas %s but leaves the foreground alone',
		(kind) => {
			function dispatch(target: HTMLElement) {
				const event = createEvent[kind](target, {
					bubbles: true,
					cancelable: true,
					touches: kind === 'touchStart' ? [{ clientX: 50, clientY: 50 }] : [],
				})
				const preventDefault = vi.spyOn(event, 'preventDefault')
				fireEvent(target, event)
				return preventDefault.mock.calls.length
			}
			expect(dispatch(screen.getByTestId('canvas'))).toBeGreaterThan(0)
			expect(dispatch(screen.getByTestId('front-div'))).toBe(0)
		}
	)
})
