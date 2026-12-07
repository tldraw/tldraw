import { createShapeId, RecordsDiff, TLGeoShape, TLRecord } from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

const id = createShapeId('box')

// rejects any diff that moves the box to x > 200
function rejectRightSide(diff: RecordsDiff<TLRecord>) {
	const update = diff.updated[id]
	return !update || (update[1] as TLGeoShape).x <= 200
}

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
	editor.createShapes([{ id, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
	editor.select(id)
	editor.markHistoryStoppingPoint('before drag')
})

function getStacks() {
	const { undos, redos } = editor.getHistory().debug()
	return { undos, redos }
}

it('opens a draft for the length of a drag', () => {
	editor.pointerDown(50, 50, id)
	expect(editor.getIsDrafting()).toBe(false)
	editor.pointerMove(100, 50)
	expect(editor.getIsDrafting()).toBe(true)
	editor.pointerUp(100, 50)
	expect(editor.getIsDrafting()).toBe(false)
})

it('previews a rejection while dragging, and the shape still moves', () => {
	editor._setDraftCheck(rejectRightSide)

	editor.pointerDown(50, 50, id)
	editor.pointerMove(150, 50)
	expect(editor.getShape(id)!.x).toBe(100)
	expect(editor.getIsDraftRejected()).toBe(false)

	editor.pointerMove(350, 50)
	expect(editor.getShape(id)!.x).toBe(300)
	expect(editor.getIsDraftRejected()).toBe(true)

	editor.pointerMove(200, 50)
	expect(editor.getShape(id)!.x).toBe(150)
	expect(editor.getIsDraftRejected()).toBe(false)
})

it('rewinds to the drag start when the drag ends in a rejected spot', () => {
	editor._setDraftCheck(rejectRightSide)
	const onRejected = vi.fn()
	editor.on('draft-rejected', onRejected)
	const stacksBefore = getStacks()
	const numUndosBefore = editor.getHistory().getNumUndos()

	editor.pointerDown(50, 50, id)
	editor.pointerMove(350, 50)
	expect(editor.getIsDraftRejected()).toBe(true)
	editor.pointerUp(350, 50)

	expect(editor.getShape(id)!.x).toBe(0)
	expect(editor.getIsDrafting()).toBe(false)
	expect(editor.getIsDraftRejected()).toBe(false)
	expect(onRejected).toHaveBeenCalledTimes(1)
	expect(getStacks()).toEqual(stacksBefore)
	expect(editor.getHistory().getNumUndos()).toBe(numUndosBefore)
	expect(editor.getHistory().getNumRedos()).toBe(0)
})

it('keeps the move as one undo step when the drag ends in an accepted spot', () => {
	editor._setDraftCheck(rejectRightSide)
	const onRejected = vi.fn()
	editor.on('draft-rejected', onRejected)

	editor.pointerDown(50, 50, id)
	editor.pointerMove(350, 50)
	editor.pointerMove(150, 50)
	editor.pointerUp(150, 50)

	expect(editor.getShape(id)!.x).toBe(100)
	expect(onRejected).not.toHaveBeenCalled()

	editor.undo()
	expect(editor.getShape(id)!.x).toBe(0)
	editor.redo()
	expect(editor.getShape(id)!.x).toBe(100)
})

it('does not change the undo steps without a check', () => {
	editor.pointerDown(50, 50, id)
	editor.pointerMove(350, 50)
	editor.pointerUp(350, 50)
	expect(editor.getShape(id)!.x).toBe(300)

	editor.undo()
	expect(editor.getShape(id)!.x).toBe(0)
	expect(editor.getSelectedShapeIds()).toEqual([id])
	editor.undo()
	expect(editor.getShape(id)).toBeUndefined()
})
