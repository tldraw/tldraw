import {
	IndexKey,
	TLGeoShape,
	TLLineShape,
	createShapeId,
	mockUniqueId,
	sortByIndex,
	structuredClone,
} from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from '../../../test/TestEditor'
import { PathBuilder } from '../shared/PathBuilder'
import { LineShapeUtil } from './LineShapeUtil'

let nextId = 0
mockUniqueId(() => 'id' + nextId++)

let editor: TestEditor
const id = createShapeId('line1')

vi.useFakeTimers()

beforeEach(() => {
	editor = new TestEditor()
	editor
		.selectAll()
		.deleteShapes(editor.getSelectedShapeIds())
		.createShapes([
			{
				id: id,
				type: 'line',
				x: 150,
				y: 150,
				props: {
					points: {
						a1: { id: 'a1', index: 'a1' as IndexKey, x: 0, y: 0 },
						a2: { id: 'a2', index: 'a2' as IndexKey, x: 100, y: 100 },
					},
				},
			},
		])
})

const getShape = () => editor.getShape<TLLineShape>(id)!
const getHandles = () => editor.getShapeHandles<TLLineShape>(id)!

it('shares the current line path and handles and rebuilds them after undo', () => {
	const util = editor.getShapeUtil<LineShapeUtil>('line')
	const original = getShape()
	const handles = util.getHandles(original)
	expect(util.getHandles(original)).toBe(handles)
	editor.markHistoryStoppingPoint()
	const { points } = original.props
	editor.updateShape<TLLineShape>({
		id,
		type: 'line',
		props: { points: { ...points, a2: { ...points.a2, x: 200 } } },
	})
	expect(util.getHandles(getShape())[2].x).toBe(200)

	const build = vi.spyOn(PathBuilder, 'lineThroughPoints')
	try {
		editor.undo()
		const restored = util.getHandles(getShape())
		expect(restored).toEqual(handles)
		expect(restored).not.toBe(handles)
		expect(util.getGeometry(getShape()).bounds.w).toBe(100)
		expect(build).toHaveBeenCalledTimes(1)
	} finally {
		build.mockRestore()
	}
})

it('uses the supplied line snapshot even when the store has a newer revision', () => {
	const original = getShape()
	const { points } = original.props
	editor.updateShape<TLLineShape>({
		id,
		type: 'line',
		props: { points: { ...points, a2: { ...points.a2, x: 200 } } },
	})
	const util = editor.getShapeUtil<LineShapeUtil>('line')
	expect(util.getGeometry(getShape()).bounds.w).toBe(200)
	expect(util.getGeometry(original).bounds.w).toBe(100)
	expect(util.getHandles(original)[2].x).toBe(100)
})

describe('Translating', () => {
	it('updates the line', () => {
		editor.select(id)
		editor.pointerDown(25, 25, { target: 'shape', shape: getShape() })
		editor.pointerMove(50, 50) // Move shape by 25, 25
		editor.expectShapeToMatch<TLLineShape>({
			id: id,
			x: 175,
			y: 175,
		})
	})

	it('updates the line when rotated', () => {
		editor.select(id)

		const shape = getShape()
		editor.updateShape({ ...shape, rotation: Math.PI / 2 })

		editor.pointerDown(250, 250, { target: 'shape', shape: shape })
		editor.pointerMove(300, 400) // Move shape by 50, 150

		editor.expectShapeToMatch<TLLineShape>({
			id: id,
			x: 200,
			y: 300,
		})
	})
})

