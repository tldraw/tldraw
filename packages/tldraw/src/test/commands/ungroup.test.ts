import { createShapeId } from '@tldraw/editor'
import { TestEditor } from '../TestEditor'
it('restores the original sibling order and parent links through ungroup, undo and redo', () => {
	const editor = new TestEditor()
	try {
		const a = createShapeId(),
			b = createShapeId(),
			c = createShapeId(),
			group = createShapeId()
		editor.createShapes([
			{ id: a, type: 'geo' },
			{ id: b, type: 'geo', x: 200 },
			{ id: c, type: 'geo', x: 400 },
		])
		editor.groupShapes([b, c], { groupId: group })
		const page = editor.getCurrentPageId()
		function check(grouped: boolean) {
			expect(editor.getSortedChildIdsForParent(page)).toEqual(grouped ? [a, group] : [a, b, c])
			for (const id of [b, c]) expect(editor.getShape(id)?.parentId).toBe(grouped ? group : page)
			if (grouped) expect(editor.getSortedChildIdsForParent(group)).toEqual([b, c])
			else expect(editor.getShape(group)).toBeUndefined()
		}
		check(true)
		editor.markHistoryStoppingPoint('before ungroup')
		editor.ungroupShapes([group])
		check(false)
		editor.undo()
		check(true)
		editor.redo()
		check(false)
	} finally {
		editor.dispose()
	}
})
