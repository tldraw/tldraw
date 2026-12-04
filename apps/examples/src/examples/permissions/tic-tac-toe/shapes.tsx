import {
	createShapeId,
	Geometry2d,
	HTMLContainer,
	Rectangle2d,
	ShapeUtil,
	StateNode,
	T,
	TLShape,
} from 'tldraw'

// ─── TYPE AUGMENTATION ────────────────────────────────────────────────────────

declare module 'tldraw' {
	interface TLGlobalShapePropsMap {
		'ttt-xbox': { w: number; h: number }
		'ttt-ocircle': { w: number; h: number }
		'ttt-board-line': { w: number; h: number }
	}
}

export type IXBoxShape = TLShape<'ttt-xbox'>
export type IOCircleShape = TLShape<'ttt-ocircle'>
export type IBoardLineShape = TLShape<'ttt-board-line'>

// ─── GRID CONSTANTS ───────────────────────────────────────────────────────────

export const CELL_SIZE = 120
export const PIECE_SIZE = 80
const PIECE_OFFSET = (CELL_SIZE - PIECE_SIZE) / 2 // 20

/** Top-left canvas position for a piece placed in the given cell. */
export function cellCorner(col: number, row: number) {
	return {
		x: col * CELL_SIZE + PIECE_OFFSET,
		y: row * CELL_SIZE + PIECE_OFFSET,
	}
}

export type Mark = 'x' | 'o'

export const PIECE_TYPE = { x: 'ttt-xbox', o: 'ttt-ocircle' } as const

/**
 * Each cell has a fixed shape id. The diff check can only look records up by id, so this is how it
 * tells whether a cell is taken: `before.get(cellShapeId(col, row))`.
 */
export function cellShapeId(col: number, row: number) {
	return createShapeId(`cell-${col}-${row}`)
}

/**
 * Derive the board cell (col, row) from a piece's top-left position.
 * Returns null if the position doesn't correspond to a valid cell.
 */
export function getShapeCell(shape: { x: number; y: number }): { col: number; row: number } | null {
	const col = Math.round((shape.x - PIECE_OFFSET) / CELL_SIZE)
	const row = Math.round((shape.y - PIECE_OFFSET) / CELL_SIZE)
	if (col < 0 || col > 2 || row < 0 || row > 2) return null
	return { col, row }
}

/**
 * Derive the cell (col, row) from a raw page point.
 * Returns null if the point is outside the 3×3 board area.
 */
export function getPointCell(x: number, y: number): { col: number; row: number } | null {
	const col = Math.floor(x / CELL_SIZE)
	const row = Math.floor(y / CELL_SIZE)
	if (col < 0 || col > 2 || row < 0 || row > 2) return null
	return { col, row }
}

// ─── X-BOX SHAPE ─────────────────────────────────────────────────────────────

/** Renders an X mark. Only Player X may create this shape. */
export class XBoxShapeUtil extends ShapeUtil<IXBoxShape> {
	static override type = 'ttt-xbox' as const
	static override props = { w: T.number, h: T.number }

	getDefaultProps(): IXBoxShape['props'] {
		return { w: PIECE_SIZE, h: PIECE_SIZE }
	}

	override canResize() {
		return false
	}
	override canEdit() {
		return false
	}
	override canBind() {
		return false
	}
	override isAspectRatioLocked() {
		return true
	}
	// The diff check rejects rotation, but `edit-shapes` can't tell a move from a rotation
	override hideRotateHandle() {
		return true
	}

	getGeometry(shape: IXBoxShape): Geometry2d {
		return new Rectangle2d({ width: shape.props.w, height: shape.props.h, isFilled: true })
	}

	component(shape: IXBoxShape) {
		const { w, h } = shape.props
		const pad = 14
		return (
			<HTMLContainer>
				<svg
					width={w}
					height={h}
					viewBox={`0 0 ${w} ${h}`}
					style={{ overflow: 'visible', display: 'block' }}
				>
					<line
						x1={pad}
						y1={pad}
						x2={w - pad}
						y2={h - pad}
						stroke="#cc2200"
						strokeWidth={9}
						strokeLinecap="round"
					/>
					<line
						x1={w - pad}
						y1={pad}
						x2={pad}
						y2={h - pad}
						stroke="#cc2200"
						strokeWidth={9}
						strokeLinecap="round"
					/>
				</svg>
			</HTMLContainer>
		)
	}

	getIndicatorPath(shape: IXBoxShape) {
		const path = new Path2D()
		path.rect(0, 0, shape.props.w, shape.props.h)
		return path
	}
}

