import { createShapeId, PageRecordType } from '@tldraw/editor'
import { TestEditor } from '../TestEditor'
it('keeps page selection state separate across page changes', () => {
	const editor = new TestEditor()
	try {
		const first = editor.getCurrentPageId(),
			second = PageRecordType.createId()
		const id = createShapeId()
		editor.createShape({ id, type: 'geo' }).createPage({ id: second, name: 'Second' })
		editor.select(id)
		expect(editor.getSelectedShapeIds()).toEqual([id])
		editor.setCurrentPage(second)
		expect(editor.getSelectedShapeIds()).toEqual([])
		editor.setCurrentPage(first)
		expect(editor.getSelectedShapeIds()).toEqual([id])
	} finally {
		editor.dispose()
	}
})
