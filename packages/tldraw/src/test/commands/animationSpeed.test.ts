import { vi } from 'vitest'
import { TestEditor } from '../TestEditor'

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
})

vi.useFakeTimers()

it('zooms in gradually when duration is present and animation speed is default', () => {
	expect(editor.getZoomLevel()).toBe(1)
	editor.user.updateUserPreferences({ animationSpeed: 1 }) // default
	editor.zoomIn(undefined, { animation: { duration: 100 } })
	editor.emit('tick', 25) // <-- quarter way
	const first = editor.getZoomLevel()
	expect(first).toBeGreaterThan(1)
	expect(first).toBeLessThan(2)
	editor.emit('tick', 25) // 50 <-- half way
	expect(editor.getZoomLevel()).toBeGreaterThan(first)
	expect(editor.getZoomLevel()).toBeLessThan(2)
	editor.emit('tick', 50) // 50 <-- done!
	expect(editor.getZoomLevel()).toBe(2)
})

it('skips the requested zoom animation when animation speed is zero', () => {
	expect(editor.getZoomLevel()).toBe(1)
	editor.user.updateUserPreferences({ animationSpeed: 0 }) // none
	editor.zoomIn(undefined, { animation: { duration: 100 } })
	expect(editor.getZoomLevel()).toBe(2) // <-- Should skip!
})

it('zooms in gradually when duration is present and animation speed is double', () => {
	expect(editor.getZoomLevel()).toBe(1)
	editor.user.updateUserPreferences({ animationSpeed: 2 }) // default
	editor.zoomIn(undefined, { animation: { duration: 100 } })
	editor.emit('tick', 25) // <-- half way
	const first = editor.getZoomLevel()
	expect(first).toBeGreaterThan(1)
	expect(first).toBeLessThan(2)
	editor.emit('tick', 25) // 50 <-- should finish
	expect(editor.getZoomLevel()).toBe(2)
})
