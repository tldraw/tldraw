import { Mocked, vi } from 'vitest'
import { Vec } from '../../../primitives/Vec'
import { Editor } from '../../Editor'
import { TLClickEventInfo, TLPointerEventInfo } from '../../types/event-types'
import { ClickManager } from './ClickManager'

// Mock the Editor class
vi.mock('../../Editor')

describe('ClickManager', () => {
	let editor: Mocked<Editor>
	let clickManager: ClickManager
	let mockTimers: any

	const createPointerEvent = (
		name: 'pointer_down' | 'pointer_up' | 'pointer_move',
		point: { x: number; y: number } = { x: 0, y: 0 }
	): TLPointerEventInfo => ({
		type: 'pointer',
		name,
		point,
		pointerId: 1,
		button: 0,
		isPen: false,
		target: 'canvas',
		shiftKey: false,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		accelKey: false,
	})

	beforeEach(() => {
		vi.useFakeTimers()
		mockTimers = {
			setTimeout: vi.fn((fn, delay) => setTimeout(fn, delay)),
			clearTimeout: vi.fn((id) => clearTimeout(id)),
		}

		const mockCurrentScreenPoint = new Vec(0, 0)

		editor = {
			timers: mockTimers,
			dispatch: vi.fn(),
			options: {
				doubleClickDurationMs: 300,
				multiClickDurationMs: 300,
				dragDistanceSquared: 16,
				coarseDragDistanceSquared: 36,
			},
			inputs: {
				getCurrentScreenPoint: vi.fn(() => mockCurrentScreenPoint),
				currentScreenPoint: mockCurrentScreenPoint, // deprecated getter for compatibility
			},
			getInstanceState: vi.fn(() => ({
				isCoarsePointer: false,
			})),
		} as any

		clickManager = new ClickManager(editor)
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.clearAllMocks()
	})

	describe('constructor and initial state', () => {
		it('should initialize with idle state', () => {
			expect(clickManager.clickState).toBe('idle')
		})
	})

	describe('single click behavior', () => {
		it('should handle pointer_down in idle state', () => {
			expect(clickManager.lastPointerInfo).toEqual({})
			const pointerEvent = createPointerEvent('pointer_down', { x: 100, y: 100 })

			const result = clickManager.handlePointerEvent(pointerEvent)

			expect(result).toBe(pointerEvent)
			expect(clickManager.clickState).toBe('pendingDouble')
			expect(clickManager.lastPointerInfo).toBe(pointerEvent)
		})

		it('should handle pointer_up without generating click events in pending state', () => {
			const downEvent = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const upEvent = createPointerEvent('pointer_up', { x: 100, y: 100 })

			clickManager.handlePointerEvent(downEvent)
			expect(clickManager.handlePointerEvent(upEvent)).toBe(upEvent)
			expect(editor.dispatch).not.toHaveBeenCalled()

			expect(clickManager.clickState).toBe('pendingDouble')
		})

		it('should return to idle state after timeout in pendingDouble', () => {
			const pointerEvent = createPointerEvent('pointer_down', { x: 100, y: 100 })

			clickManager.handlePointerEvent(pointerEvent)
			expect(clickManager.clickState).toBe('pendingDouble')

			vi.advanceTimersByTime(350)

			expect(clickManager.clickState).toBe('idle')
		})
	})

	describe('double click detection', () => {
		it('should detect double click on second pointer_down', () => {
			const firstDown = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const secondDown = createPointerEvent('pointer_down', { x: 100, y: 100 })

			clickManager.handlePointerEvent(firstDown)
			const result = clickManager.handlePointerEvent(secondDown) as TLClickEventInfo

			expect(result.type).toBe('click')
			expect(result.name).toBe('double_click')
			expect(result.phase).toBe('down')
			expect(clickManager.clickState).toBe('pendingOverflow')
		})

		it('should generate double_click up event on pointer_up after double_click down', () => {
			const firstDown = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const secondDown = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const secondUp = createPointerEvent('pointer_up', { x: 100, y: 100 })

			clickManager.handlePointerEvent(firstDown)
			clickManager.handlePointerEvent(secondDown)
			const result = clickManager.handlePointerEvent(secondUp) as TLClickEventInfo

			expect(result.type).toBe('click')
			expect(result.name).toBe('double_click')
			expect(result.phase).toBe('up')
		})

		it('should dispatch double_click settle-down event after timeout in pendingOverflow (pointer held)', () => {
			const firstDown = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const secondDown = createPointerEvent('pointer_down', { x: 100, y: 100 })

			clickManager.handlePointerEvent(firstDown)
			clickManager.handlePointerEvent(secondDown)
			// no pointer_up between or after — pointer is still down at settle time

			vi.advanceTimersByTime(350)

			expect(editor.dispatch).toHaveBeenCalledWith(
				expect.objectContaining({
					type: 'click',
					name: 'double_click',
					phase: 'settle-down',
				})
			)
			expect(clickManager.clickState).toBe('idle')
		})

		it('should dispatch double_click settle-up event after timeout in pendingOverflow (pointer released)', () => {
			const down = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const up = createPointerEvent('pointer_up', { x: 100, y: 100 })

			clickManager.handlePointerEvent(down)
			clickManager.handlePointerEvent(up)
			clickManager.handlePointerEvent(down)
			clickManager.handlePointerEvent(up)

			vi.advanceTimersByTime(350)

			expect(editor.dispatch).toHaveBeenCalledWith(
				expect.objectContaining({
					type: 'click',
					name: 'double_click',
					phase: 'settle-up',
				})
			)
			expect(clickManager.clickState).toBe('idle')
		})
	})

	describe('overflow click handling', () => {
		it('should enter overflow on the third pointer_down without emitting another click', () => {
			const firstDown = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const secondDown = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const thirdDown = createPointerEvent('pointer_down', { x: 100, y: 100 })

			clickManager.handlePointerEvent(firstDown)
			clickManager.handlePointerEvent(secondDown)
			const result = clickManager.handlePointerEvent(thirdDown)

			expect(result).toBe(thirdDown)
			expect(clickManager.clickState).toBe('overflow')
		})

		it('should keep overflow active on further clicks', () => {
			const pointerDown = createPointerEvent('pointer_down', { x: 100, y: 100 })

			clickManager.handlePointerEvent(pointerDown) // first
			clickManager.handlePointerEvent(pointerDown) // second (double_click)
			clickManager.handlePointerEvent(pointerDown) // third (overflow)
			const result = clickManager.handlePointerEvent(pointerDown) // fourth

			expect(result).toBe(pointerDown)
			expect(clickManager.clickState).toBe('overflow')
		})

		it('should not emit double_click up events while in overflow', () => {
			const pointerDown = createPointerEvent('pointer_down', { x: 100, y: 100 })
			const pointerUp = createPointerEvent('pointer_up', { x: 100, y: 100 })

			clickManager.handlePointerEvent(pointerDown) // first
			clickManager.handlePointerEvent(pointerDown) // second
			clickManager.handlePointerEvent(pointerDown) // third
			const result = clickManager.handlePointerEvent(pointerUp)

			expect(result).toBe(pointerUp)
			expect(clickManager.clickState).toBe('overflow')
		})

		it('should return to idle after overflow timeout without dispatching a settle event', () => {
			const pointerDown = createPointerEvent('pointer_down', { x: 100, y: 100 })

			clickManager.handlePointerEvent(pointerDown) // first
			clickManager.handlePointerEvent(pointerDown) // second
			clickManager.handlePointerEvent(pointerDown) // third -> overflow

			vi.advanceTimersByTime(350)

			expect(editor.dispatch).not.toHaveBeenCalled()
			expect(clickManager.clickState).toBe('idle')
		})
	})

	describe('timeout behavior and settle events', () => {
		it('uses separate double-click and overflow timeout durations', () => {
			Object.assign(editor.options, { doubleClickDurationMs: 220, multiClickDurationMs: 450 })
			const down = createPointerEvent('pointer_down')
			clickManager.handlePointerEvent(down)
			expect(mockTimers.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 220)
			clickManager.handlePointerEvent(down)
			expect(mockTimers.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 450)
			clickManager.handlePointerEvent(down)
			expect(mockTimers.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 450)
		})
	})

	describe('distance-based click cancellation', () => {
		it('starts a new pending double click when presses are too far apart', () => {
			const firstDown = createPointerEvent('pointer_down', { x: 0, y: 0 })
			const secondDown = createPointerEvent('pointer_down', { x: 50, y: 50 }) // > 40px distance

			clickManager.handlePointerEvent(firstDown)
			expect(clickManager.clickState).toBe('pendingDouble')

			const result = clickManager.handlePointerEvent(secondDown)

			expect(result).toBe(secondDown)
			expect(clickManager.clickState).toBe('pendingDouble') // Reset and started new sequence
		})

		it('should continue sequence if clicks are close enough', () => {
			const firstDown = createPointerEvent('pointer_down', { x: 0, y: 0 })
			const secondDown = createPointerEvent('pointer_down', { x: 5, y: 5 }) // < 40px distance

			clickManager.handlePointerEvent(firstDown)
			const result = clickManager.handlePointerEvent(secondDown) as TLClickEventInfo

			expect(result.type).toBe('click')
			expect(result.name).toBe('double_click')
			expect(clickManager.clickState).toBe('pendingOverflow')
		})
	})

	describe('pointer move cancellation behavior', () => {
		it('should cancel click sequence on significant pointer move', () => {
			const downEvent = createPointerEvent('pointer_down', { x: 0, y: 0 })
			const moveEvent = createPointerEvent('pointer_move', { x: 10, y: 10 })

			const currentScreenPoint = editor.inputs.getCurrentScreenPoint()
			currentScreenPoint.x = 10
			currentScreenPoint.y = 10

			clickManager.handlePointerEvent(downEvent)
			expect(clickManager.clickState).toBe('pendingDouble')

			const result = clickManager.handlePointerEvent(moveEvent)

			expect(result).toBe(moveEvent)
			expect(clickManager.clickState).toBe('idle')
		})

		it('allows a five-pixel drag only for coarse pointers', () => {
			const down = createPointerEvent('pointer_down')
			const move = createPointerEvent('pointer_move', { x: 3, y: 4 })
			clickManager.handlePointerEvent(down)
			clickManager.handlePointerEvent(move)
			expect(clickManager.clickState).toBe('idle')
			editor.getInstanceState.mockReturnValue({
				...editor.getInstanceState(),
				isCoarsePointer: true,
			})
			clickManager.handlePointerEvent(down)
			clickManager.handlePointerEvent(move)
			expect(clickManager.clickState).toBe('pendingDouble')
			clickManager.handlePointerEvent(createPointerEvent('pointer_move', { x: 5, y: 5 }))
			expect(clickManager.clickState).toBe('idle')
		})

		it('passes through idle movement without cancelling again', () => {
			clickManager.handlePointerEvent(createPointerEvent('pointer_down'))
			clickManager.cancelDoubleClickTimeout()
			const move = createPointerEvent('pointer_move', { x: 100, y: 100 })
			const cancel = vi.spyOn(clickManager, 'cancelDoubleClickTimeout')
			try {
				expect(clickManager.handlePointerEvent(move)).toBe(move)
				expect(cancel).not.toHaveBeenCalled()
			} finally {
				cancel.mockRestore()
			}
		})
	})

	describe('cancelDoubleClickTimeout method', () => {
		it('should clear timeout and reset state to idle', () => {
			const pointerDown = createPointerEvent('pointer_down', { x: 100, y: 100 })

			clickManager.handlePointerEvent(pointerDown)
			expect(clickManager.clickState).toBe('pendingDouble')

			expect(vi.getTimerCount()).toBe(1)
			clickManager.cancelDoubleClickTimeout()
			expect(vi.getTimerCount()).toBe(0)

			expect(clickManager.clickState).toBe('idle')
		})

		it('suppresses the settle event after cancellation', () => {
			const pointerDown = createPointerEvent('pointer_down', { x: 100, y: 100 })

			clickManager.handlePointerEvent(pointerDown)
			clickManager.handlePointerEvent(pointerDown) // double click
			expect(clickManager.clickState).toBe('pendingOverflow')

			clickManager.cancelDoubleClickTimeout()

			// Advance time - should not dispatch settle event
			vi.advanceTimersByTime(350)

			expect(editor.dispatch).not.toHaveBeenCalled()
			expect(clickManager.clickState).toBe('idle')
		})
	})
})