describe('Mid-point handles', () => {
	it('create new handle', () => {
		editor.select(id)

		editor.pointerDown(200, 200, {
			target: 'handle',
			shape: getShape(),
			handle: getHandles()[1],
		})
		editor.pointerMove(349, 349).pointerMove(350, 350) // Move handle by 150, 150
		editor.pointerUp()

		editor.expectShapeToMatch({
			id: id,
			props: {
				points: {
					a1: { id: 'a1', index: 'a1', x: 0, y: 0 },
					a1V: { id: 'a1V', index: 'a1V', x: 200, y: 200 },
					a2: { id: 'a2', index: 'a2', x: 100, y: 100 },
				},
			},
		})
	})

	it('allows snapping with mid-point handles', () => {
		editor.createShapes([
			{ id: createShapeId(), type: 'geo', x: 200, y: 200, props: { w: 100, h: 100 } },
		])

		editor.select(id)

		editor
			.pointerDown(200, 200, {
				target: 'handle',
				shape: getShape(),
				handle: getHandles()[1],
			})
			.pointerMove(198, 230, undefined, { ctrlKey: true })

		expect(editor.snaps.getIndicators()).toHaveLength(1)
		expect(editor.getShapeHandles(id)).toHaveLength(5) // 3 real + 2
		const points = editor.getShape<TLLineShape>(id)!.props.points
		expect(points).toStrictEqual({
			a1: { id: 'a1', index: 'a1', x: 0, y: 0 },
			a1V: { id: 'a1V', index: 'a1V', x: 50, y: 80 },
			a2: { id: 'a2', index: 'a2', x: 100, y: 100 },
		})
	})

	it('allows snapping with created mid-point handles', () => {
		editor.createShapes([
			{ id: createShapeId(), type: 'geo', x: 200, y: 200, props: { w: 100, h: 100 } },
		])

		// 2 actual points, plus 1 mid-points:
		expect(getHandles()).toHaveLength(3)

		// use a mid-point handle to create a new handle
		editor
			.select(id)
			.pointerDown(200, 200, {
				target: 'handle',
				shape: getShape(),
				handle: getHandles().sort(sortByIndex)[1]!,
			})
			.pointerMove(230, 200)
			.pointerMove(240, 200)
			.pointerMove(200, 200)
			.pointerUp()

		// 3 actual points, plus 2 mid-points:
		expect(getHandles()).toHaveLength(5)

		// now, try dragging the newly created handle. it should still snap:
		editor
			.pointerDown(200, 200, {
				target: 'handle',
				shape: getShape(),
				handle: getHandles().sort(sortByIndex)[2],
			})
			.pointerMove(198, 230, undefined, { ctrlKey: true })

		expect(editor.snaps.getIndicators()).toHaveLength(1)
		expect(editor.getShapeHandles(id)).toHaveLength(5) // 3 real + 2
		const points = editor.getShape<TLLineShape>(id)!.props.points
		expect(points).toStrictEqual({
			a1: { id: 'a1', index: 'a1', x: 0, y: 0 },
			a1V: { id: 'a1V', index: 'a1V', x: 50, y: 80 },
			a2: { id: 'a2', index: 'a2', x: 100, y: 100 },
		})
	})
})

