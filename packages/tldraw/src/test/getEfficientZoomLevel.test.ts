import { createShapeId, react } from '@tldraw/editor'
import { Signal, getComputedInstance } from '@tldraw/state'
import { TestEditor } from './TestEditor'

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor({ options: { debouncedZoomThreshold: 2 } })
})

afterEach(() => {
	editor?.dispose()
})

function startZoomingFrom1To3() {
	editor.setCamera({ x: 0, y: 0, z: 2 })
	editor.setCamera({ x: 0, y: 0, z: 3 })
	expect(editor.getCameraState()).toBe('moving')
	expect(editor.getDebouncedZoomLevel()).toBe(2)
}

const ids = [createShapeId('a'), createShapeId('b'), createShapeId('c')]

describe('getEfficientZoomLevel', () => {
	it('follows the debounced zoom only while the page has more shapes than the threshold', () => {
		editor.createShapes(ids.slice(0, 2).map((id) => ({ id, type: 'geo' })))
		startZoomingFrom1To3()
		expect(editor.getEfficientZoomLevel()).toBe(3)

		editor.createShapes([{ id: ids[2], type: 'geo' }])
		expect(editor.getEfficientZoomLevel()).toBe(2)
	})

	it('updates its readers when the shape count crosses the threshold', () => {
		startZoomingFrom1To3()
		const seen: number[] = []
		const stop = react('read efficient zoom', () => {
			seen.push(editor.getEfficientZoomLevel())
		})

		editor.createShapes(ids.map((id) => ({ id, type: 'geo' })))
		editor.deleteShapes([ids[0]])
		stop()

		expect(seen).toEqual([3, 2, 3])
	})

	// Readers include a hook per geo, note and arrow shape: if the zoom depended on the store's
	// history, every shape write would visit all of them.
	it('does not depend on store writes', () => {
		editor.createShapes(ids.map((id) => ({ id, type: 'geo' })))
		editor.getEfficientZoomLevel()

		const seen = new Set<Signal<any>>()
		const visit = (signal: Signal<any>) => {
			if (seen.has(signal)) return
			seen.add(signal)
			if ('parents' in signal) (signal.parents as Signal<any>[]).forEach(visit)
		}
		visit(getComputedInstance(editor, 'getEfficientZoomLevel'))

		expect(seen.has(editor.store.history)).toBe(false)
	})
})
