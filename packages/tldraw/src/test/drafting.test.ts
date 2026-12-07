import { TLShape, createShapeId } from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

let editor: TestEditor
const boxId = createShapeId('box')

beforeEach(() => {
	editor = new TestEditor()
	editor.createShapes([{ id: boxId, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
})

afterEach(() => {
	editor?.dispose()
})

describe('drafting', () => {
	it('opens the draft when the drag starts and closes it when the drag ends', () => {
		editor.pointerDown(50, 50, boxId)
		expect(editor.getIsDrafting()).toBe(false)
		editor.pointerMove(60, 50)
		expect(editor.inputs.getIsDragging()).toBe(true)
		expect(editor.getIsDrafting()).toBe(true)
		editor.pointerMove(200, 50)
		expect(editor.getIsDrafting()).toBe(true)
		editor.pointerUp(200, 50)
		expect(editor.getIsDrafting()).toBe(false)
	})

	it('does not draft a click', () => {
		editor.pointerDown(50, 50, boxId).pointerUp(50, 50)
		expect(editor.getIsDrafting()).toBe(false)
	})

	it('checks the whole drag on release and rewinds a rejected draft to the drag start', () => {
		const check = vi.fn(
			(diff: { updated: Record<string, [any, any]> }) =>
				!Object.values(diff.updated).some(([, next]) => (next as TLShape).x > 300)
		)
		editor._setDraftCheck(check)
		const onRejected = vi.fn()
		editor.on('draft-rejected', onRejected)

		editor.pointerDown(50, 50, boxId).pointerMove(250, 50).pointerMove(550, 50)
		// the draft ticks are in the store, so the user can see them
		expect(editor.getShape(boxId)!.x).toBe(500)
		expect(check).not.toHaveBeenCalled()

		editor.pointerUp(550, 50)

		expect(check).toHaveBeenCalledTimes(1)
		expect(onRejected).toHaveBeenCalledTimes(1)
		expect(editor.getShape(boxId)!.x).toBe(0)
		// a rewind, not an undo: the rejected drag cannot be redone
		expect(editor.canRedo()).toBe(false)
	})

	it('keeps an accepted draft as one undo step', () => {
		editor._setDraftCheck(() => true)
		const onRejected = vi.fn()
		editor.on('draft-rejected', onRejected)

		editor.pointerDown(50, 50, boxId).pointerMove(150, 50).pointerMove(250, 50).pointerUp(250, 50)

		expect(onRejected).not.toHaveBeenCalled()
		expect(editor.getShape(boxId)!.x).toBe(200)
		editor.undo()
		expect(editor.getShape(boxId)!.x).toBe(0)
	})
})
