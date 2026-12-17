import { Editor, TLFrameShape, TLShapeId, createShapeId } from 'tldraw'

const GAP = 32
const PADDING = 48

/** Lays the given shapes out in a grid inside a new frame: a board you can share or export. */
export function arrangeIntoBoard(editor: Editor, ids: TLShapeId[], name: string) {
	const shapes = ids.map((id) => editor.getShape(id)).filter((s) => s !== undefined)
	if (shapes.length === 0) return
	const sized = shapes.map((shape) => ({ shape, bounds: editor.getShapePageBounds(shape)! }))
	const columns = Math.ceil(Math.sqrt(sized.length))
	const cellW = Math.max(...sized.map((s) => s.bounds.w))
	const cellH = Math.max(...sized.map((s) => s.bounds.h))
	const rows = Math.ceil(sized.length / columns)
	const origin = editor.getSelectionPageBounds()?.point ?? sized[0].bounds.point
	const frameId = createShapeId()

	editor.run(() => {
		editor.createShape<TLFrameShape>({
			id: frameId,
			type: 'frame',
			x: origin.x,
			y: origin.y,
			props: {
				name,
				w: PADDING * 2 + columns * cellW + (columns - 1) * GAP,
				h: PADDING * 2 + rows * cellH + (rows - 1) * GAP,
			},
		})
		editor.reparentShapes(
			sized.map((s) => s.shape.id),
			frameId
		)
		sized.forEach(({ shape }, i) => {
			editor.updateShape({
				id: shape.id,
				type: shape.type,
				x: PADDING + (i % columns) * (cellW + GAP),
				y: PADDING + Math.floor(i / columns) * (cellH + GAP),
			})
		})
	})
	editor.select(frameId)
	return frameId
}
