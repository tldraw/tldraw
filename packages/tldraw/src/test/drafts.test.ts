import { createShapeId, RecordsDiff, TLGeoShape, TLRecord } from '@tldraw/editor'
import { TestEditor } from './TestEditor'

const id = createShapeId('box')

let editor: TestEditor
let rejected: number

beforeEach(() => {
	editor = new TestEditor()
	editor.createShapes([{ id, type: 'geo', x: 100, y: 100, props: { w: 100, h: 100 } }])
	editor.select(id)
	rejected = 0
	editor.on('draft-rejected', () => rejected++)
})

afterEach(() => {
	editor?.dispose()
})

// Rejects any diff that leaves the box with x past 300
function rejectPastX300(diff: RecordsDiff<TLRecord>) {
	const update = diff.updated[id]
	return !update || (update[1] as TLGeoShape).x <= 300
}

const box = () => editor.getShape<TLGeoShape>(id)!

describe('translating', () => {
	it('previews a rejection while dragging and rewinds to the start on release', () => {
		editor._setDraftCheck(rejectPastX300)
		const undosBefore = editor.getHistory().getNumUndos()

		editor.pointerDown(150, 150, id).pointerMove(200, 150)
		expect(editor.getIsDrafting()).toBe(true)
		expect(editor.getIsDraftRejected()).toBe(false)
		expect(box().x).toBe(150)

		editor.pointerMove(400, 150)
		expect(editor.getIsDraftRejected()).toBe(true)
		// Nothing is reverted mid-drag: the shape keeps following the pointer
		expect(box().x).toBe(350)
		editor.expectToBeIn('select.translating')

		editor.pointerMove(450, 150)
		expect(box().x).toBe(400)

		editor.pointerUp(450, 150)
		expect(box()).toMatchObject({ x: 100, y: 100 })
		expect(editor.getIsDrafting()).toBe(false)
		expect(editor.getIsDraftRejected()).toBe(false)
		expect(rejected).toBe(1)
		expect(editor.getHistory().getNumUndos()).toBe(undosBefore)
		expect(editor.getHistory().getNumRedos()).toBe(0)
	})

	it('clears the preview when the drag comes back to an allowed place', () => {
		editor._setDraftCheck(rejectPastX300)
		editor.pointerDown(150, 150, id).pointerMove(400, 150)
		expect(editor.getIsDraftRejected()).toBe(true)
		editor.pointerMove(250, 150)
		expect(editor.getIsDraftRejected()).toBe(false)
		editor.pointerUp(250, 150)
		expect(box().x).toBe(200)
		expect(rejected).toBe(0)
	})

	it('keeps an accepted drag as one undo step', () => {
		editor._setDraftCheck(rejectPastX300)
		editor.pointerDown(150, 150, id).pointerMove(200, 150).pointerMove(250, 150).pointerUp()
		expect(box().x).toBe(200)
		expect(editor.getIsDrafting()).toBe(false)

		editor.undo()
		expect(box().x).toBe(100)
		editor.redo()
		expect(box().x).toBe(200)
	})

	it('rewinds on cancel without running the check', () => {
		const check = vi.fn(() => true)
		editor._setDraftCheck(check)
		editor.pointerDown(150, 150, id).pointerMove(250, 150)
		const callsBeforeCancel = check.mock.calls.length
		editor.cancel()
		expect(box().x).toBe(100)
		expect(editor.getIsDrafting()).toBe(false)
		expect(check).toHaveBeenCalledTimes(callsBeforeCancel)
		expect(rejected).toBe(0)
	})

	it('checks the whole drag, not only the last tick', () => {
		const diffs: RecordsDiff<TLRecord>[] = []
		editor._setDraftCheck((diff) => {
			diffs.push(diff)
			return true
		})
		editor.pointerDown(150, 150, id).pointerMove(200, 150).pointerMove(250, 150).pointerUp()
		const last = diffs[diffs.length - 1].updated[id]
		expect((last[0] as TLGeoShape).x).toBe(100)
		expect((last[1] as TLGeoShape).x).toBe(200)
	})

	it('leaves the undo steps as on main without a check', () => {
		const run = (e: TestEditor) => {
			e.pointerDown(150, 150, id).pointerMove(200, 150).pointerUp()
			e.pointerDown(200, 150, id).pointerMove(260, 150).pointerUp()
			return e.getHistory().getNumUndos()
		}
		const undos = run(editor)

		// Same interaction with the tool's mark replaced by a plain mark, as on main
		const plain = new TestEditor()
		plain.createShapes([{ id, type: 'geo', x: 100, y: 100, props: { w: 100, h: 100 } }])
		plain.select(id)
		plain.startDraft = (name) => {
			const markId = plain.markHistoryStoppingPoint(name)
			return { markId, commit: () => true, cancel: () => void plain.bailToMark(markId) }
		}
		expect(run(plain)).toBe(undos)
		plain.dispose()

		editor.undo()
		expect(box().x).toBe(150)
		editor.undo()
		expect(box().x).toBe(100)
	})

	it('rewinds a rejected alt-drag clone', () => {
		editor._setDraftCheck((diff) => Object.keys(diff.added).length === 0)
		editor.pointerDown(150, 150, id).pointerMove(250, 150)
		expect(editor.getIsDraftRejected()).toBe(false)
		editor.keyDown('Alt')
		expect(editor.getCurrentPageShapes()).toHaveLength(2)
		expect(editor.getIsDraftRejected()).toBe(true)
		editor.pointerUp()
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
		expect(box().x).toBe(100)
		expect(rejected).toBe(1)
	})
})

