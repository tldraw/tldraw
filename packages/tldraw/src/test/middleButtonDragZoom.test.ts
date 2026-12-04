import { Vec } from '@tldraw/editor'
import { TestEditor } from './TestEditor'

const MIDDLE = { button: 1 }
const CTRL = { ctrlKey: true }

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
})

it('pans on a plain middle-button drag', () => {
	editor.pointerDown(100, 100, MIDDLE)
	editor.pointerMove(200, 150)
	editor.expectCameraToBe(100, 50, 1)
	editor.pointerUp(200, 150, MIDDLE)
})

describe('ctrl + middle-button drag', () => {
	it('zooms in when dragging up', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		// 100px at DRAG_ZOOM_RATE (0.01) is a factor of e
		expect(editor.getZoomLevel()).toBeCloseTo(Math.E)
	})

	it('zooms in when dragging right', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(400, 300)
		expect(editor.getZoomLevel()).toBeCloseTo(Math.E)
	})

	it('zooms out when dragging down or left', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 400)
		expect(editor.getZoomLevel()).toBeCloseTo(1 / Math.E)
		editor.pointerMove(200, 400)
		expect(editor.getZoomLevel()).toBeCloseTo(1 / Math.E ** 2)
	})

	it('scales with the zoomSpeed camera option', () => {
		editor.setCameraOptions({ ...editor.getCameraOptions(), zoomSpeed: 0.5 })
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
		editor.pointerMove(300, 250, undefined, { ctrlKey: false })
		editor.pointerMove(300, 200, undefined, { ctrlKey: false })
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

	it('shows the zoom-in cursor during the drag and restores the previous one after', () => {
		expect(editor.getInstanceState().cursor.type).toBe('default')
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		expect(editor.getInstanceState().cursor.type).toBe('zoom-in')
		editor.pointerMove(300, 200)
		editor.pointerUp(300, 200, MIDDLE)
		expect(editor.getInstanceState().cursor.type).toBe('default')
		expect(editor.inputs.getIsPanning()).toBe(false)
	})

	it('does nothing when the camera is locked', () => {
		editor.setCameraOptions({ ...editor.getCameraOptions(), isLocked: true })
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		editor.expectCameraToBe(0, 0, 1)
	})

	it('does not turn a later pan into a zoom', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		editor.pointerUp(300, 200, MIDDLE, { ctrlKey: false })
		const { z } = editor.getCamera()

		editor.keyDown(' ')
		editor.pointerDown(300, 300)
		editor.pointerMove(300, 200)
		expect(editor.getCamera().z).toBe(z)
		editor.pointerUp(300, 200)
		editor.keyUp(' ')
	})

	it('does not turn a later pan into a zoom when the drag was cancelled', () => {
		editor.pointerDown(300, 300, MIDDLE, CTRL)
		editor.pointerMove(300, 200)
		editor.cancel()
		const { z } = editor.getCamera()
		editor.pointerMove(300, 100, undefined, { ctrlKey: false })
		expect(editor.getCamera().z).toBe(z)

		// Space re-enters panning while the middle button is still down
		editor.keyDown(' ')
		editor.pointerMove(300, 50)
		expect(editor.getCamera().z).toBe(z)
	})
})
