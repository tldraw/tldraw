import { createShapeId } from '@tldraw/editor'
import { TestEditor } from '../TestEditor'

it('groups nested shapes in page order and restores the hierarchy on undo and redo', () => {
	const editor = new TestEditor()
	try {
		const [a, b, b1, c, c1, c2, c3, group] = ['a', 'b', 'b1', 'c', 'c1', 'c2', 'c3', 'group'].map(
			(id) => createShapeId(id)
		)
		const page = editor.getCurrentPageId()
		editor.createShapes([
			{ id: a, type: 'geo' },
			{ id: b, type: 'frame', x: 200 },
			{ id: b1, type: 'geo', parentId: b },
			{ id: c, type: 'frame', x: 500 },
			{ id: c1, type: 'geo', parentId: c },
			{ id: c2, type: 'geo', parentId: c },
			{ id: c3, type: 'geo', parentId: c },
		])
		function expectHierarchy(grouped: boolean) {
			expect(editor.getSortedChildIdsForParent(page)).toEqual([a, grouped ? group : b, c])
			expect(editor.getSortedChildIdsForParent(b)).toEqual([b1])
			expect(editor.getSortedChildIdsForParent(c)).toEqual(grouped ? [c1, c3] : [c1, c2, c3])
			expect(editor.getShape(b)?.parentId).toBe(grouped ? group : page)
			expect(editor.getShape(c2)?.parentId).toBe(grouped ? group : c)
			if (grouped) expect(editor.getSortedChildIdsForParent(group)).toEqual([b, c2])
			else expect(editor.getShape(group)).toBeUndefined()
		}
		expectHierarchy(false)
		editor.markHistoryStoppingPoint('before grouping')
		editor.groupShapes([b, c2], { groupId: group })
		expectHierarchy(true)
		editor.undo()
		expectHierarchy(false)
		editor.redo()
		expectHierarchy(true)
	} finally {
		editor.dispose()
	}
})
