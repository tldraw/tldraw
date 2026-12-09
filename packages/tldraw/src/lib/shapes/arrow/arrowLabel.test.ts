import { createShapeId, debugFlags, Group2d, TLArrowShape, toRichText } from '@tldraw/editor'
import { TestEditor } from '../../../test/TestEditor'
import { getArrowLabelPosition } from './arrowLabel'
import { createOrUpdateArrowBinding } from './shared'

let editor: TestEditor
const id = createShapeId()

beforeEach(() => {
	editor = new TestEditor()
	editor.createShape({
		id,
		type: 'arrow',
		props: { end: { x: 300, y: 0 }, richText: toRichText('Label') },
	})
})

afterEach(() => editor.dispose())

function label() {
	return getArrowLabelPosition(editor, editor.getShape<TLArrowShape>(id)!, false)
}

it('shares the label box until the arrow changes', () => {
	const first = label().box
	expect(label().box).toBe(first)
	editor.updateShape({ id, type: 'arrow', props: { end: { x: 500, y: 0 } } })
	expect(label().box.center.x).toBeGreaterThan(first.center.x)
})

it('moves the label without rebuilding the body when only the label position changes', () => {
	const first = label().box
	const body = editor.getShapeGeometry<Group2d>(id).children[0]
	editor.updateShape({ id, type: 'arrow', props: { labelPosition: 0.25 } })
	expect(label().box.center.x).toBeLessThan(first.center.x)
	expect(editor.getShapeGeometry<Group2d>(id).children[0]).toBe(body)
})

it('moves the label when a bound target moves', () => {
	const target = createShapeId()
	editor.createShape({ id: target, type: 'geo', x: 400 })
	createOrUpdateArrowBinding(editor, id, target, {
		terminal: 'end',
		isExact: true,
		isPrecise: true,
		normalizedAnchor: { x: 0.5, y: 0.5 },
		snap: 'none',
	})
	const first = label().box
	const body = editor.getShapeGeometry<Group2d>(id).children[0]
	editor.updateShape({ id: target, type: 'geo', x: 600 })
	expect(editor.getShapeGeometry<Group2d>(id).children[0]).not.toBe(body)
	expect(label().box.center.x).toBeGreaterThan(first.center.x)
})

it('builds debug geometry only while it is enabled', () => {
	const previous = debugFlags.debugGeometry.get()
	try {
		debugFlags.debugGeometry.set(false)
		expect(label().debugGeom).toHaveLength(0)
		debugFlags.debugGeometry.set(true)
		const debugBody = label().debugGeom[0] as Group2d
		expect(debugBody.children[0]).toBe(editor.getShapeGeometry<Group2d>(id).children[0])
		debugFlags.debugGeometry.set(false)
		expect(label().debugGeom).toHaveLength(0)
	} finally {
		debugFlags.debugGeometry.set(previous)
	}
})
