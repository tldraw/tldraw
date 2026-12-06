import {
	createShapeId,
	Editor,
	TLComponents,
	Tldraw,
	TLOnBeforeCommit,
	TLRecord,
	TLRecordReader,
	TLShape,
} from 'tldraw'
import 'tldraw/tldraw.css'
import { RejectionToasts } from '../../../permissions-fixtures/demo'

function isInFrame(shape: TLShape, records: TLRecordReader) {
	if (shape.type === 'frame') return true
	const parent = records.get(shape.parentId)
	return parent?.typeName === 'shape' && parent.type === 'frame'
}

function kindOf(shape: TLShape) {
	return shape.type === 'geo' ? (shape.props as { geo: string }).geo : shape.type
}

function isShape(record: TLRecord): record is TLShape {
	return record.typeName === 'shape'
}

// [1]
const onBeforeCommit: TLOnBeforeCommit = ({ diff, after }) => {
	const added = Object.values(diff.added).filter(isShape)
	const updated = Object.values(diff.updated).filter(
		(pair): pair is [TLShape, TLShape] => isShape(pair[0]) && isShape(pair[1])
	)
	for (const shape of added) {
		if (!isInFrame(shape, after)) return { reason: 'Add new shapes inside a frame' }
	}

	// [2]
	const moved = updated
		.filter(([from, to]) => from.x !== to.x || from.y !== to.y)
		.map(([, to]) => kindOf(to))
	if (moved.includes('rectangle') && moved.includes('ellipse')) {
		return { reason: 'Rectangles and ellipses cannot move together' }
	}
	return true
}

function addStartShapes(editor: Editor) {
	if (editor.getCurrentPageShapes().length) return
	const frameId = createShapeId('frame')
	editor.createShapes([
		{ id: frameId, type: 'frame', x: 100, y: 100, props: { w: 600, h: 400 } },
		{ type: 'geo', parentId: frameId, x: 60, y: 80, props: { geo: 'rectangle', w: 160, h: 100 } },
		{ type: 'geo', parentId: frameId, x: 320, y: 80, props: { geo: 'ellipse', w: 160, h: 100 } },
	])
}

const components: TLComponents = { TopPanel: RejectionToasts }

export default function PlacementRulesExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw
				persistenceKey="permissions-placement-rules"
				onBeforeCommit={onBeforeCommit}
				onMount={addStartShapes}
				components={components}
			/>
		</div>
	)
}

/*
[1]
`onBeforeCommit` sees each new shape after the change. A new shape that is not a frame must have a
frame as its parent. The parent can be new in the same operation, for example when you paste a
frame with shapes in it, so the check reads it with `after.get`. After that, you can move the shape
anywhere.

Groups are not handled here: a new shape in a group in a frame is rejected. To allow it, walk up
the parents until you find a frame.

[2]
A drag is one operation for all the selected shapes, so the check sees every shape that moved
together. A shape moves when its `x` or `y` changes. A rotation or resize of a selection also moves
shapes, so it is rejected too.
*/
