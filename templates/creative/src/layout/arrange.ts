import { Box, Editor, TLFrameShape, TLShapeId, createShapeId } from 'tldraw'

const GAP = 32
const PADDING = 48

/** Lays the given shapes out in columns inside a new frame: a board you can share or export. */
export function arrangeIntoBoard(editor: Editor, ids: TLShapeId[], name: string) {
	const shapes = ids.map((id) => editor.getShape(id)).filter((s) => s !== undefined)
	if (shapes.length === 0) return
	const sized = shapes.map((shape) => ({ shape, bounds: editor.getShapePageBounds(shape)! }))
	const columns = Math.ceil(Math.sqrt(sized.length))
	const cellW = Math.max(...sized.map((s) => s.bounds.w))
	const origin = Box.Common(sized.map((s) => s.bounds)).point
	const frameId = createShapeId()

	// Masonry: each shape goes to the bottom of the shortest column, so mixed aspect ratios pack.
	const columnHeights = new Array(columns).fill(0)
	const positions = sized.map(({ bounds }) => {
		const column = columnHeights.indexOf(Math.min(...columnHeights))
		const position = { x: PADDING + column * (cellW + GAP), y: PADDING + columnHeights[column] }
		columnHeights[column] += bounds.h + GAP
		return position
	})

	editor.run(() => {
		// Without a parent, tldraw puts a new shape inside any frame under it.
		editor.createShape<TLFrameShape>({
			id: frameId,
			type: 'frame',
			parentId: editor.getCurrentPageId(),
			x: origin.x,
			y: origin.y,
			props: {
				name,
				w: PADDING * 2 + columns * cellW + (columns - 1) * GAP,
				h: PADDING * 2 + Math.max(...columnHeights) - GAP,
			},
		})
		editor.reparentShapes(
			sized.map((s) => s.shape.id),
			frameId
		)
		sized.forEach(({ shape }, i) => {
			editor.updateShape({ id: shape.id, type: shape.type, ...positions[i] })
		})
	})
	editor.select(frameId)
	return frameId
}