// ─── O-CIRCLE SHAPE ──────────────────────────────────────────────────────────

/** Renders an O mark. Only Player O may create this shape. */
export class OCircleShapeUtil extends ShapeUtil<IOCircleShape> {
	static override type = 'ttt-ocircle' as const
	static override props = { w: T.number, h: T.number }

	getDefaultProps(): IOCircleShape['props'] {
		return { w: PIECE_SIZE, h: PIECE_SIZE }
	}

	override canResize() {
		return false
	}
	override canEdit() {
		return false
	}
	override canBind() {
		return false
	}
	override isAspectRatioLocked() {
		return true
	}
	// The diff check rejects rotation, but `edit-shapes` can't tell a move from a rotation
	override hideRotateHandle() {
		return true
	}

	getGeometry(shape: IOCircleShape): Geometry2d {
		return new Rectangle2d({ width: shape.props.w, height: shape.props.h, isFilled: true })
	}

	component(shape: IOCircleShape) {
		const { w, h } = shape.props
		const cx = w / 2
		const cy = h / 2
		const r = w / 2 - 13
		return (
			<HTMLContainer>
				<svg
					width={w}
					height={h}
					viewBox={`0 0 ${w} ${h}`}
					style={{ overflow: 'visible', display: 'block' }}
				>
					<circle cx={cx} cy={cy} r={r} fill="none" stroke="#0055cc" strokeWidth={9} />
				</svg>
			</HTMLContainer>
		)
	}

	getIndicatorPath(shape: IOCircleShape) {
		const { w, h } = shape.props
		const path = new Path2D()
		path.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
		return path
	}
}

// ─── BOARD LINE SHAPE ─────────────────────────────────────────────────────────

/**
 * One of the four lines that form the tic-tac-toe grid.
 * These are created programmatically during game setup and marked with
 * `meta.isBoard = true`. Permission rules prevent any player from
 * selecting, moving, or deleting them.
 */
export class BoardLineShapeUtil extends ShapeUtil<IBoardLineShape> {
	static override type = 'ttt-board-line' as const
	static override props = { w: T.number, h: T.number }

	getDefaultProps(): IBoardLineShape['props'] {
		return { w: 6, h: CELL_SIZE * 3 }
	}

	override canResize() {
		return false
	}
	override canEdit() {
		return false
	}
	override canBind() {
		return false
	}

	getGeometry(shape: IBoardLineShape): Geometry2d {
		return new Rectangle2d({ width: shape.props.w, height: shape.props.h, isFilled: true })
	}

	component(shape: IBoardLineShape) {
		return (
			<HTMLContainer>
				<div
					style={{
						width: shape.props.w,
						height: shape.props.h,
						backgroundColor: '#333',
						borderRadius: 3,
					}}
				/>
			</HTMLContainer>
		)
	}

	getIndicatorPath(shape: IBoardLineShape) {
		const path = new Path2D()
		path.rect(0, 0, shape.props.w, shape.props.h)
		return path
	}
}

// ─── PLACEMENT TOOL ──────────────────────────────────────────────────────────

/**
 * Click a cell to place your mark. The tool asks `create-shapes` first, with the piece it would
 * make, so the same handler that greys out the toolbar button also stops a click. The piece and
 * the turn change go in one `editor.run`, so the diff check sees them as one operation.
 */
abstract class PlaceTool extends StateNode {
	abstract mark: Mark

	override onEnter() {
		this.editor.setCursor({ type: 'cross', rotation: 0 })
	}

	override onPointerDown() {
		const pt = this.editor.inputs.getCurrentPagePoint()
		const cell = getPointCell(pt.x, pt.y)
		if (!cell) return
		const piece = {
			id: cellShapeId(cell.col, cell.row),
			type: PIECE_TYPE[this.mark],
			...cellCorner(cell.col, cell.row),
		}
		if (!this.editor.can('create-shapes', { shapes: [piece] })) return

		const doc = this.editor.getDocumentSettings()
		this.editor.run(() => {
			this.editor.createShape(piece)
			this.editor.updateDocumentSettings({
				meta: { ...doc.meta, turn: this.mark === 'x' ? 'o' : 'x' },
			})
		})
	}
}

export class XPlaceTool extends PlaceTool {
	static override id = 'x-place'
	override mark = 'x' as const
}

export class OPlaceTool extends PlaceTool {
	static override id = 'o-place'
	override mark = 'o' as const
}
