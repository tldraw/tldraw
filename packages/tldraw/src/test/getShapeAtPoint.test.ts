import {
	BaseFrameLikeShapeUtil,
	RecordProps,
	T,
	TLBaseShape,
	TLShape,
	atom,
	computed,
	createShapeId,
	toRichText,
} from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from './TestEditor'

let editor: TestEditor

const ids = {
	box1: createShapeId('box1'),
	box2: createShapeId('box2'),
	box3: createShapeId('box3'),
	box4: createShapeId('box4'),
	frame1: createShapeId('frame1'),
}

let opts = {} as {
	hitInside?: boolean | undefined
	margin?: number | undefined
	hitLabels?: boolean | undefined
	hitFrameInside?: boolean | undefined
	filter?: ((shape: TLShape) => boolean) | undefined
}

beforeEach(() => {
	editor = new TestEditor()
	editor.createShapes([
		{ id: ids.box4, type: 'geo', x: 75, y: -50, props: { w: 50, h: 100, fill: 'solid' } }, // overlapping box2
		{ id: ids.box1, type: 'geo', x: 100, y: 100, props: { w: 100, h: 100 } },
		{ id: ids.box2, type: 'geo', x: 300, y: 300, props: { w: 100, h: 100 } },
		{ id: ids.box3, type: 'geo', x: 350, y: 350, props: { w: 90, h: 90 } }, // overlapping box2
		{ id: ids.frame1, type: 'frame', x: 0, y: 500, props: { w: 500, h: 500 } }, // frame
	])
})

afterEach(() => {
	vi.restoreAllMocks()
	editor.dispose()
})

it('hits a selected curved arrow within the margin of its apex', () => {
	const id = createShapeId('arc')
	editor.createShape({
		id,
		type: 'arrow',
		x: 0,
		y: 0,
		props: { kind: 'arc', start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, bend: 60 },
	})
	editor.select(id)

	// The arc reaches y=60 between sampled vertices. Its indexed bounds stop near y=59.
	const point = { x: 50, y: 60 + editor.getHitTestMargin() - 0.5 }
	expect(editor.isPointInShape(id, point, { margin: editor.getHitTestMargin() })).toBe(true)
	expect(editor.getSelectedShapeAtPoint(point)?.id).toBe(id)
})

describe('with default options', () => {
	beforeEach(() => {
		opts = {}
	})

	it('misses shape', () => {
		expect(editor.getShapeAtPoint({ x: 0, y: 0 }, opts)?.id).toBe(undefined)
	})

	it('gets shape on edge', () => {
		expect(editor.getShapeAtPoint({ x: 100, y: 100 }, opts)?.id).toBe(ids.box1)
	})

	it('misses shape in empty space', () => {
		expect(editor.getShapeAtPoint({ x: 125, y: 125 }, opts)?.id).toBe(undefined)
	})

	it('misses shape in geo shape label', () => {
		expect(editor.getShapeAtPoint({ x: 150, y: 150 }, opts)?.id).toBe(undefined)
	})

	it('misses geo shape label behind overlapping hollow shape', () => {
		expect(editor.getShapeAtPoint({ x: 350, y: 350 }, opts)?.id).toBe(ids.box3)
	})

	it('hits solid shape behind overlapping hollow shape', () => {
		editor.updateShape({ id: ids.box2, type: 'geo', x: 80, y: -30, props: { w: 40, h: 80 } })
		expect(editor.getShapeAtPoint({ x: 90, y: 10 }, opts)?.id).toBe(ids.box4)
		expect(editor.getShapeAtPoint({ x: 80, y: 10 }, { ...opts, margin: 1 })?.id).toBe(ids.box2)
	})

	it('missed overlapping shapes', () => {
		expect(editor.getShapeAtPoint({ x: 375, y: 375 }, opts)?.id).toBe(undefined)
	})

	it('does not hit frame inside', () => {
		expect(editor.getShapeAtPoint({ x: 50, y: 550 }, opts)?.id).toBe(undefined)
	})
})

