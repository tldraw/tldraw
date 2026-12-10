import { Vec } from '@tldraw/editor'
import { TestEditor } from './TestEditor'

const MIDDLE = { button: 1 }
const CTRL = { ctrlKey: true }
// The driver reads modifiers from editor.inputs, where a released ctrl lingers for its
// debounce window, so events after a ctrl drag have to say ctrl is up.
const NO_CTRL = { ctrlKey: false }

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
})

describe('ctrl + middle-button drag', () => {
	it('zooms in when dragging up or right', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		// 100px at DRAG_ZOOM_RATE (0.01) is a factor of e
		expect(editor.getZoomLevel()).toBeCloseTo(Math.E)
		editor.pointerMove(400, 200)
		expect(editor.getZoomLevel()).toBeCloseTo(Math.E ** 2)
	})

	it('zooms out when dragging down or left', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 400)
		expect(editor.getZoomLevel()).toBeCloseTo(1 / Math.E)
		editor.pointerMove(200, 400)
		expect(editor.getZoomLevel()).toBeCloseTo(1 / Math.E ** 2)
	})

	it('scales with the zoomSpeed camera option', () => {
		editor.setCameraOptions({ zoomSpeed: 0.5 })
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		expect(editor.getZoomLevel()).toBeCloseTo(Math.sqrt(Math.E))
	})

	it('keeps the page point under the pointer-down position fixed', () => {
		const origin = { x: 300, y: 200 }
		const before = editor.screenToPage(origin)
		editor.pointerDown(origin.x, origin.y, MIDDLE, CTRL)
		editor.pointerMove(350, 120)
		expect(editor.getZoomLevel()).toBeGreaterThan(1)
		expect(editor.screenToPage(origin)).toCloselyMatchObject(before)
	})

	it('keeps the same fixed point when the zoom is clamped', () => {
		const origin = { x: 300, y: 200 }
		const before = editor.screenToPage(origin)
		editor.pointerDown(origin.x, origin.y, MIDDLE, CTRL)
		editor.pointerMove(300, -800)
		expect(editor.getZoomLevel()).toBe(8)
		expect(editor.screenToPage(origin)).toCloselyMatchObject(before)
	})

	it('keeps zooming when ctrl is released mid-drag', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 250, undefined, NO_CTRL)
		editor.pointerMove(300, 200, undefined, NO_CTRL)
		expect(editor.getZoomLevel()).toBeCloseTo(Math.E)
	})

	it('keeps panning when ctrl is pressed after the drag started', () => {
		editor.pointerDown(300, 300, MIDDLE)
		editor.pointerMove(350, 300, undefined, CTRL)
		editor.expectCameraToBe(50, 0, 1)
	})

	it('does not slide the camera on release', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		const camera = editor.getCamera()
		editor.inputs.setPointerVelocity(new Vec(1, 1))
		editor.pointerUp(300, 200, MIDDLE).forceTick(5)
		expect(editor.getCamera()).toEqual(camera)
	})

	it('shows the zoom-in cursor during the drag, then restores the cursor and ends panning', () => {
		expect(editor.getInstanceState().cursor.type).toBe('default')
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		expect(editor.getInstanceState().cursor.type).toBe('zoom-in')
		editor.pointerMove(300, 200)
		editor.pointerUp(300, 200, MIDDLE)
		expect(editor.getInstanceState().cursor.type).toBe('default')
		expect(editor.inputs.getIsPanning()).toBe(false)
	})

	it('does nothing when the camera is locked', () => {
		editor.setCameraOptions({ isLocked: true })
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		editor.expectCameraToBe(0, 0, 1)
	})

	it('does not turn a later spacebar pan into a zoom', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		editor.pointerUp(300, 200, MIDDLE, NO_CTRL)
		const { x, z } = editor.getCamera()

		editor.keyDown(' ', NO_CTRL)
		editor.pointerDown(300, 300, undefined, NO_CTRL)
		editor.pointerMove(400, 300, undefined, NO_CTRL)
		expect(editor.inputs.getIsPanning()).toBe(true)
		expect(editor.getCamera().z).toBe(z)
		expect(editor.getCamera().x).not.toBe(x)
	})

	it('does not turn a later pan into a zoom when the drag was cancelled', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		editor.cancel()
		expect(editor.inputs.getIsPanning()).toBe(false)
		const { x, z } = editor.getCamera()

		// Space re-enters panning while the middle button is still down
		editor.keyDown(' ', NO_CTRL)
		editor.pointerMove(400, 200, undefined, NO_CTRL)
		expect(editor.inputs.getIsPanning()).toBe(true)
		expect(editor.getCamera().z).toBe(z)
		expect(editor.getCamera().x).not.toBe(x)
	})

	it('keeps zooming when the interaction is cancelled while space is held', () => {
		editor.keyDown(' ')
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 250)
		editor.cancel()
		editor.pointerMove(300, 200)
		expect(editor.getZoomLevel()).toBeCloseTo(Math.E)
		expect(editor.getInstanceState().cursor.type).toBe('zoom-in')
	})

	it('does not zoom on hover after a pinch swallowed the pointer up', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 280)
		editor.pinchStart(300, 280, 1, 0, 0, 1)
		editor.pointerUp(300, 280, MIDDLE, NO_CTRL)
		editor.pinchEnd(300, 280, 1, 0, 0, 1)
		const { z } = editor.getCamera()

		editor.pointerMove(300, 100, undefined, NO_CTRL)
		expect(editor.getCamera().z).toBe(z)
	})
})
