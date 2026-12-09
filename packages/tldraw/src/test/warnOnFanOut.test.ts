import { createShapeId, debugFlags, react } from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

let editor: TestEditor
const stops: Array<() => void> = []

beforeEach(() => {
	editor = new TestEditor()
	const ids = Array.from({ length: 150 }, (_, i) => createShapeId('s' + i))
	editor.createShapes(ids.map((id, i) => ({ id, type: 'geo', x: i * 10, y: 0 })))
	// The pattern the warning exists for: one reader per shape of a shared signal.
	for (const id of ids) {
		stops.push(react('hover ' + id, () => editor.getHoveredShapeId() === id))
	}
})

afterEach(() => {
	stops.splice(0).forEach((stop) => stop())
	debugFlags.warnOnFanOut.set(false)
	vi.restoreAllMocks()
})

it('warns once, naming the effects, when a change visits more effects than there are shapes', () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
	debugFlags.warnOnFanOut.set(true)
	editor.setHoveredShape(createShapeId('s1'))
	editor.setHoveredShape(createShapeId('s2'))
	expect(warn).toHaveBeenCalledTimes(1)
	expect(warn.mock.calls[0][0]).toMatch(
		/visited \d+ effects with 150 shapes on the page:\n {2}150 × hover shape:\*/
	)
})

it('stays quiet while the flag is off', () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
	editor.setHoveredShape(createShapeId('s1'))
	expect(warn).not.toHaveBeenCalled()
})