describe('with hitInside=true', () => {
	beforeEach(() => {
		opts = {
			hitInside: true,
		}
	})

	it('misses shape', () => {
		expect(editor.getShapeAtPoint({ x: 0, y: 0 }, opts)?.id).toBe(undefined)
	})

	it('gets shape on edge', () => {
		expect(editor.getShapeAtPoint({ x: 100, y: 100 }, opts)?.id).toBe(ids.box1)
	})

	it('hits shape in empty space', () => {
		expect(editor.getShapeAtPoint({ x: 125, y: 125 }, opts)?.id).toBe(ids.box1)
	})

	it('gets shape in geo shape label', () => {
		expect(editor.getShapeAtPoint({ x: 150, y: 150 }, opts)?.id).toBe(ids.box1)
	})

	it('misses geo shape label behind overlapping hollow shape', () => {
		expect(editor.getShapeAtPoint({ x: 350, y: 350 }, opts)?.id).toBe(ids.box3)
	})

	it('hits solid shape behind overlapping hollow shape', () => {
		editor.updateShape({ id: ids.box2, type: 'geo', x: 80, y: -30, props: { w: 40, h: 80 } })
		expect(editor.getShapeAtPoint({ x: 90, y: 10 }, opts)?.id).toBe(ids.box4)
		expect(editor.getShapeAtPoint({ x: 80, y: 10 }, { ...opts, margin: 1 })?.id).toBe(ids.box2)
	})

	it('hits overlapping shape', () => {
		expect(editor.getShapeAtPoint({ x: 375, y: 375 }, opts)?.id).toBe(ids.box3)
	})

	it('does not hit frame inside', () => {
		expect(editor.getShapeAtPoint({ x: 50, y: 550 }, opts)?.id).toBe(undefined)
	})
})

describe('with hitFrameInside=true', () => {
	beforeEach(() => {
		opts = {
			hitFrameInside: true,
		}
	})

	it('misses shape', () => {
		expect(editor.getShapeAtPoint({ x: 0, y: 0 }, opts)?.id).toBe(undefined)
	})

	it('gets shape on edge', () => {
		expect(editor.getShapeAtPoint({ x: 100, y: 100 }, opts)?.id).toBe(ids.box1)
	})

	it('misses shape in empty space', () => {
		expect(editor.getShapeAtPoint({ x: 125, y: 125 }, opts)?.id).toBe(undefined)
	})

	it('hits the frame interior with hitFrameInside enabled', () => {
		expect(editor.getShapeAtPoint({ x: 50, y: 550 }, opts)?.id).toBe(ids.frame1)
	})
})

describe('with hitLabels=true', () => {
	beforeEach(() => {
		opts = {
			hitLabels: true,
		}
	})

	it('gets shape in geo shape label', () => {
		expect(editor.getShapeAtPoint({ x: 150, y: 150 }, opts)?.id).toBe(ids.box1)
	})

	it('hits geo shape label behind overlapping hollow shape', () => {
		// label is empty
		expect(editor.getShapeAtPoint({ x: 350, y: 350 }, opts)?.id).toBe(ids.box3)
		editor.updateShape({
			id: ids.box2,
			type: 'geo',
			props: { richText: toRichText('hello') },
		})
		expect(editor.getShapeAtPoint({ x: 350, y: 350 }, opts)?.id).toBe(ids.box2)
	})
})

describe('with filter', () => {
	beforeEach(() => {
		opts = {
			filter: (shape) => shape.id !== ids.box2,
		}
	})

	it('hits filtered in', () => {
		expect(editor.getShapeAtPoint({ x: 100, y: 100 }, opts)?.id).toBe(ids.box1)
	})

	it('misses filtered out', () => {
		expect(editor.getShapeAtPoint({ x: 310, y: 310 }, opts)?.id).toBe(undefined)
	})
})

