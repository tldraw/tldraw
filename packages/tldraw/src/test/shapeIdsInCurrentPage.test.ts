import { createShapeId, PageRecordType, react } from '@tldraw/editor'
import { TestEditor } from './TestEditor'

let editor = {} as TestEditor

beforeEach(() => {
	editor = new TestEditor()
})

const ids = {
	box1: createShapeId('box1'),
	box2: createShapeId('box2'),
	box3: createShapeId('box3'),

	box4: createShapeId('box4'),
	box5: createShapeId('box5'),
	box6: createShapeId('box6'),
}

describe('shapeIdsInCurrentPage', () => {
	it('preserves getCurrentPageShapeIds() order across edits and page switches', () => {
		const page = editor.getCurrentPageId()
		const other = PageRecordType.createId('other')
		editor.createPage({ id: other, name: 'Other' })
		editor.createShapes(Array.from({ length: 150 }, (_, x) => ({ type: 'geo', x })))
		const stop = react('page shapes', () => editor.getCurrentPageShapes())
		const initial = editor.getCurrentPageShapes()
		const id = initial[71].id
		editor.updateShape({ id, type: 'geo', x: -1 })
		expect(editor.getCurrentPageShapes()[71]).toBe(editor.getShape(id))
		expect(initial[71].x).not.toBe(-1)
		editor.reparentShapes([id], other)
		expect(editor.getCurrentPageShapes()).toHaveLength(149)
		editor.setCurrentPage(other)
		expect(editor.getCurrentPageShapes()).toEqual([editor.getShape(id)])
		editor.setCurrentPage(page)
		expect(editor.getCurrentPageShapes()).toEqual(
			Array.from(editor.getCurrentPageShapeIds(), (id) => editor.getShape(id))
		)
		stop()
	})

	it('keeps the shape ids in the current page', () => {
		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([]))
		editor.createShapes([{ type: 'geo', id: ids.box1 }])

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([ids.box1]))

		editor.createShapes([{ type: 'geo', id: ids.box2 }])

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([ids.box1, ids.box2]))

		editor.createShapes([{ type: 'geo', id: ids.box3 }])

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(
			new Set([ids.box1, ids.box2, ids.box3])
		)

		editor.deleteShapes([ids.box2])

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([ids.box1, ids.box3]))

		editor.deleteShapes([ids.box1])

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([ids.box3]))

		editor.deleteShapes([ids.box3])

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([]))
	})

	it('changes when the current page changes', () => {
		editor.createShapes([
			{ type: 'geo', id: ids.box1 },
			{ type: 'geo', id: ids.box2 },
			{ type: 'geo', id: ids.box3 },
		])
		const id = PageRecordType.createId('page2')
		editor.createPage({ name: 'New Page 2', id })
		editor.setCurrentPage(id)
		editor.createShapes([
			{ type: 'geo', id: ids.box4 },
			{ type: 'geo', id: ids.box5 },
			{ type: 'geo', id: ids.box6 },
		])

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(
			new Set([ids.box4, ids.box5, ids.box6])
		)

		editor.setCurrentPage(editor.getPages()[0].id)

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(
			new Set([ids.box1, ids.box2, ids.box3])
		)
	})

	it('updates the descendants of a shape that is reparented to another page', () => {
		const frameId = createShapeId('frame')
		editor.createShapes([
			{ type: 'frame', id: frameId },
			{ type: 'geo', id: ids.box1, parentId: frameId },
		])
		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([frameId, ids.box1]))

		const page2Id = PageRecordType.createId('page2')
		editor.createPage({ name: 'New Page 2', id: page2Id })
		editor.reparentShapes([frameId], page2Id)

		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([]))

		editor.setCurrentPage(page2Id)
		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([frameId, ids.box1]))

		editor.reparentShapes([frameId], editor.getPages()[0].id)
		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([]))
	})

	it('includes a shape created and then reparented into an on-page frame before the next read', () => {
		const frameId = createShapeId('frame')
		editor.createShapes([
			{ type: 'frame', id: frameId },
			{ type: 'geo', id: ids.box2 },
		])
		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([frameId, ids.box2]))

		// separate puts give separate history entries, so the create and the reparent land in
		// different diffs of the same recompute
		const template = editor.getShape(ids.box2)!
		editor.store.put([{ ...template, id: ids.box1 }])
		editor.store.put([{ ...template, id: ids.box1, parentId: frameId }])
		expect(new Set(editor.getCurrentPageShapeIds())).toEqual(new Set([frameId, ids.box1, ids.box2]))
	})
})
