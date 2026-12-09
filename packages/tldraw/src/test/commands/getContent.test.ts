import { createShapeId } from '@tldraw/editor'
import { TestEditor } from '../TestEditor'
it('copies the selected frame as the root with its children and internal binding', () => {
	const editor = new TestEditor()
	try {
		const frame = createShapeId(),
			box = createShapeId(),
			arrow = createShapeId()
		editor.createShapes([
			{ id: frame, type: 'frame', props: { w: 500, h: 500 } },
			{ id: box, type: 'geo', parentId: frame, x: 200, y: 100 },
			{ id: arrow, type: 'arrow', parentId: frame, x: 10, y: 100 },
		])
		editor.createBinding({ type: 'arrow', fromId: arrow, toId: box, props: { terminal: 'end' } })
		editor.select(frame)
		const content = editor.getContentFromCurrentPage(editor.getSelectedShapeIds())!
		expect(content.rootShapeIds).toEqual([frame])
		expect(content.shapes.map((shape) => shape.id).sort()).toEqual([frame, box, arrow].sort())
		expect(content.bindings).toMatchObject([
			{ fromId: arrow, toId: box, props: { terminal: 'end' } },
		])
	} finally {
		editor.dispose()
	}
})