describe('spatial candidates', () => {
	beforeEach(() => {
		// Keep the hits sparse enough to exercise sorting just the candidates.
		editor.createShapes(
			Array.from({ length: 20 }, (_, i) => ({
				type: 'geo',
				x: 2000 + i * 150,
				y: 0,
			}))
		)
	})

	it('checks selected shapes in stacking order as they move and reorder', () => {
		const point = { x: 375, y: 375 }
		editor.select(ids.box3, ids.box2)
		expect(editor.getSelectedShapeAtPoint(point)?.id).toBe(ids.box3)
		editor.bringToFront([ids.box2])
		expect(editor.getSelectedShapeAtPoint(point)?.id).toBe(ids.box2)
		editor.updateShape({ id: ids.box2, type: 'geo', x: 500 })
		expect(editor.getSelectedShapeAtPoint(point)?.id).toBe(ids.box3)
	})

	it('follows changes to ancestor stacking order even when no bounds move', () => {
		const child = createShapeId('child')
		const sibling = createShapeId('sibling')
		editor.createShapes([
			{ id: child, type: 'geo', parentId: ids.frame1, x: 100, y: 100, props: { fill: 'solid' } },
			{
				id: sibling,
				type: 'geo',
				parentId: editor.getCurrentPageId(),
				x: 100,
				y: 600,
				props: { fill: 'solid' },
			},
		])
		const point = { x: 120, y: 620 }
		const hits = () =>
			editor
				.getShapesAtPoint(point)
				.filter((s) => s.type === 'geo')
				.map((s) => s.id)
		expect(hits()).toEqual([sibling, child])
		expect(editor.getShapeAtPoint(point)?.id).toBe(sibling)

		editor.bringToFront([ids.frame1])
		expect(hits()).toEqual([child, sibling])
		expect(editor.getShapeAtPoint(point)?.id).toBe(child)
	})

	it('tracks a reactive frame-like override for labels outside the indexed bounds', () => {
		const enabled = atom('frame-like', false)
		vi.spyOn(editor.getShapeUtil('frame'), 'isFrameLike').mockImplementation(() => enabled.get())
		const hit = computed('label hit', () => editor.getShapeAtPoint({ x: 1, y: 490 })?.id)
		expect(hit.get()).toBeUndefined()
		enabled.set(true)
		expect(hit.get()).toBe(ids.frame1)
	})

	it('skips culled frame labels until the frame becomes renderable', () => {
		editor.updateShape({ id: ids.frame1, type: 'frame', x: 6000 })
		const point = { x: 6001, y: 490 }
		expect(editor.getCulledShapes().has(ids.frame1)).toBe(true)
		const spy = vi.spyOn(editor.getShapeUtil('frame'), 'isFrameLike')
		const hit = computed(
			'rendered label',
			() => editor.getShapeAtPoint(point, { renderingOnly: true })?.id
		)
		expect(hit.get()).toBeUndefined()
		expect(spy).not.toHaveBeenCalled()
		expect(editor.getShapeAtPoint(point)?.id).toBe(ids.frame1)

		editor.select(ids.frame1)
		expect(hit.get()).toBe(ids.frame1)
		editor.selectNone()
		expect(hit.get()).toBeUndefined()
		editor.centerOnPoint(point)
		expect(hit.get()).toBe(ids.frame1)
	})

	it('stops at a dense top hit before checking frame labels behind it', () => {
		editor.createShapes(
			Array.from({ length: 20 }, () => ({
				type: 'geo',
				x: 0,
				y: 480,
				parentId: editor.getCurrentPageId(),
				props: { fill: 'solid' as const },
			}))
		)
		const point = { x: 10, y: 490 }
		const top = editor.getLastCreatedShape()
		const spy = vi.spyOn(editor.getShapeUtil('frame'), 'isFrameLike')
		expect(editor.getShapeAtPoint(point)?.id).toBe(top.id)
		expect(spy).not.toHaveBeenCalled()
		editor.bringToFront([ids.frame1])
		expect(editor.getShapeAtPoint(point)?.id).toBe(ids.frame1)
	})

	it('includes an indexed frame only once in the ordered hits', () => {
		expect(editor.getShapesAtPoint({ x: 50, y: 550 }, { hitInside: true })).toEqual([
			editor.getShape(ids.frame1),
		])
	})

	it('does not subscribe a point query to unrelated shape props', () => {
		const query = vi.fn(() => editor.getShapeAtPoint({ x: 90, y: 10 })?.id)
		const hit = computed('point hit', query)
		expect(hit.get()).toBe(ids.box4)
		editor.updateShape({ id: ids.box2, type: 'geo', props: { color: 'red' } })
		expect(hit.get()).toBe(ids.box4)
		expect(query).toHaveBeenCalledTimes(1)
	})

	it('respects culling and selection for rendering-only hits', () => {
		const point = { x: 2050, y: 50 }
		const shape = editor.getShapeAtPoint(point, { hitInside: true })!
		const options = { hitInside: true, renderingOnly: true }
		expect(editor.getShapeAtPoint(point, options)).toBeUndefined()
		editor.select(shape.id)
		expect(editor.getShapeAtPoint(point, options)?.id).toBe(shape.id)
	})
})

