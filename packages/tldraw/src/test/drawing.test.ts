import { PageRecordType, TLDrawShape, TLHighlightShape, b64Vecs, last } from '@tldraw/editor'
import { vi } from 'vitest'
import { base64ToPoints } from '../lib/utils/test-helpers'
import { TEST_DRAW_SHAPE_SCREEN_POINTS } from './drawing.data'
import { TestEditor } from './TestEditor'

vi.useFakeTimers()

let editor: TestEditor

afterEach(() => {
	editor?.dispose()
})

beforeEach(() => {
	editor = new TestEditor()

	editor.createShapes([])
})

type DrawableShape = TLDrawShape | TLHighlightShape

for (const toolType of ['draw', 'highlight'] as const) {
	describe(`When ${toolType}ing...`, () => {
		it('Creates a dot', () => {
			editor
				.setCurrentTool(toolType)
				.pointerDown(60, 60)
				.expectToBeIn(`${toolType}.drawing`)
				.pointerUp()
				.expectToBeIn(`${toolType}.idle`)

			expect(editor.getCurrentPageShapes()).toHaveLength(1)

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.type).toBe(toolType)
			expect(shape.props.segments.length).toBe(1)

			const segment = shape.props.segments[0]
			expect(segment.type).toBe('free')
		})

		it('Creates a dot when shift is held down', () => {
			editor
				.setCurrentTool(toolType)
				.keyDown('Shift')
				.pointerDown(60, 60)
				.expectToBeIn(`${toolType}.drawing`)
				.pointerUp()
				.expectToBeIn(`${toolType}.idle`)

			expect(editor.getCurrentPageShapes()).toHaveLength(1)

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.type).toBe(toolType)
			expect(shape.props.segments.length).toBe(1)

			const segment = shape.props.segments[0]
			expect(segment.type).toBe('straight')
		})

		it('Creates a free draw line when shift is not held', () => {
			editor.setCurrentTool(toolType).pointerDown(10, 10).pointerMove(20, 20)

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.props.segments.length).toBe(1)

			const segment = shape.props.segments[0]
			expect(segment.type).toBe('free')
		})

		it('Creates a straight line when shift is held', () => {
			editor.setCurrentTool(toolType).keyDown('Shift').pointerDown(10, 10).pointerMove(20, 20)

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.props.segments.length).toBe(1)

			const segment = shape.props.segments[0]
			expect(segment.type).toBe('straight')

			const points = base64ToPoints(segment.path, segment.dim)
			expect(points.length).toBe(2)
		})

		it('Switches between segment types when shift is pressed / released  (starting with shift up)', () => {
			editor
				.setCurrentTool(toolType)
				.pointerDown(10, 10)
				.pointerMove(20, 20)
				.keyDown('Shift')
				.pointerMove(30, 30)
				.keyUp('Shift')
				.pointerMove(40, 40)
				.pointerUp()

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.props.segments.length).toBe(3)

			expect(shape.props.segments[0].type).toBe('free')
			expect(shape.props.segments[1].type).toBe('straight')
			expect(shape.props.segments[2].type).toBe('free')
		})

		it('Switches between segment types when shift is pressed / released (starting with shift down)', () => {
			editor
				.setCurrentTool(toolType)
				.keyDown('Shift')
				.pointerDown(10, 10)
				.pointerMove(20, 20)
				.keyUp('Shift')
				.pointerMove(30, 30)
				.keyDown('Shift')
				.pointerMove(40, 40)
				.pointerUp()

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.props.segments.length).toBe(3)

			expect(shape.props.segments[0].type).toBe('straight')
			expect(shape.props.segments[1].type).toBe('free')
			expect(shape.props.segments[2].type).toBe('straight')
		})

		it('Switches segment types after the same screen distance regardless of zoom', () => {
			// Without the zoom correction the threshold is 4 canvas units, which at 800% is
			// 32 screen pixels of the stroke not following the pointer (#10392).
			editor.setCamera({ x: 0, y: 0, z: 8 })
			editor
				.setCurrentTool(toolType)
				.pointerDown(100, 100)
				.pointerMove(120, 100)
				.keyDown('Shift')
				.pointerMove(125, 100)

			let shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.props.segments.map((s) => s.type)).toEqual(['free', 'straight'])

			editor.keyUp('Shift').pointerMove(130, 100)

			shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.props.segments.map((s) => s.type)).toEqual(['free', 'straight', 'free'])
		})

		it('Does not switch segment types until the pointer has moved past the drag distance', () => {
			editor.setCamera({ x: 0, y: 0, z: 8 })
			editor
				.setCurrentTool(toolType)
				.pointerDown(100, 100)
				.pointerMove(120, 100)
				.keyDown('Shift')
				.pointerMove(123, 100)

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.props.segments.map((s) => s.type)).toEqual(['free'])
		})

		it('Extends previously drawn line when shift is held', () => {
			editor
				.setCurrentTool(toolType)
				.keyDown('Shift')
				.pointerDown(10, 10)
				.pointerUp()
				.pointerDown(20, 20)

			const shape1 = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape1.props.segments.length).toBe(2)
			expect(shape1.props.segments[0].type).toBe('straight')
			expect(shape1.props.segments[1].type).toBe('straight')

			editor.pointerUp().pointerDown(30, 30).pointerUp()

			const shape2 = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape2.props.segments.length).toBe(3)
			expect(shape2.props.segments[2].type).toBe('straight')
		})

		it('Does not extends previously drawn line after switching to another tool', () => {
			editor
				.setCurrentTool(toolType)
				.pointerDown(10, 10)
				.pointerUp()
				.setCurrentTool('select')
				.setCurrentTool(toolType)
				.keyDown('Shift')
				.pointerDown(20, 20)
				.pointerMove(30, 30)

			expect(editor.getCurrentPageShapes()).toHaveLength(2)

			const shape1 = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape1.props.segments.length).toBe(1)
			expect(shape1.props.segments[0].type).toBe('free')

			const shape2 = editor.getCurrentPageShapes()[1] as DrawableShape
			expect(shape2.props.segments.length).toBe(1)
			expect(shape2.props.segments[0].type).toBe('straight')
		})

		it('Does not extend previously drawn line after changing page', () => {
			// regression for #10400: shift-clicking after a page change appended a
			// segment to the shape on the old page instead of starting a new shape
			const page1Id = editor.getCurrentPageId()
			editor.setCurrentTool(toolType).pointerDown(10, 10).pointerMove(20, 20).pointerUp()

			const shapeOnPage1 = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shapeOnPage1.props.segments.length).toBe(1)

			const page2Id = PageRecordType.createId()
			editor.createPage({ id: page2Id, name: 'Page 2' })
			editor.setCurrentPage(page2Id)
			editor.keyDown('Shift').pointerDown(30, 30).pointerMove(40, 40).pointerUp()

			expect(editor.getCurrentPageShapes()).toHaveLength(1)
			const shapeOnPage2 = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shapeOnPage2.id).not.toBe(shapeOnPage1.id)
			expect(editor.isShapeInPage(shapeOnPage2, page2Id)).toBe(true)
			expect(shapeOnPage2.props.segments.length).toBe(1)
			expect(shapeOnPage2.props.segments[0].type).toBe('straight')

			// The shape on the first page is untouched
			expect(editor.getShape(shapeOnPage1.id)).toEqual(shapeOnPage1)
			expect(editor.isShapeInPage(shapeOnPage1.id, page1Id)).toBe(true)
		})

		it('Snaps to 15 degree angle when shift is held', () => {
			const magnitude = 10
			const angle = (17 * Math.PI) / 180
			const x = magnitude * Math.cos(angle)
			const y = magnitude * Math.sin(angle)

			const snappedAngle = (15 * Math.PI) / 180
			const snappedX = magnitude * Math.cos(snappedAngle)
			const snappedY = magnitude * Math.sin(snappedAngle)

			editor.setCurrentTool(toolType).keyDown('Shift').pointerDown(0, 0).pointerMove(x, y)

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			const segment = shape.props.segments[0]
			const points = base64ToPoints(segment.path, segment.dim)
			expect(points[1].x).toBeCloseTo(snappedX)
			expect(points[1].y).toBeCloseTo(snappedY)
		})

		it('Doesnt snap to 15 degree angle when cmd is held', () => {
			const magnitude = 10
			const angle = (17 * Math.PI) / 180
			const x = magnitude * Math.cos(angle)
			const y = magnitude * Math.sin(angle)

			// Shift held during pointerDown enters straight-line (angle-snapping) mode.
			// Cmd pressed after pointerDown disables the angle snap. We press cmd
			// after pointerDown so the accel-to-erase shortcut (which fires from
			// the tool's idle state) doesn't intercept it.
			editor
				.setCurrentTool(toolType)
				.keyDown('Shift')
				.pointerDown(0, 0)
				.keyDown('Meta')
				.pointerMove(x, y)

			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			const segment = shape.props.segments[0]
			const points = base64ToPoints(segment.path, segment.dim)
			expect(points[1].x).toBeCloseTo(x)
			expect(points[1].y).toBeCloseTo(y)
		})

		it('Snaps to start or end of straight segments in self when shift + cmd is held', () => {
			editor
				.setCurrentTool(toolType)
				.keyDown('Shift')
				.pointerDown(0, 0)
				.pointerUp()
				.pointerDown(0, 10)
				.pointerUp()
				.pointerDown(10, 0)
				.pointerUp()
				.pointerDown(10, 0)
				.pointerMove(1, 0) // very close to first point

			const shape1 = editor.getCurrentPageShapes()[0] as DrawableShape
			const segment1 = last(shape1.props.segments)!
			const points1 = base64ToPoints(segment1.path, segment1.dim)
			const point1 = last(points1)!
			expect(point1.x).toBe(1)

			editor.keyDown('Meta')
			const shape2 = editor.getCurrentPageShapes()[0] as DrawableShape
			const segment2 = last(shape2.props.segments)!
			const points2 = base64ToPoints(segment2.path, segment2.dim)
			const point2 = last(points2)!
			expect(point2.x).toBe(0)
		})

		it('Snaps to position along straight segments in self when shift + cmd is held', () => {
			editor
				.setCurrentTool(toolType)
				.keyDown('Shift')
				.pointerDown(0, 0)
				.pointerUp()
				.pointerDown(0, 10)
				.pointerUp()
				.pointerDown(10, 5)
				.pointerUp()
				.pointerDown(10, 5)
				.pointerMove(1, 5)

			const shape1 = editor.getCurrentPageShapes()[0] as DrawableShape
			const segment1 = last(shape1.props.segments)!
			const points1 = base64ToPoints(segment1.path, segment1.dim)
			const point1 = last(points1)!
			expect(point1.x).toBe(1)

			editor.keyDown('Meta')
			const shape2 = editor.getCurrentPageShapes()[0] as DrawableShape
			const segment2 = last(shape2.props.segments)!
			const points2 = base64ToPoints(segment2.path, segment2.dim)
			const point2 = last(points2)!
			expect(point2.x).toBe(0)
		})

		it('Deletes very short lines on interrupt', () => {
			editor.setCurrentTool(toolType).pointerDown(0, 0).pointerMove(0.1, 0.1).interrupt()
			expect(editor.getCurrentPageShapes()).toHaveLength(0)
		})

		it('Does not delete longer lines on interrupt', () => {
			editor.setCurrentTool(toolType).pointerDown(0, 0).pointerMove(5, 5).interrupt()
			expect(editor.getCurrentPageShapes()).toHaveLength(1)
		})

		it('Completes on cancel', () => {
			editor.setCurrentTool(toolType).pointerDown(0, 0).pointerMove(5, 5).cancel()
			expect(editor.getCurrentPageShapes()).toHaveLength(1)
			const shape = editor.getCurrentPageShapes()[0] as DrawableShape
			expect(shape.props.segments.length).toBe(1)
		})

		describe('chooses the segment encoding from the input device', () => {
			const getFirstSegment = () => {
				const shape = editor.getCurrentPageShapes()[0] as DrawableShape
				return shape.props.segments[0]
			}

			it('drops pressure (2D) for a non-pressure device like a mouse', () => {
				editor.setCurrentTool(toolType).pointerDown(0, 0).pointerMove(10, 10).pointerMove(20, 5)

				const segment = getFirstSegment()
				expect(segment.dim).toBe(2)

				const zs = base64ToPoints(segment.path, segment.dim).map((p) => p.z!)
				expect(zs.every((z) => Math.abs(z - 0.5) < 0.01)).toBe(true)
			})

			it('keeps full 3D and preserves varying pressure for a pen', () => {
				editor
					.setCurrentTool(toolType)
					.pointerDown(0, 0, { isPen: true, point: { x: 0, y: 0, z: 0.3 } })
					.pointerMove(10, 10, { isPen: true, point: { x: 10, y: 10, z: 0.6 } })
					.pointerMove(20, 5, { isPen: true, point: { x: 20, y: 5, z: 0.9 } })

				const segment = getFirstSegment()
				expect(segment.dim).toBeUndefined()

				const zs = base64ToPoints(segment.path, segment.dim).map((p) => p.z!)
				expect(zs.some((z) => Math.abs(z - 0.5) > 0.01)).toBe(true)
				expect(new Set(zs.map((z) => z.toFixed(2))).size).toBeGreaterThan(1)
			})

			it('keeps 3D for a stylus that reports as a mouse (pressure that is not the fabricated 0.5)', () => {
				editor
					.setCurrentTool(toolType)
					.pointerDown(0, 0, { point: { x: 0, y: 0, z: 0.7 } })
					.pointerMove(10, 10, { point: { x: 10, y: 10, z: 0.7 } })

				expect(getFirstSegment().dim).toBeUndefined()
			})
		})
	})
}

