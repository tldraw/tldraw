import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

vi.useFakeTimers()

let editor: TestEditor

afterEach(() => {
	editor?.dispose()
})

beforeEach(() => {
	editor = new TestEditor()

	editor.createShapes([])
})

describe('When panning with the spacebar...', () => {
	it.each(['Control', 'Meta'])('does not pan with %s and Space held', (key) => {
		const before = editor.getCamera()
		editor.keyDown(key).keyDown(' ').pointerDown(100, 100).pointerMove(200, 200)
		expect(editor.inputs.getIsPanning()).toBe(false)
		expect(editor.getCamera()).toEqual(before)
		editor.pointerUp()
	})
})