describe('Snapping', () => {
	beforeEach(() => {
		editor.updateShape({
			id: id,
			type: 'line',
			props: {
				points: {
					a1: { id: 'a1', index: 'a1' as IndexKey, x: 0, y: 0 },
					a2: { id: 'a2', index: 'a2' as IndexKey, x: 100, y: 0 },
					a3: { id: 'a3', index: 'a3' as IndexKey, x: 100, y: 100 },
					a4: { id: 'a4', index: 'a4' as IndexKey, x: 0, y: 100 },
				},
			},
		})
	})

	it('snaps endpoints to itself', () => {
		editor.select(id)

		editor
			.pointerDown(0, 0, { target: 'handle', shape: getShape(), handle: getHandles()[0] })
			.pointerMove(50, 95, undefined, { ctrlKey: true })

		expect(editor.snaps.getIndicators()).toHaveLength(1)
		editor.expectShapeToMatch({
			id: id,
			props: {
				points: {
					a1: { id: 'a1', index: 'a1', x: 50, y: 100 },
					a2: { id: 'a2', index: 'a2', x: 100, y: 0 },
					a3: { id: 'a3', index: 'a3', x: 100, y: 100 },
					a4: { id: 'a4', index: 'a4', x: 0, y: 100 },
				},
			},
		})
	})

	it('snaps endpoints to its vertices', () => {
		editor.select(id)

		editor
			.pointerDown(0, 0, { target: 'handle', shape: getShape(), handle: getHandles()[0] })
			.pointerMove(3, 95, undefined, { ctrlKey: true })

		expect(editor.snaps.getIndicators()).toHaveLength(1)
		editor.expectShapeToMatch({
			id: id,
			props: {
				points: {
					a1: { id: 'a1', index: 'a1', x: 0, y: 100 },
					a2: { id: 'a2', index: 'a2', x: 100, y: 0 },
					a3: { id: 'a3', index: 'a3', x: 100, y: 100 },
					a4: { id: 'a4', index: 'a4', x: 0, y: 100 },
				},
			},
		})
	})

	it("doesn't snap to the segment of the current handle", () => {
		editor.select(id)

		editor
			.pointerDown(0, 0, { target: 'handle', shape: getShape(), handle: getHandles()[0] })
			.pointerMove(5, 2, undefined, { ctrlKey: true })

		expect(editor.snaps.getIndicators()).toHaveLength(0)
		editor.expectShapeToMatch({
			id: id,
			props: {
				points: {
					a1: { id: 'a1', index: 'a1', x: 5, y: 2 },
					a2: { id: 'a2', index: 'a2', x: 100, y: 0 },
					a3: { id: 'a3', index: 'a3', x: 100, y: 100 },
					a4: { id: 'a4', index: 'a4', x: 0, y: 100 },
				},
			},
		})
	})

	it('snaps to vertices on other line shapes', () => {
		editor.createShapes([
			{
				id: createShapeId(),
				type: 'line',
				x: 150,
				y: 150,
				props: {
					points: {
						a1: { id: 'a1', index: 'a1' as IndexKey, x: 200, y: 0 },
						a2: { id: 'a2', index: 'a2' as IndexKey, x: 300, y: 0 },
					},
				},
			},
		])

		editor.select(id)

		const handle = getHandles()[0]
		editor
			.pointerDown(handle.x, handle.y, { target: 'handle', shape: getShape(), handle })
			.pointerMove(205, 1, undefined, { ctrlKey: true })

		expect(editor.snaps.getIndicators()).toHaveLength(1)
		editor.expectShapeToMatch({
			id: id,
			props: {
				points: {
					a1: { id: 'a1', index: 'a1', x: 200, y: 0 },
					a2: { id: 'a2', index: 'a2', x: 100, y: 0 },
					a3: { id: 'a3', index: 'a3', x: 100, y: 100 },
					a4: { id: 'a4', index: 'a4', x: 0, y: 100 },
				},
			},
		})
	})
})