describe('frames', () => {
	it('hits frame label', () => {
		editor
			.selectAll()
			.deleteShapes(editor.getSelectedShapes())
			.createShape({
				type: 'frame',
				x: 100,
				y: 100,
			})
			.pointerMove(-100, -100)

		const frame = editor.getLastCreatedShape()

		expect(editor.getHoveredShapeId()).toBe(null)

		editor.pointerMove(100, 90)

		expect(editor.getHoveredShapeId()).toBe(frame.id)

		editor.pointerDown().pointerUp()

		expect(editor.getOnlySelectedShape()).toBe(frame)
		expect(editor.getEditingShape()).toBe(undefined)
	})

	it('edits frame label', () => {
		editor.selectAll().deleteShapes(editor.getSelectedShapes()).createShape({
			type: 'frame',
			x: 100,
			y: 100,
		})

		const frame = editor.getLastCreatedShape()

		editor.pointerMove(100, 90).doubleClick()

		expect(editor.getOnlySelectedShape()).toBe(frame)
		expect(editor.getEditingShape()).toBe(frame)
	})
})

// Not registered in TLGlobalShapePropsMap; see getSvgString.test.ts.
const PLAIN_FRAME_TYPE = 'plain-frame'
type PlainFrameShape = TLBaseShape<typeof PLAIN_FRAME_TYPE, { w: number; h: number }>

describe('frame-like shapes with a plain geometry', () => {
	// inherits BaseBoxShapeUtil's Rectangle2d geometry, which has no label children
	class PlainFrameUtil extends BaseFrameLikeShapeUtil<any> {
		static override type = PLAIN_FRAME_TYPE
		static override props: RecordProps<PlainFrameShape> = { w: T.number, h: T.number }
		getDefaultProps() {
			return { w: 200, h: 200 }
		}
		component() {
			return null
		}
		getIndicatorPath(): undefined {
			return undefined
		}
	}

	it('can be hit tested', () => {
		editor.dispose()
		editor = new TestEditor({ shapeUtils: [PlainFrameUtil] })
		editor.createShape({
			id: ids.frame1,
			type: PLAIN_FRAME_TYPE,
			x: 100,
			y: 100,
			props: { w: 200, h: 200 },
		} as any)
		expect(() => editor.getShapeAtPoint({ x: 150, y: 150 })).not.toThrow()
		// just outside the edge, within the margin
		expect(editor.getShapeAtPoint({ x: 98, y: 150 }, { margin: 4 })?.id).toBe(ids.frame1)
	})
})

describe('shapes bigger than the viewport', () => {
	beforeEach(() => {
		editor.selectAll().deleteShapes(editor.getSelectedShapes())
	})

	it('hits the edge of a hollow shape whose bounds contain the viewport', () => {
		editor.createShape({
			id: ids.box1,
			type: 'geo',
			x: -1000,
			y: -1000,
			props: { w: 5000, h: 5000 },
		})
		// on the left edge
		expect(editor.getShapeAtPoint({ x: -1000, y: 500 })?.id).toBe(ids.box1)
		// but its empty interior must still miss, since the pointer is "inside" it everywhere
		expect(editor.getShapeAtPoint({ x: 500, y: 500 })?.id).toBe(undefined)
	})

	it('hits the body of an arrow whose bounds contain the viewport', () => {
		editor.createShape({
			id: ids.box1,
			type: 'arrow',
			x: -1000,
			y: -1000,
			props: { start: { x: 0, y: 0 }, end: { x: 5000, y: 5000 } },
		})
		expect(editor.getShapeAtPoint({ x: 0, y: 0 }, { margin: 4 })?.id).toBe(ids.box1)
	})
})