it('serializes a freehand stroke from recorded screen points at 1×', () => {
	editor.setCurrentTool('draw').setCamera({ x: 0, y: 0, z: 1 })

	const [first, ...rest] = TEST_DRAW_SHAPE_SCREEN_POINTS
	editor.pointerMove(first.x, first.y).pointerDown()

	for (const point of rest) {
		editor.pointerMove(point.x, point.y)
	}

	editor.pointerUp()
	editor.selectAll()

	const shape = { ...editor.getLastCreatedShape() }
	delete (shape as any).id
	expect(shape).toMatchSnapshot('draw shape')
})

// Paths store Float16 deltas, which overflow to Infinity past 65,504; rendering an infinite line
// never finished
it.each([
	[70_000, 0],
	[-150_000, 90_000],
])('Shift-clicks a straight line %d, %d units away', (dx, dy) => {
	editor.setCamera({ x: 0, y: 0, z: 0.05 })
	editor.setCurrentTool('draw').pointerDown(10, 10).pointerUp()
	editor
		.keyDown('Shift')
		.pointerDown(10 + dx * 0.05, 10 + dy * 0.05)
		.pointerUp()
		.keyUp('Shift')

	const shape = editor.getCurrentPageShapes()[0] as TLDrawShape
	const [first] = shape.props.segments
	const start = b64Vecs.decodeFirstPoint(first.path, first.dim)!
	const segment = last(shape.props.segments)!
	const points = b64Vecs.decodePoints(segment.path, segment.dim)
	expect(segment.type).toBe('straight')
	expect(last(points)).toMatchObject({ x: start.x + dx, y: start.y + dy })
	expect(editor.getShapePageBounds(shape)).toMatchObject({ w: Math.abs(dx), h: Math.abs(dy) })
})