describe('Misc', () => {
	it('preserves handle positions on spline type change', () => {
		editor.select(id)
		const shape = getShape()
		const prevPoints = structuredClone(shape.props.points)

		editor.updateShapes([
			{
				...shape,
				props: {
					spline: 'cubic',
				},
			},
		])

		editor.expectShapeToMatch<TLLineShape>({
			id,
			props: {
				spline: 'cubic',
				points: prevPoints,
			},
		})
	})

	it('resizes', () => {
		editor.select(id)

		editor
			.pointerDown(150, 0, { target: 'selection', handle: 'bottom' })
			.pointerMove(150, 600) // Resize shape by 0, 600
			.expectToBeIn('select.resizing')

		expect(editor.getShape(id)!).toMatchSnapshot('line shape after resize')
	})

	it('nudges', () => {
		editor.select(id)
		editor.nudgeShapes(editor.getSelectedShapeIds(), { x: 1, y: 0 })

		editor.expectShapeToMatch<TLLineShape>({
			id: id,
			x: 151,
			y: 150,
		})

		editor.nudgeShapes(editor.getSelectedShapeIds(), { x: 0, y: 10 })

		editor.expectShapeToMatch<TLLineShape>({
			id: id,
			x: 151,
			y: 160,
		})
	})

	it('align', () => {
		const boxID = createShapeId('box1')
		editor.createShapes([{ id: boxID, type: 'geo', x: 500, y: 150, props: { w: 100, h: 50 } }])

		const box = editor.getShape<TLGeoShape>(boxID)!
		const line = getShape()

		editor.select(boxID, id)

		expect(editor.getShapePageBounds(box)!.maxX).not.toEqual(editor.getShapePageBounds(line)!.maxX)
		editor.alignShapes(editor.getSelectedShapeIds(), 'right')
		vi.advanceTimersByTime(1000)
		expect(editor.getShapePageBounds(box)!.maxX).toEqual(editor.getShapePageBounds(line)!.maxX)

		expect(editor.getShapePageBounds(box)!.maxY).not.toEqual(editor.getShapePageBounds(line)!.maxY)
		editor.alignShapes(editor.getSelectedShapeIds(), 'bottom')
		vi.advanceTimersByTime(1000)
		expect(editor.getShapePageBounds(box)!.maxY).toEqual(editor.getShapePageBounds(line)!.maxY)
	})

	it('duplicates', () => {
		editor.select(id)

		editor.keyDown('Alt').pointerDown(25, 25, { target: 'shape', shape: getShape() })
		editor.pointerMove(50, 50) // Move shape by 25, 25
		editor.pointerUp().keyUp('Alt')

		expect(Array.from(editor.getCurrentPageShapeIds().values()).length).toEqual(2)
	})

	it('duplicates a zero-length line without mutating the source', () => {
		// onBeforeCreate nudges on create, so collapse the points afterwards
		editor.updateShapes([
			{
				id,
				type: 'line',
				props: {
					points: {
						a1: { id: 'a1', index: 'a1' as IndexKey, x: 5, y: 5 },
						a2: { id: 'a2', index: 'a2' as IndexKey, x: 5, y: 5 },
					},
				},
			},
		])
		const before = structuredClone(getShape().props.points)

		expect(() => editor.duplicateShapes([id])).not.toThrow()

		expect(getShape().props.points).toEqual(before)
		const duplicate = editor.getCurrentPageShapes().find((s) => s.id !== id) as TLLineShape
		expect(duplicate.props.points.a2).toMatchObject({ x: 5.1, y: 5.1 })
	})

	it('deletes', () => {
		editor.select(id)

		editor.keyDown('Alt').pointerDown(25, 25, { target: 'shape', shape: getShape() })
		editor.pointerMove(50, 50) // Move shape by 25, 25
		editor.pointerUp().keyUp('Alt')

		let ids = Array.from(editor.getCurrentPageShapeIds().values())
		expect(ids.length).toEqual(2)

		const duplicate = ids.filter((i) => i !== id)[0]
		editor.select(duplicate)

		editor.deleteShapes(editor.getSelectedShapeIds())

		ids = Array.from(editor.getCurrentPageShapeIds().values())
		expect(ids.length).toEqual(1)
		expect(ids[0]).toEqual(id)
	})
})

