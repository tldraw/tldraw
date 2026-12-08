import { Mock, Mocked, vi } from 'vitest'
import { Box } from '../../../primitives/Box'
import { Vec } from '../../../primitives/Vec'
import { Editor } from '../../Editor'
import { EdgeScrollManager } from './EdgeScrollManager'

// Mock the Editor class
vi.mock('../../Editor')

describe('EdgeScrollManager', () => {
	let editor: Mocked<
		Editor & {
			user: { getEdgeScrollSpeed: Mock }
			getCamera: Mock
			getCameraOptions: Mock
			getZoomLevel: Mock
			getViewportScreenBounds: Mock
		}
	>
	let edgeScrollManager: EdgeScrollManager
	let mockInputs: {
		_currentScreenPoint: Vec
		currentScreenPoint: Vec
		getCurrentScreenPoint(): Vec
		setCurrentScreenPoint(value: Vec): void
		_isDragging: boolean
		isDragging: boolean
		getIsDragging(): boolean
		setIsDragging(value: boolean): void
		_isPanning: boolean
		isPanning: boolean
		getIsPanning(): boolean
		setIsPanning(value: boolean): void
	}

	beforeEach(() => {
		// Create a mock inputs object with writable properties and getters
		mockInputs = {
			_currentScreenPoint: new Vec(500, 300),
			get currentScreenPoint() {
				return this._currentScreenPoint
			},
			getCurrentScreenPoint() {
				return this._currentScreenPoint
			},
			setCurrentScreenPoint(value: Vec) {
				this._currentScreenPoint = value
			},
			_isDragging: true,
			get isDragging() {
				return this._isDragging
			},
			getIsDragging() {
				return this._isDragging
			},
			setIsDragging(value: boolean) {
				this._isDragging = value
			},
			_isPanning: false,
			get isPanning() {
				return this._isPanning
			},
			getIsPanning() {
				return this._isPanning
			},
			setIsPanning(value: boolean) {
				this._isPanning = value
			},
		}

		editor = {
			options: {
				edgeScrollDelay: 200,
				edgeScrollEaseDuration: 200,
				edgeScrollSpeed: 25,
				edgeScrollDistance: 8,
				coarsePointerWidth: 12,
			},
			inputs: mockInputs as unknown as Editor['inputs'],
			user: {
				getEdgeScrollSpeed: vi.fn(() => 1),
			},
			getViewportScreenBounds: vi.fn(() => new Box(0, 0, 1000, 600)),
			getInstanceState: vi.fn(() => ({
				isCoarsePointer: false,
				insets: [false, false, false, false], // [top, right, bottom, left]
			})),
			getCameraOptions: vi.fn(() => ({
				isLocked: false,
				panSpeed: 1,
				zoomSpeed: 1,
				zoomSteps: [1],
				wheelBehavior: 'pan' as const,
			})),
			getZoomLevel: vi.fn(() => 1),
			getCamera: vi.fn(() => new Vec(0, 0, 1)),
			setCamera: vi.fn(),
		} as unknown as Mocked<
			Editor & {
				user: { getEdgeScrollSpeed: Mock }
				getCamera: Mock
				getCameraOptions: Mock
				getZoomLevel: Mock
				getViewportScreenBounds: Mock
			}
		>

		edgeScrollManager = new EdgeScrollManager(editor)
	})

	afterEach(() => {
		vi.clearAllMocks()
	})

	function measureLeftScroll({ x = 5, width = 1000, speed = 1, zoom = 1, elapsed = 300 } = {}) {
		editor.user.getEdgeScrollSpeed.mockReturnValue(speed)
		editor.getViewportScreenBounds.mockReturnValue(new Box(0, 0, width, 600))
		editor.getZoomLevel.mockReturnValue(zoom)
		editor.setCamera.mockClear()
		mockInputs.setCurrentScreenPoint(new Vec(x, 300))
		new EdgeScrollManager(editor).updateEdgeScrolling(elapsed)
		expect(editor.setCamera).toHaveBeenCalledTimes(1)
		const delta = editor.setCamera.mock.calls[0][0].x
		expect(Number.isFinite(delta)).toBe(true)
		expect(delta).toBeGreaterThan(0)
		return delta
	}

	describe('basic edge scrolling behavior', () => {
		it('should not trigger edge scrolling when pointer is in center', () => {
			mockInputs.setCurrentScreenPoint(new Vec(500, 300))

			edgeScrollManager.updateEdgeScrolling(300)
			expect(edgeScrollManager.getIsEdgeScrolling()).toBe(false)

			expect(editor.setCamera).not.toHaveBeenCalled()
		})

		it('should start edge scrolling when pointer is near edge', () => {
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))

			// Should not scroll immediately due to delay
			edgeScrollManager.updateEdgeScrolling(16)
			expect(editor.setCamera).not.toHaveBeenCalled()

			// Should scroll after delay
			edgeScrollManager.updateEdgeScrolling(200)
			expect(editor.setCamera).toHaveBeenCalled()
		})

		it('should stop edge scrolling when pointer moves away from edge', () => {
			// Start edge scrolling near edge
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))
			edgeScrollManager.updateEdgeScrolling(300)
			expect(editor.setCamera).toHaveBeenCalled()

			// Move pointer to center - should stop scrolling
			editor.setCamera.mockClear()
			mockInputs.setCurrentScreenPoint(new Vec(500, 300))
			edgeScrollManager.updateEdgeScrolling(16)

			expect(editor.setCamera).not.toHaveBeenCalled()
		})

		it('should start easing after the edge scroll delay', () => {
			mockInputs.setCurrentScreenPoint(new Vec(0, 300))

			edgeScrollManager.updateEdgeScrolling(200)
			expect(editor.setCamera).not.toHaveBeenCalled()

			// 20ms into a 200ms cubic ease, the speed factor is 0.1³.
			edgeScrollManager.updateEdgeScrolling(20)
			expect((editor.setCamera.mock.calls[0][0] as Vec).x).toBeCloseTo(0.03)

			editor.setCamera.mockClear()

			// The ease reaches full speed 200ms after the delay.
			edgeScrollManager.updateEdgeScrolling(180)
			expect((editor.setCamera.mock.calls[0][0] as Vec).x).toBeCloseTo(270)
		})
	})

	describe('edge proximity detection', () => {
		it('should detect left edge proximity', () => {
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))
			edgeScrollManager.updateEdgeScrolling(300) // Enough to trigger after delay

			expect(editor.setCamera).toHaveBeenCalled()
			const callArgs = editor.setCamera.mock.calls[0][0] as Vec
			expect(callArgs.x).toBeGreaterThan(0) // Should scroll right when near left edge
		})

		it('should detect right edge proximity', () => {
			mockInputs.setCurrentScreenPoint(new Vec(995, 300))
			edgeScrollManager.updateEdgeScrolling(300)

			expect(editor.setCamera).toHaveBeenCalled()
			const callArgs = editor.setCamera.mock.calls[0][0] as Vec
			expect(callArgs.x).toBeLessThan(0) // Should scroll left when near right edge
		})

		it('should detect top edge proximity', () => {
			mockInputs.setCurrentScreenPoint(new Vec(500, 5))
			edgeScrollManager.updateEdgeScrolling(300)

			expect(editor.setCamera).toHaveBeenCalled()
			const callArgs = editor.setCamera.mock.calls[0][0] as Vec
			expect(callArgs.y).toBeGreaterThan(0) // Should scroll down when near top edge
		})

		it('should detect bottom edge proximity', () => {
			mockInputs.setCurrentScreenPoint(new Vec(500, 595))
			edgeScrollManager.updateEdgeScrolling(300)

			expect(editor.setCamera).toHaveBeenCalled()
			const callArgs = editor.setCamera.mock.calls[0][0] as Vec
			expect(callArgs.y).toBeLessThan(0) // Should scroll up when near bottom edge
		})

		it('should handle corner proximity (both x and y)', () => {
			mockInputs.setCurrentScreenPoint(new Vec(5, 5))
			edgeScrollManager.updateEdgeScrolling(300)

			expect(editor.setCamera).toHaveBeenCalled()
			const callArgs = editor.setCamera.mock.calls[0][0] as Vec
			expect(callArgs.x).toBeGreaterThan(0) // Should scroll right
			expect(callArgs.y).toBeGreaterThan(0) // Should scroll down
		})
	})

	describe('coarse pointer handling', () => {
		it('should account for coarse pointer width', () => {
			editor.getInstanceState.mockReturnValue({
				...editor.getInstanceState(),
				isCoarsePointer: true,
				insets: [false, false, false, false],
			})
			mockInputs.setCurrentScreenPoint(new Vec(15, 300))
			edgeScrollManager.updateEdgeScrolling(300)

			expect(editor.setCamera).toHaveBeenCalled()
		})

		it('should not trigger edge scrolling for fine pointer at same position', () => {
			editor.getInstanceState.mockReturnValue({
				...editor.getInstanceState(),
				isCoarsePointer: false,
				insets: [false, false, false, false],
			})
			mockInputs.setCurrentScreenPoint(new Vec(15, 300))
			edgeScrollManager.updateEdgeScrolling(300)

			expect(editor.setCamera).not.toHaveBeenCalled()
		})
	})

	describe('camera movement calculation', () => {
		it('doubles the displacement when the user doubles the speed', () => {
			const normal = measureLeftScroll()
			expect(measureLeftScroll({ speed: 2 })).toBeCloseTo(2 * normal)
		})

		it('slows horizontal movement below 1000 pixels of screen width', () => {
			const full = measureLeftScroll({ width: 1000 })
			expect(measureLeftScroll({ width: 800 })).toBeCloseTo(0.612 * full)
		})

		it('should adjust scroll speed based on zoom level', () => {
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))

			edgeScrollManager.updateEdgeScrolling(300)
			const atZoom1 = (editor.setCamera.mock.calls[0][0] as Vec).x

			editor.setCamera.mockClear()
			edgeScrollManager = new EdgeScrollManager(editor)
			editor.getZoomLevel.mockReturnValue(2)
			edgeScrollManager.updateEdgeScrolling(300)
			const atZoom2 = (editor.setCamera.mock.calls[0][0] as Vec).x

			// Higher zoom should result in smaller camera movement
			expect(atZoom2).toBeCloseTo(atZoom1 / 2)
		})

		it('should move the same distance per second regardless of tick rate', () => {
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))

			// Get past the delay and easing ramp so each tick moves at full speed
			edgeScrollManager.updateEdgeScrolling(1000)
			editor.setCamera.mockClear()

			// One second of 60 Hz ticks
			for (let i = 0; i < 60; i++) edgeScrollManager.updateEdgeScrolling(1000 / 60)
			const at60Hz = editor.setCamera.mock.calls.reduce(
				(sum, [camera]) => sum + (camera as Vec).x,
				0
			)

			editor.setCamera.mockClear()

			// One second of 120 Hz ticks
			for (let i = 0; i < 120; i++) edgeScrollManager.updateEdgeScrolling(1000 / 120)
			const at120Hz = editor.setCamera.mock.calls.reduce(
				(sum, [camera]) => sum + (camera as Vec).x,
				0
			)

			expect(at60Hz).toBeGreaterThan(0)
			expect(at120Hz).toBeCloseTo(at60Hz)
		})

		it('should add scroll delta to current camera position', () => {
			const currentCamera = new Vec(100, 200, 1)
			editor.getCamera.mockReturnValue(currentCamera)
			mockInputs.setCurrentScreenPoint(new Vec(5, 5))

			edgeScrollManager.updateEdgeScrolling(300)

			expect(editor.setCamera).toHaveBeenCalled()
			const callArgs = editor.setCamera.mock.calls[0][0] as Vec
			expect(callArgs.x).toBeGreaterThan(100) // Should be added to current position
			expect(callArgs.y).toBeGreaterThan(200) // Should be added to current position
			expect(callArgs.z).toBe(1) // Z should remain unchanged
		})
	})

	describe('proximity factor calculation', () => {
		it('caps movement beyond the left edge at the edge speed', () => {
			const edge = measureLeftScroll({ x: 0 })
			expect(measureLeftScroll({ x: -30 })).toBeCloseTo(edge)
		})
	})

	describe('edge cases and error handling', () => {
		it('does not move on a negative initial tick', () => {
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))
			edgeScrollManager.updateEdgeScrolling(-16)
			expect(editor.setCamera).not.toHaveBeenCalled()
		})

		it('moves a finite distance in the correct direction on a long tick', () => {
			expect(measureLeftScroll({ elapsed: 100000 })).toBeCloseTo(56250)
		})

		it('keeps the current camera position at zero scroll speed', () => {
			const origin = new Vec(35, -20, 1)
			editor.getCamera.mockReturnValue(origin)
			editor.user.getEdgeScrollSpeed.mockReturnValue(0)
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))
			edgeScrollManager.updateEdgeScrolling(300)
			const camera = editor.setCamera.mock.calls.at(-1)?.[0] ?? origin
			expect(camera).toMatchObject({ x: 35, y: -20, z: 1 })
		})

		it('scales finite displacement inversely at extreme zooms', () => {
			const out = measureLeftScroll({ zoom: 0.01 })
			expect(measureLeftScroll({ zoom: 100 })).toBeCloseTo(out / 10000, 8)
		})
	})

	describe('state transitions', () => {
		it('should properly transition from not scrolling to scrolling', () => {
			// Start with no edge scrolling
			mockInputs.setCurrentScreenPoint(new Vec(500, 300))
			edgeScrollManager.updateEdgeScrolling(16)
			expect(editor.setCamera).not.toHaveBeenCalled()

			// Move to edge - should start scrolling after delay
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))
			edgeScrollManager.updateEdgeScrolling(16)
			expect(editor.setCamera).not.toHaveBeenCalled() // Not yet, due to delay

			edgeScrollManager.updateEdgeScrolling(200)
			expect(editor.setCamera).toHaveBeenCalled()
		})

		it('should accumulate edge scroll duration over multiple updates', () => {
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))

			// First update - not enough time
			edgeScrollManager.updateEdgeScrolling(50)
			expect(editor.setCamera).not.toHaveBeenCalled()

			// Second update - still not enough
			edgeScrollManager.updateEdgeScrolling(50)
			expect(editor.setCamera).not.toHaveBeenCalled()

			// Third update - now should trigger (50 + 50 + 101 = 201ms > 200ms delay)
			edgeScrollManager.updateEdgeScrolling(101)
			expect(editor.setCamera).toHaveBeenCalled()
		})

		it('should reset duration when stopping edge scroll', () => {
			// Start edge scrolling
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))
			edgeScrollManager.updateEdgeScrolling(300)
			expect(editor.setCamera).toHaveBeenCalled()

			// Stop edge scrolling - move away
			editor.setCamera.mockClear()
			mockInputs.setCurrentScreenPoint(new Vec(500, 300))
			edgeScrollManager.updateEdgeScrolling(16)
			expect(editor.setCamera).not.toHaveBeenCalled()
			mockInputs.setCurrentScreenPoint(new Vec(5, 300))
			edgeScrollManager.updateEdgeScrolling(200)
			expect(editor.setCamera).not.toHaveBeenCalled()
			edgeScrollManager.updateEdgeScrolling(1)
			expect(editor.setCamera).toHaveBeenCalledTimes(1)
		})
	})
})
