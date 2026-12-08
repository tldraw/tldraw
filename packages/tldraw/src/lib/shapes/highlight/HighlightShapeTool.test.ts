import { b64Vecs, TLHighlightShape } from '@tldraw/editor'
import { TestEditor } from '../../../test/TestEditor'

it('persists a highlight stroke and discards an interrupted pointer down', () => {
	const editor = new TestEditor()
	try {
		editor
			.setCurrentTool('highlight')
			.pointerDown(10, 20)
			.pointerMove(60, 70)
			.pointerMove(110, 120)
			.pointerUp()
		const stroke = editor.getLastCreatedShape<TLHighlightShape>()
		expect(stroke.type).toBe('highlight')
		expect(stroke.props.isComplete).toBe(true)
		const segment = stroke.props.segments[0]
		expect(b64Vecs.decodePoints(segment.path, segment.dim).length).toBeGreaterThan(1)
		editor.pointerDown(200, 200)
		expect(editor.getCurrentPageShapes()).toHaveLength(2)
		editor.interrupt()
		editor.expectToBeIn('highlight.idle')
		expect(editor.getCurrentPageShapes()).toEqual([stroke])
	} finally {
		editor.dispose()
	}
})