describe('Line points: id-mapped object with a decoupled index', () => {
	// `points` is an "id-mapped object": each entry's key === its `id`. The `index`
	// is a separate fractional index used only for ordering. A vertex handle's id is
	// the point's id (not its index), so a handle round-trips to the right point even
	// when key !== index. Malformed data (two points sharing an index) is tolerated on
	// the read path rather than crashing. See #9267.

	it('drags a point in place on a line whose keys differ from their indices', () => {
		// valid: key === id ('a'/'b'), but the index is decoupled ('a1'/'a2')
		const id = createShapeId('line-divergent')
		editor.createShapes([
			{
				id,
				type: 'line',
				x: 100,
				y: 100,
				props: {
					points: {
						a: { id: 'a', index: 'a1' as IndexKey, x: 0, y: 0 },
						b: { id: 'b', index: 'a2' as IndexKey, x: 100, y: 0 },
					},
				},
			},
		])
		editor.select(id)

		// the endpoint handle's id is the point's id ('b'), not its index ('a2')
		const endHandle = getHandlesFor(id).find((h) => h.id === 'b')!
		const inParent = editor.getShapePageTransform(id)!.applyToPoint(endHandle)

		editor
			.pointerMove(inParent.x, inParent.y)
			.pointerDown(inParent.x, inParent.y, {
				target: 'handle',
				shape: editor.getShape(id),
				handle: endHandle,
			})
			.pointerMove(inParent.x + 100, inParent.y)
			.pointerUp()

		// the dragged point updated in place — still two points, keyed as before
		expect(editor.getShape<TLLineShape>(id)!.props.points).toStrictEqual({
			a: { id: 'a', index: 'a1', x: 0, y: 0 },
			b: { id: 'b', index: 'a2', x: 200, y: 0 },
		})
		expect(() => editor.getShapeHandles(id)).not.toThrow()
	})

	it('tolerates a line with duplicate indices on read without crashing', () => {
		// malformed: points 'b' and 'a2' share index 'a2'. The store keeps it as-is;
		// linePointsToArray dedupes on read so getHandles never throws "a2 >= a2".
		const id = createShapeId('line-dup-index')
		editor.createShapes([
			{
				id,
				type: 'line',
				x: 100,
				y: 100,
				props: {
					points: {
						a: { id: 'a', index: 'a1' as IndexKey, x: 0, y: 0 },
						b: { id: 'b', index: 'a2' as IndexKey, x: 100, y: 0 },
						a2: { id: 'a2', index: 'a2' as IndexKey, x: 200, y: 0 },
					},
				},
			},
		])

		// stored as-is (no repair) — all three points are still there
		expect(Object.keys(editor.getShape<TLLineShape>(id)!.props.points)).toHaveLength(3)
		// but reading handles does not throw; the duplicate index is collapsed on read
		expect(() => editor.getShapeHandles(id)).not.toThrow()
		const vertexHandles = getHandlesFor(id).filter((h) => h.type === 'vertex')
		expect(vertexHandles).toHaveLength(2)
	})

	it('keeps every point while animating to a line with more points (#9397)', () => {
		// getInterpolatedProps used to clone extra start points with duplicate indices, which
		// linePointsToArray collapsed, so the line lost points until the animation ended.
		const id = createShapeId('line-animate')
		editor.createShapes([
			{
				id,
				type: 'line',
				x: 0,
				y: 0,
				props: {
					points: {
						a1: { id: 'a1', index: 'a1' as IndexKey, x: 0, y: 0 },
						a2: { id: 'a2', index: 'a2' as IndexKey, x: 100, y: 0 },
					},
				},
			},
		])

		editor.animateShape(
			{
				id,
				type: 'line',
				props: {
					points: {
						a1: { id: 'a1', index: 'a1' as IndexKey, x: 0, y: 0 },
						a2: { id: 'a2', index: 'a2' as IndexKey, x: 50, y: 0 },
						a3: { id: 'a3', index: 'a3' as IndexKey, x: 100, y: 0 },
					},
				},
			},
			{ animation: { duration: 200 } }
		)

		for (let i = 0; i < 12; i++) {
			editor.emit('tick', 16)
			expect(getHandlesFor(id).filter((h) => h.type === 'vertex')).toHaveLength(3)
		}
	})
})

function getHandlesFor(shapeId: TLLineShape['id']) {
	return editor.getShapeHandles<TLLineShape>(shapeId)!
}