describe('resizing', () => {
	// Rejects any diff that makes the box wider than 200
	const rejectWide = (diff: RecordsDiff<TLRecord>) => {
		const update = diff.updated[id]
		return !update || (update[1] as TLGeoShape).props.w <= 200
	}

	it('previews a rejection while resizing and rewinds on release', () => {
		editor._setDraftCheck(rejectWide)
		const undosBefore = editor.getHistory().getNumUndos()

		editor.pointerDown(200, 200, { target: 'selection', handle: 'bottom_right' })
		editor.pointerMove(250, 200)
		editor.expectToBeIn('select.resizing')
		expect(editor.getIsDraftRejected()).toBe(false)
		expect(box().props.w).toBe(150)

		editor.pointerMove(400, 200)
		expect(editor.getIsDraftRejected()).toBe(true)
		expect(box().props.w).toBe(300)

		editor.pointerUp()
		expect(box().props.w).toBe(100)
		expect(editor.getIsDrafting()).toBe(false)
		expect(rejected).toBe(1)
		expect(editor.getHistory().getNumUndos()).toBe(undosBefore)
	})

	it('keeps an accepted resize as one undo step', () => {
		editor._setDraftCheck(rejectWide)
		editor.pointerDown(200, 200, { target: 'selection', handle: 'bottom_right' })
		editor.pointerMove(230, 200).pointerMove(250, 200).pointerUp()
		expect(box().props.w).toBe(150)
		editor.undo()
		expect(box().props.w).toBe(100)
	})

	it('rewinds on cancel', () => {
		editor._setDraftCheck(rejectWide)
		editor.pointerDown(200, 200, { target: 'selection', handle: 'bottom_right' })
		editor.pointerMove(400, 200)
		editor.cancel()
		expect(box().props.w).toBe(100)
		expect(editor.getIsDrafting()).toBe(false)
		expect(rejected).toBe(0)
	})
})

describe('startDraft', () => {
	it('works outside a pointer gesture', () => {
		editor._setDraftCheck(rejectPastX300)
		const draft = editor.startDraft('nudge')
		editor.nudgeShapes([id], { x: 300, y: 0 })
		expect(editor.getIsDraftRejected()).toBe(true)
		expect(draft.commit()).toBe(false)
		expect(box().x).toBe(100)
		expect(draft.commit()).toBe(false)
	})

	it('allows only one open draft', () => {
		const draft = editor.startDraft()
		expect(() => editor.startDraft()).toThrow()
		draft.cancel()
		expect(editor.getIsDrafting()).toBe(false)
		editor.startDraft().commit()
	})
})
