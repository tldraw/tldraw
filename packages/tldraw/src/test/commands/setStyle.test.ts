import { createShapeId, DefaultColorStyle } from '@tldraw/editor'
import { TestEditor } from '../TestEditor'

it('reports a shared selection color until one shape changes', () => {
	const editor = new TestEditor()
	try {
		const a = createShapeId(),
			b = createShapeId()
		editor
			.createShapes([
				{ id: a, type: 'geo' },
				{ id: b, type: 'geo', x: 200 },
			])
			.select(a, b)
		editor.setStyleForSelectedShapes(DefaultColorStyle, 'blue')
		expect(editor.getSharedStyles().get(DefaultColorStyle)).toEqual({
			type: 'shared',
			value: 'blue',
		})
		editor.updateShape({ id: b, type: 'geo', props: { color: 'red' } })
		expect(editor.getSharedStyles().get(DefaultColorStyle)).toEqual({ type: 'mixed' })
	} finally {
		editor.dispose()
	}
})
