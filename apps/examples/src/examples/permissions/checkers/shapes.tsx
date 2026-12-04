import { Geometry2d, HTMLContainer, Rectangle2d, ShapeUtil, T, TLShape } from 'tldraw'

// ─── TYPE AUGMENTATION ────────────────────────────────────────────────────────

declare module 'tldraw' {
	interface TLGlobalShapePropsMap {
		// eslint-disable-next-line @typescript-eslint/no-empty-object-type
		'chk-board': {}
		'chk-piece': { fill: 'red' | 'blue'; label: string }
	}
}

export type IChkBoardShape = TLShape<'chk-board'>
export type IChkPieceShape = TLShape<'chk-piece'>

// ─── CONSTANTS ────────────────────────────────────────────────────────────────

export const CELL_SIZE = 80
export const PIECE_SIZE = 56
export const BOARD_SIZE = CELL_SIZE * 8 // 640
const PIECE_OFFSET = (CELL_SIZE - PIECE_SIZE) / 2 // 12

const LIGHT_SQUARE = '#f0d9b5'
const DARK_SQUARE = '#b58863'

/** Top-left canvas position for a piece at the given grid cell. */
export function pieceCorner(col: number, row: number) {
	return {
		x: col * CELL_SIZE + PIECE_OFFSET,
		y: row * CELL_SIZE + PIECE_OFFSET,
	}
}

// ─── BOARD SHAPE ──────────────────────────────────────────────────────────────

/**
 * Renders the full 8×8 board as an inline SVG.
 * The server creates it locked, so a click goes through it to the pieces. The diff check rejects
 * any change to it, including unlocking it.
 */
export class ChkBoardShapeUtil extends ShapeUtil<IChkBoardShape> {
	static override type = 'chk-board' as const
	static override props = {}

	getDefaultProps(): IChkBoardShape['props'] {
		return {}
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

	getGeometry(): Geometry2d {
		return new Rectangle2d({ width: BOARD_SIZE, height: BOARD_SIZE, isFilled: true })
	}

	component(_shape: IChkBoardShape) {
		const cells: React.ReactElement[] = []
		for (let row = 0; row < 8; row++) {
			for (let col = 0; col < 8; col++) {
				const isDark = (col + row) % 2 === 1
				cells.push(
					<rect
						key={`${row}-${col}`}
						x={col * CELL_SIZE}
						y={row * CELL_SIZE}
						width={CELL_SIZE}
						height={CELL_SIZE}
						fill={isDark ? DARK_SQUARE : LIGHT_SQUARE}
					/>
				)
			}
		}
		return (
			<HTMLContainer>
				<svg
					width={BOARD_SIZE}
					height={BOARD_SIZE}
					viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
					style={{ display: 'block', userSelect: 'none', pointerEvents: 'none' }}
				>
					{cells}
				</svg>
			</HTMLContainer>
		)
	}

	getIndicatorPath() {
		const path = new Path2D()
		path.rect(0, 0, BOARD_SIZE, BOARD_SIZE)
		return path
	}
}

// ─── PIECE SHAPE ──────────────────────────────────────────────────────────────

/**
 * A checkers piece: a colored circle with an optional label. Double-click your own piece, on your
 * turn, to crown it. The select tool asks `edit-shapes` before it calls `onDoubleClick`, so the
 * other side's pieces and out-of-turn pieces don't respond.
 */
export class ChkPieceShapeUtil extends ShapeUtil<IChkPieceShape> {
	static override type = 'chk-piece' as const
	static override props = {
		fill: T.literalEnum('red', 'blue'),
		label: T.string,
	}

	getDefaultProps(): IChkPieceShape['props'] {
		return { fill: 'red', label: '' }
	}

	override canResize() {
		return false
	}
	override canBind() {
		return false
	}
	override isAspectRatioLocked() {
		return true
	}
	override onDoubleClick(shape: IChkPieceShape) {
		return { ...shape, props: { ...shape.props, label: shape.props.label ? '' : 'King' } }
	}
	// The diff check rejects rotation, but `edit-shapes` can't tell a move from a rotation
	override hideRotateHandle() {
		return true
	}

	getGeometry(): Geometry2d {
		return new Rectangle2d({ width: PIECE_SIZE, height: PIECE_SIZE, isFilled: true })
	}

	component(shape: IChkPieceShape) {
		return (
			<HTMLContainer style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
				<div
					style={{
						width: PIECE_SIZE,
						height: PIECE_SIZE,
						borderRadius: '50%',
						backgroundColor: shape.props.fill === 'red' ? '#cc2200' : '#0055cc',
						border: '3px solid rgba(255,255,255,0.4)',
						boxShadow: '0 2px 4px rgba(0,0,0,0.4)',
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'center',
						color: 'white',
						fontWeight: 'bold',
						fontSize: 13,
						userSelect: 'none',
					}}
				>
					{shape.props.label}
				</div>
			</HTMLContainer>
		)
	}

	getIndicatorPath() {
		const path = new Path2D()
		path.arc(PIECE_SIZE / 2, PIECE_SIZE / 2, PIECE_SIZE / 2, 0, Math.PI * 2)
		return path
	}
}
