import { TestEditor } from '../TestEditor'

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
})

describe('When resetting zoom', () => {
	it('resets to 1× after zooming in or out', () => {
		const center = editor.getViewportScreenBounds().center.clone()
		editor.zoomOut()
		editor.resetZoom()
		expect(editor.getZoomLevel()).toBe(1)
		editor.zoomIn()
		editor.resetZoom()
		expect(editor.getZoomLevel()).toBe(1)
		expect(editor.getViewportScreenBounds().center.clone()).toMatchObject(center)
	})

	it.each([0.5, 2])('resets a panned camera from %s zoom around its page center', (z) => {
		editor.setCamera({ x: 125, y: -75, z })
		const center = editor.getViewportPageBounds().center
		editor.resetZoom()
		expect(editor.getZoomLevel()).toBe(1)
		expect(editor.getViewportPageBounds().center).toCloselyMatchObject(center)
	})

	it('is not undoable', () => {
		editor.zoomOut()
		editor.markHistoryStoppingPoint()
		editor.resetZoom()
		editor.undo()
		expect(editor.getZoomLevel()).toBe(1)

		editor.markHistoryStoppingPoint()
		editor.zoomIn()
		editor.resetZoom()
		editor.undo()
		expect(editor.getZoomLevel()).toBe(1)
	})
})
