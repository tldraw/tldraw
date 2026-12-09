import {
	DefaultFillStyle,
	GeoShapeGeoStyle,
	Group2d,
	TLArrowShape,
	TLFrameShape,
	TLGeoShape,
	TLShape,
	TLShapeId,
	createShapeId,
	toRichText,
} from '@tldraw/editor'
import { vi } from 'vitest'
import { getArrowBindings } from '../lib/shapes/arrow/shared'
import { FRAME_HEADING_MAX_SCALE } from '../lib/shapes/frame/frameHelpers'
import { FrameShapeUtil } from '../lib/shapes/frame/FrameShapeUtil'
import { DEFAULT_FRAME_PADDING, fitFrameToContent, removeFrame } from '../lib/utils/frames/frames'
import { TestEditor } from './TestEditor'

let editor: TestEditor

vi.useFakeTimers()

beforeEach(() => {
	editor = new TestEditor()
})
afterEach(() => {
	editor?.dispose()
})

const ids = {
	boxA: createShapeId('boxA'),
}

class GeoRejectingFrameShapeUtil extends FrameShapeUtil {
	static override type = 'frame' as const

	override canReceiveNewChildrenOfType(_shape: TLFrameShape, type: TLShape['type']) {
		return type !== 'geo'
	}
}

class GeoPinningFrameShapeUtil extends FrameShapeUtil {
	static override type = 'frame' as const

	override canRemoveChildrenOfType(_shape: TLFrameShape, type: TLShape['type']) {
		return type !== 'geo'
	}
}

describe('editing frame names', () => {
	it.each([
		['  Project  overview  ', 'Project  overview'],
		['  \t ', ''],
	])('trims %j only when editing ends', (name, expected) => {
		const id = createShapeId()
		editor.createShape({ id, type: 'frame' })
		editor.setEditingShape(id)
		editor.updateShape({ id, type: 'frame', props: { name } })
		expect(editor.getShape<TLFrameShape>(id)!.props.name).toBe(name)

		editor.setEditingShape(null)
		expect(editor.getShape<TLFrameShape>(id)!.props.name).toBe(expected)
	})

	it('keeps the frame name trimmed when undoing an edit to the next label', () => {
		const frame = createShapeId()
		const box = createShapeId()
		editor.createShapes([
			{ id: frame, type: 'frame', x: 200, y: 200 },
			{ id: box, type: 'geo', props: { richText: toRichText('Box') } },
		])
		editor.setEditingShape(frame)
		editor.updateShape({ id: frame, type: 'frame', props: { name: '  Overview  ' } })
		editor.click(50, 50)
		expect(editor.getEditingShapeId()).toBe(box)
		editor.updateShape({ id: box, type: 'geo', props: { richText: toRichText('Edited') } })
		editor.complete().undo()

		editor.expectShapeToMatch({ id: box, props: { richText: toRichText('Box') } })
		editor.expectShapeToMatch({ id: frame, props: { name: 'Overview' } })
	})
})

describe('creating frames', () => {
	it('creates a selected frame at the drag bounds', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
		expect(editor.getOnlySelectedShape()?.type).toBe('frame')
		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 100,
			y: 100,
			w: 100,
			h: 100,
		})
	})
	it('will create with a default size if no dragging happens', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerUp(100, 100)
		expect(editor.getOnlySelectedShape()?.type).toBe('frame')
		const { w, h } = editor.getShapeUtil<TLFrameShape>('frame').getDefaultProps()
		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 100 - w / 2,
			y: 100 - h / 2,
			w,
			h,
		})
	})
	it('can be canceled while pointing', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).cancel().pointerUp(100, 100)
		expect(editor.getOnlySelectedShape()?.type).toBe(undefined)
		expect(editor.getCurrentPageShapes()).toHaveLength(0)
	})
	it('can be canceled while dragging', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200)
		editor.expectToBeIn('select.resizing')
		editor.cancel()
		editor.pointerUp()
		expect(editor.getOnlySelectedShape()?.type).toBe(undefined)
		expect(editor.getCurrentPageShapes()).toHaveLength(0)
	})
	it('can be undone', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		expect(editor.getOnlySelectedShape()?.type).toBe('frame')
		expect(editor.getCurrentPageShapes()).toHaveLength(1)

		editor.undo()

		expect(editor.getOnlySelectedShape()?.type).toBe(undefined)
		expect(editor.getCurrentPageShapes()).toHaveLength(0)
	})
	it('can be done inside other frames', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		const frameAId = editor.getOnlySelectedShape()!.id

		editor.setCurrentTool('frame')
		editor.pointerDown(125, 125).pointerMove(175, 175).pointerUp(175, 175)

		expect(editor.getCurrentPageShapes()).toHaveLength(2)

		expect(editor.getOnlySelectedShape()?.parentId).toEqual(frameAId)

		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 125,
			y: 125,
			w: 50,
			h: 50,
		})
	})
	it('can be done inside other rotated frames', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		const frameAId = editor.getOnlySelectedShape()!.id

		editor.rotateSelection(Math.PI / 2)

		editor.setCurrentTool('frame')
		editor.pointerDown(125, 125).pointerMove(175, 175).pointerUp(175, 175)

		expect(editor.getCurrentPageShapes()).toHaveLength(2)

		expect(editor.getOnlySelectedShape()?.parentId).toEqual(frameAId)

		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toCloselyMatchObject({
			x: 125,
			y: 125,
			w: 50,
			h: 50,
		})
	})

	it('parents a shape when drag-creating a frame over it', () => {
		const rectId: TLShapeId = createRect({ pos: [10, 10], size: [20, 20] })
		const frameId = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		const parent = editor.getShape(rectId)?.parentId
		expect(parent).toBe(frameId)
	})

	it('does not parent a shape when click-creating a frame over it', () => {
		const rectId: TLShapeId = createRect({ pos: [10, 10], size: [20, 20] })
		editor.setCurrentTool('frame')
		editor.pointerDown(0, 0)
		editor.pointerUp(0, 0)
		const parent = editor.getShape(rectId)?.parentId
		expect(parent).toBe('page:page')
	})

	it('hints the shapes that would be enclosed while drag-creating a frame', () => {
		const boxA = createRect({ pos: [10, 10], size: [20, 20] })
		const boxB = createRect({ pos: [60, 60], size: [20, 20] })

		editor.setCurrentTool('frame')
		editor.pointerDown(0, 0)

		// The drag rectangle encloses box A only
		editor.pointerMove(40, 40)
		expect(editor.getHintingShapeIds()).toEqual([boxA])

		// Grown to enclose both boxes
		editor.pointerMove(100, 100)
		expect(editor.getHintingShapeIds()).toEqual([boxA, boxB])

		// Shrunk back to enclose box A only
		editor.pointerMove(40, 40)
		expect(editor.getHintingShapeIds()).toEqual([boxA])

		// On pointer up, the hints clear and the hinted shape becomes a child of the frame
		editor.pointerUp(40, 40)
		expect(editor.getHintingShapeIds()).toHaveLength(0)
		const frameId = editor.getOnlySelectedShape()!.id
		expect(editor.getShape(boxA)?.parentId).toBe(frameId)
		expect(editor.getShape(boxB)?.parentId).toBe(editor.getCurrentPageId())
	})

	it('does not hint shapes that are only partially enclosed', () => {
		createRect({ pos: [10, 10], size: [20, 20] })

		editor.setCurrentTool('frame')
		editor.pointerDown(0, 0)
		editor.pointerMove(20, 20)
		expect(editor.getHintingShapeIds()).toHaveLength(0)
	})

	it('does not hint locked shapes', () => {
		const rectId = createRect({ pos: [10, 10], size: [20, 20] })
		editor.updateShape({ id: rectId, type: 'geo', isLocked: true })

		editor.setCurrentTool('frame')
		editor.pointerDown(0, 0)
		editor.pointerMove(100, 100)
		expect(editor.getHintingShapeIds()).toHaveLength(0)
	})

	it('clears the hints when the drag is cancelled', () => {
		createRect({ pos: [10, 10], size: [20, 20] })

		editor.setCurrentTool('frame')
		editor.pointerDown(0, 0)
		editor.pointerMove(100, 100)
		expect(editor.getHintingShapeIds()).toHaveLength(1)

		editor.cancel()
		expect(editor.getHintingShapeIds()).toHaveLength(0)
	})

	it('clears the hints between successive frame creations when tool locked', () => {
		editor.updateInstanceState({ isToolLocked: true })
		createRect({ pos: [10, 10], size: [20, 20] })

		editor.setCurrentTool('frame')
		editor.pointerDown(0, 0)
		editor.pointerMove(100, 100)
		expect(editor.getHintingShapeIds()).toHaveLength(1)
		editor.pointerUp(100, 100)

		expect(editor.getCurrentToolId()).toBe('frame')
		expect(editor.getHintingShapeIds()).toHaveLength(0)
	})

	it('can snap', () => {
		editor.createShapes([
			{ type: 'geo', id: ids.boxA, x: 0, y: 0, props: { w: 50, h: 50, fill: 'solid' } },
		])

		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(49, 149)

		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 49,
			y: 100,
			w: 51,
			h: 49,
		})

		// x should snap
		editor.keyDown('Control')
		expect(editor.snaps.getIndicators()).toHaveLength(1)
		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 50,
			y: 100,
			w: 50,
			h: 49,
		})
	})

	it('switches back to the select tool after creating', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(49, 149).pointerUp()
		editor.expectToBeIn('select.idle')
	})
})

describe('frame shapes', () => {
	it('can receive new children when shapes are drawn on top and the frame is rotated', () => {
		// We should be starting from an empty canvas
		expect(editor.getCurrentPageShapes()).toHaveLength(0)

		const frameId = createShapeId('frame')

		editor
			// Create a frame
			.createShapes([{ id: frameId, type: 'frame', x: 100, y: 100, props: { w: 100, h: 100 } }])
			.select(frameId)
			// Rotate it by PI/2
			.rotateSelection(Math.PI / 2)
			// Draw a shape into the frame
			.setCurrentTool('draw')
			.pointerDown(125, 125)
			.pointerMove(175, 175)
			.pointerUp()
			// Draw another shape
			.pointerDown(150, 150)
			.pointerMove(200, 200)
			.pointerUp()

		// The two shapes should have been created
		expect(editor.getCurrentPageShapes()).toHaveLength(3)

		// The shapes should be the child of the frame
		const childIds = editor.getSortedChildIdsForParent(frameId)
		expect(childIds.length).toBe(2)

		// The absolute rotation should be zero
		childIds.forEach((id) => expect(editor.getPageRotationById(id)).toBe(0))
		// Which means the local rotation should be -PI/2
		childIds.forEach((id) => expect(editor.getShape(id)!.rotation).toBe(-Math.PI / 2))
	})

	it('can be resized', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		editor.resizeSelection({ scaleX: 0.5, scaleY: 0.5 }, 'bottom_right')
		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toCloselyMatchObject({
			x: 100,
			y: 100,
			w: 50,
			h: 50,
		})

		editor.undo()
	})

	it('resizes from the center to a 50 by 50 frame at (125, 125)', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
		editor.resizeSelection({ scaleX: 0.5, scaleY: 0.5 }, 'bottom_right', { altKey: true })
		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toCloselyMatchObject({
			x: 125,
			y: 125,
			w: 50,
			h: 50,
		})
	})

	it('does not resize the children', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		const frameId = editor.getOnlySelectedShape()!.id

		editor.setCurrentTool('geo')
		editor.pointerDown(125, 125).pointerMove(175, 175).pointerUp(175, 175)

		const boxId = editor.getOnlySelectedShape()!.id

		editor.select(frameId)

		editor.resizeSelection({ scaleX: 0.5, scaleY: 0.5 }, 'bottom_right')

		expect(editor.getShapePageBounds(frameId)).toCloselyMatchObject({
			x: 100,
			y: 100,
			w: 50,
			h: 50,
		})
		expect(editor.getShapePageBounds(boxId)).toCloselyMatchObject({
			x: 125,
			y: 125,
			w: 50,
			h: 50,
		})
	})
	it('unparents a shape when resize causes it to be out of bounds', () => {
		const rectId: TLShapeId = createRect({ pos: [70, 10], size: [20, 20] })
		dragCreateFrame({ down: [10, 10], move: [100, 100], up: [100, 100] })
		// resize the frame so the shape is out of bounds
		editor.pointerDown(100, 50, { target: 'selection', handle: 'right' })
		editor.pointerMove(50, 50)
		editor.pointerUp(50, 50)
		const parent = editor.getShape(rectId)?.parentId
		expect(parent).toBe('page:page')
	})

	it('doesnt unparent a shape that is only partially out of bounds', () => {
		const rectId: TLShapeId = createRect({ pos: [70, 10], size: [20, 20] })
		const frameId = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		const parentBefore = editor.getShape(rectId)?.parentId
		expect(parentBefore).toBe(frameId)
		// resize the frame so the shape is partially out of bounds
		editor.pointerDown(100, 50, { target: 'selection', handle: 'right' })
		editor.pointerMove(80, 50)
		editor.pointerUp(80, 50)
		const parentAfter = editor.getShape(rectId)?.parentId
		expect(parentAfter).toBe(frameId)
	})

	it('does not parent a shape when resizing over it', () => {
		const rectId = createRect({ pos: [70, 10], size: [20, 20] })
		// create frame next to shape
		dragCreateFrame({ down: [10, 10], move: [60, 100], up: [60, 100] })
		// resize the frame so the shape is totally covered
		editor.pointerDown(60, 50, { target: 'selection', handle: 'right' })
		editor.pointerMove(100, 50)
		editor.pointerUp(100, 50)
		const parent = editor.getShape(rectId)?.parentId
		expect(parent).toBe('page:page')
	})

	it('moves children when resizing a parent frame', () => {
		const rectId: TLShapeId = createRect({ size: [20, 20], pos: [10, 10] })
		const frameId = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		expect(editor.getShape(rectId)?.parentId).toBe(frameId)
		expect(editor.getShapePageBounds(rectId)).toMatchObject({ x: 10, y: 10 })
		editor.pointerDown(0, 0, { target: 'selection', handle: 'top_left' })

		editor.pointerMoveBy(-50, -50).pointerUp()
		expect(editor.getShapePageBounds(frameId)).toMatchObject({ x: -50, y: -50 })
		expect(editor.getShapePageBounds(rectId)).toMatchObject({ x: -40, y: -40 })
	})

	it('does not move children when resizing with cmd key held down', () => {
		const rectId: TLShapeId = createRect({ size: [20, 20], pos: [10, 10] })
		const frameId = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		expect(editor.getShape(rectId)?.parentId).toBe(frameId)
		expect(editor.getShapePageBounds(rectId)).toMatchObject({ x: 10, y: 10 })
		editor.pointerDown(0, 0, { target: 'selection', handle: 'top_left' })
		editor.keyDown('Control')
		editor.pointerMoveBy(-50, -50).pointerUp()
		expect(editor.getShapePageBounds(frameId)).toMatchObject({ x: -50, y: -50 })
		expect(editor.getShapePageBounds(rectId)).toMatchObject({ x: 10, y: 10 })
	})

	it('can have shapes dragged on top and back out', () => {
		dragCreateFrame({ down: [0, 0], move: [200, 200], up: [200, 200] })

		const frameId = editor.getOnlySelectedShape()!.id

		editor.createShapes([
			{ type: 'geo', id: ids.boxA, x: 250, y: 250, props: { w: 50, h: 50, fill: 'solid' } },
		])

		expect(editor.getOnlySelectedShape()!.parentId).toBe(editor.getCurrentPageId())

		editor.setCurrentTool('select')

		// start dragging from the center of the shape
		editor.pointerDown(275, 275)
		// move to the center of the frame
		editor.pointerMove(100, 100)

		vi.advanceTimersByTime(300)

		// Expect the shape to be inside the frame
		expect(editor.getOnlySelectedShape()!.id).toBe(ids.boxA)
		expect(editor.getOnlySelectedShape()!.parentId).toBe(frameId)

		// Move out of the frame
		editor.pointerMove(275, 275)
		vi.advanceTimersByTime(250)

		expect(editor.getOnlySelectedShape()!.parentId).toBe(editor.getCurrentPageId())

		// Move back into the frame
		editor.pointerMove(150, 150)
		vi.advanceTimersByTime(250)

		// Expect the shape to be inside the frame again
		expect(editor.getOnlySelectedShape()!.parentId).toBe(frameId)

		editor.pointerUp(150, 150)

		expect(editor.getOnlySelectedShape()!.parentId).toBe(frameId)
	})

	it('restores the original index of a child that is dragged out and back in', () => {
		const frameId = createShapeId('frame')
		const boxA = createShapeId('A')
		const boxB = createShapeId('B')
		const boxC = createShapeId('C')
		editor.createShapes([
			{ id: frameId, type: 'frame', x: 0, y: 0, props: { w: 200, h: 200 } },
			// A second page-level shape, so that dragging B out lands it at page index a3: the same
			// index as C inside the frame, which must not block restoring B to a2
			{ id: createShapeId('X'), type: 'geo', x: 400, y: 400, props: { w: 50, h: 50 } },
			{ id: boxA, type: 'geo', parentId: frameId, x: 10, y: 10, props: { w: 40, h: 40 } },
			{ id: boxB, type: 'geo', parentId: frameId, x: 75, y: 75, props: { w: 50, h: 50 } },
			{ id: boxC, type: 'geo', parentId: frameId, x: 150, y: 150, props: { w: 40, h: 40 } },
		])
		expect(editor.getSortedChildIdsForParent(frameId)).toEqual([boxA, boxB, boxC])
		expect(editor.getShape(boxB)!.index).toBe('a2')

		editor.setCurrentTool('select').select(boxB)
		editor.pointerDown(100, 100).pointerMove(300, 300)
		vi.advanceTimersByTime(300)
		expect(editor.getShape(boxB)!.parentId).toBe(editor.getCurrentPageId())
		expect(editor.getShape(boxB)!.index).toBe('a3')

		editor.pointerMove(100, 100)
		vi.advanceTimersByTime(300)
		editor.pointerUp(100, 100)
		expect(editor.getShape(boxB)!.parentId).toBe(frameId)
		expect(editor.getSortedChildIdsForParent(frameId)).toEqual([boxA, boxB, boxC])
	})

	it('does not reparent shapes that are being dragged from within the frame', () => {
		dragCreateFrame({ down: [0, 0], move: [200, 200], up: [200, 200] })
		const frame = editor.getLastCreatedShape()
		expect(editor.getShapeParent(frame)).toBe(undefined)

		// create a box within the frame
		editor.setCurrentTool('geo')
		editor.setStyleForNextShapes(GeoShapeGeoStyle, 'rectangle')
		editor.pointerDown(125, 125).pointerMove(175, 175).pointerUp(175, 175)
		editor.selectNone()
		const box1 = editor.getLastCreatedShape()
		expect(editor.getShapeParent(box1)).toBe(frame)

		// create another box within the frame
		editor.setCurrentTool('geo')
		editor.setStyleForNextShapes(GeoShapeGeoStyle, 'rectangle')
		editor.pointerDown(130, 130).pointerMove(180, 180).pointerUp(180, 180)
		editor.selectNone()
		const box2 = editor.getLastCreatedShape()
		expect(editor.getShapeParent(box2)).toBe(frame)

		// dragging box A around should not cause the index to change or the frame to be highlighted

		editor.setCurrentTool('select').select(box1.id).pointerDown(127, 127).pointerMove(132, 127)

		vi.advanceTimersByTime(250)

		expect(editor.getOnlySelectedShape()!.id).toBe(box1.id)
		if (editor.getShape(box1)?.parentId !== frame.id) {
			throw Error()
		}
		expect(editor.getShape(box1)?.parentId).toBe(frame.id)

		// box A should still be beneath box B
		expect(editor.getShape(box1)!.index.localeCompare(editor.getShape(box2)!.index)).toBe(-1)

		// The frame is highlighted as a drop target from the first update, even though the shape
		// started over it (it's still the shape's parent, so nothing is reparented)
		expect(editor.getHintingShapeIds()).toHaveLength(1)

		expect(editor.getOnlySelectedShape()!.parentId).toBe(frame.id)

		editor.pointerMove(175, 175)
		expect(editor.getOnlySelectedShape()!.parentId).toBe(frame.id)

		vi.advanceTimersByTime(250)
		expect(editor.getOnlySelectedShape()!.parentId).toBe(frame.id)

		// Let's try that
		editor.pointerMove(1750, 1750)
		vi.advanceTimersByTime(200)
		editor.pointerMove(175, 175)
		vi.advanceTimersByTime(200)

		// yay
		expect(editor.getHintingShapeIds()).toHaveLength(1)
	})

	it('can have shapes dragged on top and dropped before the timeout fires', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		const frameId = editor.getOnlySelectedShape()!.id

		// Create a new shape off of the frame
		editor.createShapes([
			{ type: 'geo', id: ids.boxA, x: 250, y: 250, props: { w: 50, h: 50, fill: 'solid' } },
		])

		// It should be a child of the page
		expect(editor.getOnlySelectedShape()!.parentId).toBe(editor.getCurrentPageId())

		// Drag the shape on top of the frame
		editor.setCurrentTool('select')
		editor.pointerDown(275, 275, ids.boxA).pointerMove(150, 150)

		// The timeout has not fired yet, so the shape is still a child of the current page
		expect(editor.getOnlySelectedShape()!.parentId).toBe(editor.getCurrentPageId())

		// On pointer up, the shape should be dropped into the frame
		editor.pointerUp()
		expect(editor.getOnlySelectedShape()!.parentId).toBe(frameId)
	})

	it("doesn't drag shapes into a frame that rejects their type", () => {
		editor.dispose()
		editor = new TestEditor({ shapeUtils: [GeoRejectingFrameShapeUtil] })

		const frameId = dragCreateFrame({ down: [0, 0], move: [200, 200], up: [200, 200] })

		editor.createShapes([
			{ type: 'geo', id: ids.boxA, x: 250, y: 250, props: { w: 50, h: 50, fill: 'solid' } },
		])

		expect(editor.getShape(ids.boxA)!.parentId).toBe(editor.getCurrentPageId())

		editor.setCurrentTool('select')
		editor.pointerDown(275, 275, ids.boxA).pointerMove(100, 100)
		vi.advanceTimersByTime(300)

		expect(editor.getShape(ids.boxA)!.parentId).toBe(editor.getCurrentPageId())
		expect(editor.getHintingShapeIds()).toHaveLength(0)

		editor.pointerUp(100, 100)

		expect(editor.getShape(ids.boxA)!.parentId).toBe(editor.getCurrentPageId())
		expect(editor.getShape(frameId)!.parentId).toBe(editor.getCurrentPageId())
	})

	it("doesn't drag shapes out of a frame that pins their type", () => {
		editor.dispose()
		editor = new TestEditor({ shapeUtils: [GeoPinningFrameShapeUtil] })

		// Create a frame and a geo shape that extends partially outside the frame so we
		// can grab it by its outside portion (clicking inside the frame would select the frame).
		const frameId = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		const rectId = dragCreateRect({ down: [80, 50], move: [120, 60], up: [120, 60] })
		expect(editor.getShape(rectId)!.parentId).toBe(frameId)

		// Drag the rect entirely out of the frame by clicking on the part that's outside
		editor.pointerDown(110, 50)
		editor.pointerMove(140, 50)
		expect(editor.getShape(rectId)!.parentId).toBe(frameId)
		editor.pointerUp(140, 50)

		// The rect should still be parented to the frame because the frame pins geo shapes
		expect(editor.getShape(rectId)!.parentId).toBe(frameId)
	})

	it('can be snapped to when dragging other shapes', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		editor.createShapes([
			{ type: 'geo', id: ids.boxA, x: 250, y: 250, props: { w: 50, h: 50, fill: 'solid' } },
		])

		editor.setCurrentTool('select')
		editor.select(ids.boxA)
		editor.pointerDown(275, 275, ids.boxA).pointerMove(275, 74)
		expect(editor.getShapePageBounds(ids.boxA)).toMatchObject({ y: 49 })
		editor.keyDown('Control')
		expect(editor.getShapePageBounds(ids.boxA)).toMatchObject({ y: 50 })
		expect(editor.snaps.getIndicators()).toHaveLength(1)
	})

	it("does not allow outside shapes to snap to the frame's children", () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		editor.setCurrentTool('geo')
		editor.pointerDown(125, 125).pointerMove(175, 175).pointerUp(175, 175)
		const innerBoxId = editor.getOnlySelectedShape()!.id

		// make a shape outside the frame
		editor.setCurrentTool('geo')
		editor.pointerDown(275, 125).pointerMove(280, 130).pointerUp(280, 130)
		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 275,
			y: 125,
			w: 5,
			h: 5,
		})

		// drag it a pixel up, it should not snap even though it's at the same y as the box inside the frame
		editor.setCurrentTool('select')
		editor
			.pointerDown(277.5, 127.5, editor.getOnlySelectedShape()!.id)
			.pointerMove(287.5, 126.5)
			.pointerMove(277.5, 126.5)

		// now try to snap
		editor.keyDown('Control')
		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 275,
			y: 124,
			w: 5,
			h: 5,
		})
		expect(editor.snaps.getIndicators()).toHaveLength(0)
		// and if we unparent the box it should snap
		editor.reparentShapes([innerBoxId], editor.getCurrentPageId())

		editor.pointerMove(287.5, 126.5).pointerMove(277.5, 126.5)
		expect(editor.snaps.getIndicators()).toHaveLength(1)
		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 275,
			y: 125,
			w: 5,
			h: 5,
		})
	})

	it('allows snapping to siblings when the parent frame opts out of snapping', () => {
		const frameId = createShapeId()
		const childId = createShapeId()
		const siblingId = createShapeId()
		editor.createShapes([
			{ id: frameId, type: 'frame', props: { w: 400, h: 200 } },
			{ id: childId, type: 'geo', parentId: frameId, x: 20, y: 20 },
			{ id: siblingId, type: 'geo', parentId: frameId, x: 200, y: 20 },
		])
		const canSnap = vi.spyOn(editor.getShapeUtil('frame'), 'canSnap').mockReturnValue(false)
		try {
			editor.select(childId)
			expect(editor.snaps.getSnappableShapes()).toEqual(new Set([siblingId]))
		} finally {
			canSnap.mockRestore()
		}
	})

	it('children of a frame will not snap to shapes outside the frame', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
		const frameId = editor.getOnlySelectedShape()!.id

		// make a shape inside the frame
		editor.setCurrentTool('geo')
		editor.pointerDown(125, 125).pointerMove(175, 175).pointerUp(175, 175)
		const innerBoxId = editor.getOnlySelectedShape()!.id

		// make a shape outside the frame
		editor.setCurrentTool('geo')
		editor.pointerDown(275, 125).pointerMove(280, 130).pointerUp(280, 130)
		const outerBoxId = editor.getOnlySelectedShape()!.id

		editor.setCurrentTool('select')
		editor.pointerDown(150, 150, innerBoxId).pointerMove(150, 50).pointerMove(150, 148)
		editor.keyDown('Control')
		let shapes = editor.snaps.getSnappableShapes()
		// We can snap to the parent frame
		expect(shapes.size).toBe(1)
		expect(shapes).toContain(frameId)

		// move shape inside the frame to make sure it snaps in there
		editor.reparentShapes([outerBoxId], frameId).pointerMove(150, 149, { ctrlKey: true })

		shapes = editor.snaps.getSnappableShapes()
		expect(shapes.size).toBe(2)
		expect(shapes).toContain(frameId)
		expect(shapes).toContain(outerBoxId)
	})

	it('masks its children', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		editor.setCurrentTool('geo')
		editor.pointerDown(150, 150).pointerMove(250, 250).pointerUp(250, 250)

		expect(editor.getShapePageBounds(editor.getOnlySelectedShape()!)).toMatchObject({
			x: 150,
			y: 150,
			w: 100,
			h: 100,
		})

		// mask should be a 50px box around the top left corner
		expect(editor.getShapeClipPath(editor.getOnlySelectedShape()!.id)).toMatchInlineSnapshot(
			`"polygon(-50px -50px,50px -50px,50px 50px,-50px 50px)"`
		)

		editor.reparentShapes([editor.getOnlySelectedShape()!.id], editor.getCurrentPageId())

		expect(editor.getShapeClipPath(editor.getOnlySelectedShape()!.id)).toBeUndefined()
	})

	it('masks its nested children', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		editor.setCurrentTool('frame')
		editor.pointerDown(150, 150).pointerMove(250, 250).pointerUp(250, 250)

		const innerFrameId = editor.getOnlySelectedShape()!.id

		editor.setCurrentTool('geo')
		editor.pointerDown(100, 100).pointerMove(250, 250).pointerUp(250, 250)

		const boxId = editor.getOnlySelectedShape()!.id

		editor.reparentShapes([boxId], innerFrameId)

		// should be a 50px box starting in the middle of the outer frame
		expect(editor.getShapeClipPath(boxId)).toMatchInlineSnapshot(
			`"polygon(50px 50px,100px 50px,100px 100px,50px 100px)"`
		)
	})

	it('arrows started within the frame will bind to it and have the page as their parent', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
		const frameId = editor.getOnlySelectedShape()!.id

		editor.setCurrentTool('arrow')
		editor.pointerDown(150, 150).pointerMove(250, 250).pointerUp(250, 250)

		const arrow = editor.getOnlySelectedShape()! as TLArrowShape
		const bindings = getArrowBindings(editor, arrow)

		expect(bindings.start).toMatchObject({ toId: frameId })
		expect(bindings.end).toBeUndefined()

		expect(arrow.parentId).toBe(editor.getCurrentPageId())
	})

	it('arrows started within the frame can bind to a shape within the frame ', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
		const frameId = editor.getOnlySelectedShape()!.id

		editor.setCurrentTool('geo')
		editor
			.pointerDown(125, 125)
			.pointerMove(175, 175)
			.pointerUp(175, 175)
			.setStyleForSelectedShapes(DefaultFillStyle, 'solid')
			.setStyleForNextShapes(DefaultFillStyle, 'solid')
		const boxId = editor.getOnlySelectedShape()!.id

		editor.setCurrentTool('arrow')
		editor.pointerDown(150, 150).pointerMove(190, 190).pointerUp(190, 190)

		const arrow = editor.getOnlySelectedShape()! as TLArrowShape
		const bindings = getArrowBindings(editor, arrow)

		expect(bindings.start).toMatchObject({ toId: boxId })
		expect(bindings.end).toMatchObject({ toId: frameId })

		expect(arrow.parentId).toBe(frameId)
	})

	it('can be edited', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

		const frameId = editor.getOnlySelectedShape()!.id

		expect(editor.getSelectedShapeIds()[0]).toBe(frameId)
		expect(editor.getCurrentPageState().editingShapeId).toBe(null)

		editor.setCurrentTool('select')

		// Not with enter key
		editor.keyDown('Enter')
		editor.keyUp('Enter')
		expect(editor.getCurrentPageState().editingShapeId).toBe(null)

		// Just with header click (tests against header's geometry)
		editor.click(105, 95)
		expect(editor.getCurrentPageState().editingShapeId).toBe(frameId)
	})

	it('can be selected with box brushing only if the whole frame is selected', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
		const frameId = editor.getOnlySelectedShape()!.id

		// select from outside the frame
		editor.setCurrentTool('select')
		editor.pointerDown(50, 50).pointerMove(150, 150)
		editor.expectToBeIn('select.brushing')

		expect(editor.getSelectedShapeIds()).toHaveLength(0)

		editor.pointerMove(250, 250)

		expect(editor.getSelectedShapeIds()).toHaveLength(1)
		expect(editor.getOnlySelectedShape()!.id).toBe(frameId)
	})

	it.each([150, 50])('scribble brushing over a frame from x=%i selects only from outside', (x) => {
		const id = dragCreateFrame({ down: [100, 100], move: [200, 200], up: [200, 200] })
		editor.selectNone().keyDown('Alt').pointerDown(x, 150).pointerMove(250, 150)
		editor.expectToBeIn('select.scribble_brushing')
		expect(editor.getSelectedShapeIds()).toEqual(x === 50 ? [id] : [])
		editor.pointerUp()
	})

	it('children of a frame will not be selected from outside of the frame', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
		expect(editor.getOnlySelectedShape()!.id).toBeDefined()

		// make a shape inside the frame that extends out of the frame
		editor.setCurrentTool('geo')
		editor.pointerDown(150, 150).pointerMove(400, 400).pointerUp(400, 400)
		const innerBoxId = editor.getOnlySelectedShape()!.id

		// select from outside the frame via box brushing
		editor.setCurrentTool('select')
		editor.pointerDown(500, 500).pointerMove(300, 300).pointerUp(300, 300)

		// Check if the inner box was selected
		expect(editor.getSelectedShapeIds()).toHaveLength(0)

		// Select from outside the frame via box brushing
		// but also include the frame in the selection
		editor.pointerDown(400, 0).pointerMove(195, 175).pointerUp(195, 175)

		// Check if the inner box was selected
		expect(editor.getSelectedShapeIds()).toHaveLength(1)
		expect(editor.getOnlySelectedShape()!.id).toBe(innerBoxId)

		// Deselect everything
		editor.deselect()

		// Select from outside the frame via scribble brushing
		editor.keyDown('alt').pointerDown(500, 500).pointerMove(300, 300)

		// Check if in scribble brushing mode
		editor.expectToBeIn('select.brushing')

		// Check if the inner box was selected
		editor.pointerUp(300, 300)
		expect(editor.getSelectedShapeIds()).toHaveLength(0)
	})

	it('arrows will not bind to parts of shapes outside the frame', () => {
		editor.setCurrentTool('frame')
		editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
		expect(editor.getOnlySelectedShape()!.id).toBeDefined()

		// make a shape inside the frame that extends out of the frame
		editor.setCurrentTool('geo')
		editor
			.pointerDown(150, 150)
			.pointerMove(400, 400)
			.pointerUp(400, 400)
			.setStyleForSelectedShapes(DefaultFillStyle, 'solid')
			.setStyleForNextShapes(DefaultFillStyle, 'solid')
		const innerBoxId = editor.getOnlySelectedShape()!.id

		// Make an arrow that binds to the inner box's bottom right corner
		editor.setCurrentTool('arrow')
		editor.pointerDown(500, 500).pointerMove(375, 375)

		// Check if the arrow's handles remain points
		let arrow = editor.getOnlySelectedShape()! as TLArrowShape
		expect(getArrowBindings(editor, arrow).end).toBeUndefined()
		expect(arrow.props.start).toMatchObject({ x: 0, y: 0 })
		expect(arrow.props.end).toMatchObject({ x: -125, y: -125 })

		// Move the end handle inside the frame
		editor.pointerMove(175, 175).pointerUp(175, 175)

		// Check if arrow's end handle is bound to the inner box
		arrow = editor.getOnlySelectedShape()! as TLArrowShape
		const bindings = getArrowBindings(editor, arrow)
		expect(bindings.end).toMatchObject({ toId: innerBoxId })
	})

	it('correctly fits to its content', () => {
		// Create two rects, their bounds are from [100, 100] to [400, 400],
		// so the frame that fits them (with 50px offset) should be from [50, 50] to [450, 450].
		const rectAId = createRect({ pos: [100, 100], size: [100, 100] })
		const rectBId = createRect({ pos: [300, 300], size: [100, 100] })

		// Create the frame that encloses both rects
		const frameId = dragCreateFrame({ down: [0, 0], move: [700, 700], up: [700, 700] })
		const frame = editor.getShape(frameId)! as TLFrameShape

		const rectA = editor.getShape(rectAId)!
		const rectB = editor.getShape(rectBId)!
		expect(rectA.parentId).toBe(frameId)
		expect(rectB.parentId).toBe(frameId)

		fitFrameToContent(editor, frame.id)
		const newFrame = editor.getShape(frameId)! as TLFrameShape
		expect(newFrame.x).toBe(50)
		expect(newFrame.y).toBe(50)
		expect(newFrame.props.w).toBe(400)
		expect(newFrame.props.h).toBe(400)

		const newRectA = editor.getShape(rectAId)!
		const newRectB = editor.getShape(rectBId)!
		// Rect positions should change by 50px since the frame moved
		// This keeps them in the same relative position
		expect(newRectA.x).toBe(DEFAULT_FRAME_PADDING)
		expect(newRectA.y).toBe(DEFAULT_FRAME_PADDING)
		expect(newRectB.x).toBe(250)
		expect(newRectB.y).toBe(250)
	})

	it('uses padding option', () => {
		// Create two rects, their bounds are from [100, 100] to [400, 400],
		// so the frame that fits them (with 50px offset) should be from [50, 50] to [450, 450].
		const rectAId = createRect({ pos: [100, 100], size: [100, 100] })
		const rectBId = createRect({ pos: [300, 300], size: [100, 100] })

		// Create the frame that encloses both rects
		const frameId = dragCreateFrame({ down: [0, 0], move: [700, 700], up: [700, 700] })
		const frame = editor.getShape(frameId)! as TLFrameShape

		const rectA = editor.getShape(rectAId)!
		const rectB = editor.getShape(rectBId)!
		expect(rectA.parentId).toBe(frameId)
		expect(rectB.parentId).toBe(frameId)

		fitFrameToContent(editor, frame.id, { padding: 100 })
		const newFrame = editor.getShape(frameId)! as TLFrameShape
		expect(newFrame.x).toBe(0)
		expect(newFrame.y).toBe(0)
		expect(newFrame.props.w).toBe(500)
		expect(newFrame.props.h).toBe(500)

		const newRectA = editor.getShape(rectAId)!
		const newRectB = editor.getShape(rectBId)!

		// frame is at 0,0 so positions should be the same for this test
		expect(newRectA.x).toBe(100)
		expect(newRectA.y).toBe(100)
		expect(newRectB.x).toBe(300)
		expect(newRectB.y).toBe(300)
	})

	it('preserves the order of shapes when enclosing over them', () => {
		const rectAId = createRect({ pos: [100, 100], size: [100, 100] })
		const rectBId = createRect({ pos: [300, 300], size: [100, 100] })
		const pageId = editor.getCurrentPageId()
		expect(editor.getSortedChildIdsForParent(pageId)).toStrictEqual([rectAId, rectBId])

		// Create the frame that encloses both rects
		let frameId = dragCreateFrame({ down: [0, 0], move: [700, 700], up: [700, 700] })

		// The order should be the same as before
		expect(editor.getSortedChildIdsForParent(frameId)).toStrictEqual([rectAId, rectBId])

		removeFrame(editor, [frameId])
		expect(editor.getSortedChildIdsForParent(pageId)).toStrictEqual([rectAId, rectBId])

		// Now let's push the second rect to the back
		editor.sendToBack([rectBId])
		expect(editor.getSortedChildIdsForParent(pageId)).toStrictEqual([rectBId, rectAId])

		frameId = dragCreateFrame({ down: [0, 0], move: [700, 700], up: [700, 700] })
		expect(editor.getSortedChildIdsForParent(frameId)).toStrictEqual([rectBId, rectAId])
	})

	it('allows us to frame inside of frames', () => {
		const rectAId = createRect({ pos: [100, 100], size: [100, 100] })
		const rectBId = createRect({ pos: [300, 300], size: [100, 100] })
		const pageId = editor.getCurrentPageId()
		expect(editor.getSortedChildIdsForParent(pageId)).toStrictEqual([rectAId, rectBId])

		const outsideFrameId = dragCreateFrame({ down: [0, 0], move: [700, 700], up: [700, 700] })
		expect(editor.getSortedChildIdsForParent(outsideFrameId)).toStrictEqual([rectAId, rectBId])

		// Create a frame inside the frame
		const insideFrameId = dragCreateFrame({ down: [50, 50], move: [600, 600], up: [600, 600] })
		expect(editor.getSortedChildIdsForParent(insideFrameId)).toStrictEqual([rectAId, rectBId])
		expect(editor.getSortedChildIdsForParent(outsideFrameId)).toStrictEqual([insideFrameId])
	})

	describe('resizeChildren configuration option', () => {
		it('has default canResizeChildren behavior as false', () => {
			const frameUtil = editor.getShapeUtil<TLFrameShape>('frame') as FrameShapeUtil
			expect(frameUtil.options.resizeChildren).toBe(false)
			expect(frameUtil.canResizeChildren({} as TLFrameShape)).toBe(false)
		})

		it('can be configured to allow resizing children', () => {
			const ConfiguredFrameShapeUtil = FrameShapeUtil.configure({ resizeChildren: true })
			const configuredFrameUtil = new ConfiguredFrameShapeUtil(editor)
			expect(configuredFrameUtil.options.resizeChildren).toBe(true)
			expect(configuredFrameUtil.canResizeChildren({} as TLFrameShape)).toBe(true)
		})

		it('can be configured to disallow resizing children', () => {
			const ConfiguredFrameShapeUtil = FrameShapeUtil.configure({ resizeChildren: false })
			const configuredFrameUtil = new ConfiguredFrameShapeUtil(editor)
			expect(configuredFrameUtil.options.resizeChildren).toBe(false)
			expect(configuredFrameUtil.canResizeChildren({} as TLFrameShape)).toBe(false)
		})

		it('maintains other options when configuring resizeChildren', () => {
			const ConfiguredFrameShapeUtil = FrameShapeUtil.configure({
				resizeChildren: true,
				showColors: true,
			})
			const configuredFrameUtil = new ConfiguredFrameShapeUtil(editor)
			expect(configuredFrameUtil.options.resizeChildren).toBe(true)
			expect(configuredFrameUtil.options.showColors).toBe(true)
		})

		it('resizes children when configured with resizeChildren: true', () => {
			// Create a frame with a child shape using a configured frame util
			editor.setCurrentTool('frame')
			editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)

			const frameId = editor.getOnlySelectedShape()!.id

			// Add a child shape
			editor.setCurrentTool('geo')
			editor.pointerDown(125, 125).pointerMove(175, 175).pointerUp(175, 175)

			const childId = editor.getOnlySelectedShape()!.id

			// Get initial bounds
			const initialChildBounds = editor.getShapePageBounds(childId)!

			// Create a new editor with configured frame util that allows resizing children
			const configuredEditor = new TestEditor({
				shapeUtils: [FrameShapeUtil.configure({ resizeChildren: true })],
			})

			// Create the same frame and child in the new editor
			configuredEditor.createShapes([
				{ id: frameId, type: 'frame', x: 100, y: 100, props: { w: 100, h: 100 } },
				{
					id: childId,
					type: 'geo',
					parentId: frameId,
					x: 125,
					y: 125,
					props: { w: 50, h: 50 },
				},
			])

			// Resize the frame to half size
			configuredEditor.select(frameId)
			configuredEditor.resizeSelection({ scaleX: 0.5, scaleY: 0.5 }, 'bottom_right')

			// Verify the frame was resized
			const resizedFrameBounds = configuredEditor.getShapePageBounds(frameId)!
			expect(resizedFrameBounds).toCloselyMatchObject({
				x: 100,
				y: 100,
				w: 50,
				h: 50,
			})

			// Verify the child was also resized
			const resizedChildBounds = configuredEditor.getShapePageBounds(childId)!
			expect(resizedChildBounds.w).toBeCloseTo(initialChildBounds.w * 0.5)
			expect(resizedChildBounds.h).toBeCloseTo(initialChildBounds.h * 0.5)

			configuredEditor.dispose()
		})
	})
})

test('arrows bound to a shape within a group within a frame are reparented if the group is moved outside of the frame', () => {
	// frame
	// ┌─────────----------------─┐
	// │         group            │
	// │         ┌──────────────┐ │
	// │  ┌───┐  │       ┌───┐  │ │
	// │  │ a ┼──┼──────►│ b │  │ │
	// │  └───┘  │       └───┘  │ │
	// │         │              │ │
	// │         │  ┌───┐       │ │
	// │         │  │ c │       │ │
	// │         │  └───┘       │ │
	// │         │              │ │
	// │         └──────────────┘ │
	// └──────────────────────────┘
	editor.setCurrentTool('frame')
	editor.pointerDown(100, 100).pointerMove(200, 200).pointerUp(200, 200)
	const frameId = editor.getOnlySelectedShape()!.id

	editor.setCurrentTool('geo')
	editor
		.pointerDown(110, 110)
		.pointerMove(120, 120)
		.pointerUp(120, 120)
		.setStyleForSelectedShapes(DefaultFillStyle, 'solid')
		.setStyleForNextShapes(DefaultFillStyle, 'solid')
	const boxAId = editor.getOnlySelectedShape()!.id

	editor.setCurrentTool('geo')
	editor
		.pointerDown(180, 110)
		.pointerMove(190, 120)
		.pointerUp(190, 120)
		.setStyleForSelectedShapes(DefaultFillStyle, 'solid')
		.setStyleForNextShapes(DefaultFillStyle, 'solid')
	const boxBId = editor.getOnlySelectedShape()!.id

	editor.setCurrentTool('geo')
	editor
		.pointerDown(160, 160)
		.pointerMove(170, 170)
		.pointerUp(170, 170)
		.setStyleForSelectedShapes(DefaultFillStyle, 'solid')
		.setStyleForNextShapes(DefaultFillStyle, 'solid')
	const boxCId = editor.getOnlySelectedShape()!.id

	editor.setCurrentTool('select')
	editor.select(boxBId, boxCId)
	editor.groupShapes(editor.getSelectedShapeIds())
	const groupId = editor.getOnlySelectedShape()!.id

	editor.setCurrentTool('arrow')
	editor.pointerDown(115, 115).pointerMove(185, 115).pointerUp(185, 115)
	const arrowId = editor.getOnlySelectedShape()!.id

	expect(editor.getArrowsBoundTo(boxAId)).toHaveLength(1)
	expect(editor.getArrowsBoundTo(boxBId)).toHaveLength(1)
	expect(editor.getArrowsBoundTo(boxCId)).toHaveLength(0)

	// expect group parent to be the frame
	expect(editor.getShape(groupId)!.parentId).toBe(frameId)

	// move the group outside of the frame
	editor.setCurrentTool('select')
	editor.select(groupId)
	editor.translateSelection(200, 0)

	// expect group parent to be the page
	expect(editor.getShape(groupId)!.parentId).toBe(editor.getCurrentPageId())
	// expect arrow parent to be the page
	expect(editor.getShape(arrowId)!.parentId).toBe(editor.getCurrentPageId())
	// expect arrow index to be greater than group index
	expect(editor.getShape(arrowId)?.index.localeCompare(editor.getShape(groupId)!.index)).toBe(1)
})

describe('When dragging a shape inside a group inside a frame', () => {
	const ids = {
		frame1: createShapeId('frame'),
		box1: createShapeId('geo1'),
		box2: createShapeId('geo2'),
		group1: createShapeId('group1'),
	}

	beforeEach(() => {
		editor.createShapes([
			{ id: ids.frame1, type: 'frame', x: 0, y: 0, props: { w: 500, h: 500 } },
			{ id: ids.box1, type: 'geo', parentId: ids.frame1, x: 100, y: 100 },
			{ id: ids.box2, type: 'geo', parentId: ids.frame1, x: 300, y: 300 },
		])
	})

	it('When dragging a shape out of a frame', () => {
		editor.select(ids.box1, ids.box2)

		expect(editor.getSelectedShapeIds()).toHaveLength(2)

		editor.groupShapes(editor.getSelectedShapeIds(), { groupId: ids.group1 })

		expect(editor.getShape(ids.box1)!.parentId).toBe(ids.group1)

		editor.pointerMove(100, 100).click().click()

		expect(editor.getOnlySelectedShapeId()).toBe(ids.box1)

		editor.pointerMove(150, 150).pointerDown(150, 150).pointerMove(140, 140)

		expect(editor.getOnlySelectedShapeId()).toBe(ids.box1)
		vi.advanceTimersByTime(300)

		expect(editor.getShape(ids.box1)!.parentId).toBe(ids.group1)
	})
})

it('Drags into a frame', () => {
	editor.createShape({ type: 'frame', x: 100, y: 100, props: { w: 200, h: 200 } })
	editor.createShape({ type: 'geo', x: 500, y: 500, props: { w: 100, h: 100 } })
	const [frame, box1] = editor.getLastCreatedShapes(3)

	editor.select(box1)
	editor.pointerDown(550, 550)
	editor.pointerMove(250, 250)

	vi.advanceTimersByTime(200)

	expect(editor.getShape(box1)!.parentId).toBe(frame.id)
})

it('Allows dragging grouped shapes into frames if every shape in the group is in the frame', () => {
	editor.createShape({ type: 'frame', x: 100, y: 100, props: { w: 500, h: 500 } })
	editor.createShape({ type: 'geo', x: 1000, y: 1000, props: { w: 100, h: 100 } })
	editor.createShape({ type: 'geo', x: 1200, y: 1300, props: { w: 100, h: 100 } })
	const [frame, box1, box2] = editor.getLastCreatedShapes(3)
	editor.groupShapes([box1, box2])
	const group = editor.getLastCreatedShape()
	editor.select(box1, box2)

	editor.pointerDown(1100, 1100)
	editor.pointerMove(250, 250)

	vi.advanceTimersByTime(250)

	expect(editor.getHintingShapeIds()).toMatchObject([frame.id])

	expect(editor.getShape(group)!.parentId).toBe(frame.id)
})

describe('When deleting/removing a frame', () => {
	it('deletes a frame and its children', () => {
		const rectId: TLShapeId = createRect({ size: [20, 20], pos: [10, 10] })
		const frameId = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		expect(editor.getShape(rectId)?.parentId).toBe(frameId)
		editor.deleteShape(frameId)
		expect(editor.getShape(frameId)).toBeUndefined()
		expect(editor.getShape(rectId)).toBeUndefined()
	})

	it('removes a frame but not its children', () => {
		const rectId: TLShapeId = createRect({ size: [20, 20], pos: [10, 10] })
		const frameId = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		expect(editor.getShape(rectId)?.parentId).toBe(frameId)
		removeFrame(editor, [frameId])
		expect(editor.getShape(frameId)).toBeUndefined()
		expect(editor.getShape(rectId)?.parentId).toBe(editor.getCurrentPageId())
	})

	it('reparents the children of a frame when removing it', () => {
		const rectId: TLShapeId = createRect({ size: [20, 20], pos: [10, 10] })
		const frame1Id = dragCreateFrame({ down: [10, 10], move: [100, 100], up: [100, 100] })
		const frame2Id = dragCreateFrame({ down: [0, 0], move: [110, 110], up: [110, 110] })
		removeFrame(editor, [frame1Id])
		expect(editor.getShape(rectId)?.parentId).toBe(frame2Id)
	})

	it('reparents shape from removed frame to overlapping frame', () => {
		// Create first frame (0,0) to (100,100)
		const frame1Id = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })

		// Create second frame that overlaps with first frame (50,50) to (150,150)
		// We create it outside first, then move it to overlap to avoid auto-parenting
		const frame2Id = dragCreateFrame({ down: [200, 200], move: [300, 300], up: [300, 300] })

		// Move frame2 to overlap with frame1 while keeping it parented to the page
		editor.updateShape({
			id: frame2Id,
			type: 'frame',
			x: 50,
			y: 50,
		})

		// Verify frame2 is parented to the page, not inside frame1
		expect(editor.getShape(frame2Id)?.parentId).toBe(editor.getCurrentPageId())

		// Create a shape inside frame2, positioned in the overlapping area (70,70)
		const rectId = createRect({ pos: [70, 70], size: [20, 20] })

		// Verify the shape is initially parented to frame2
		expect(editor.getShape(rectId)?.parentId).toBe(frame2Id)

		// Remove frame2 - the shape should be reparented to frame1 since it's in the overlapping area
		removeFrame(editor, [frame2Id])

		// Verify the shape is now parented to frame1
		expect(editor.getShape(rectId)?.parentId).toBe(frame1Id)

		// Verify frame2 is removed but frame1 and the shape still exist
		expect(editor.getShape(frame2Id)).toBeUndefined()
		expect(editor.getShape(frame1Id)).toBeDefined()
		expect(editor.getShape(rectId)).toBeDefined()
	})
})

describe('When dragging a shape', () => {
	it('parents a shape when dragging it into a frame', () => {
		const rectId: TLShapeId = createRect({ pos: [70, 10], size: [20, 20] })
		// create frame next to shape
		const frameId = dragCreateFrame({ down: [0, 0], move: [60, 100], up: [60, 100] })
		// drag shape into frame (grab near the rect's edge so it hits with a tight hit-test margin)
		editor.pointerDown(80, 12)
		editor.pointerMove(30, 50)
		editor.pointerUp(30, 50)
		const parent = editor.getShape(rectId)?.parentId
		vi.advanceTimersByTime(200)
		expect(parent).toBe(frameId)
	})

	it('Unparents a shape when dragging it out of a frame', () => {
		const rectId: TLShapeId = createRect({ pos: [10, 10], size: [20, 20] })
		editor.pointerDown(15, 15, { target: 'selection' })
		editor.pointerMove(-100, -100)
		editor.pointerUp(-100, -100)
		const parent = editor.getShape(rectId)?.parentId
		expect(parent).toBe('page:page')
	})
})

function dragCreateFrame({
	down,
	move,
	up,
}: {
	down: [number, number]
	move: [number, number]
	up: [number, number]
}): TLShapeId {
	editor.setCurrentTool('frame')
	editor.pointerDown(...down)
	editor.pointerMove(...move)
	editor.pointerUp(...up)
	const shapes = editor.getSelectedShapes()
	const frameId = shapes[0].id
	return frameId
}

function dragCreateRect({
	down,
	move,
	up,
}: {
	down: [number, number]
	move: [number, number]
	up: [number, number]
}): TLShapeId {
	editor.setCurrentTool('geo')
	editor.pointerDown(...down)
	editor.pointerMove(...move)
	editor.pointerUp(...up)
	const shapes = editor.getSelectedShapes()
	const rectId = shapes[0].id
	return rectId
}

function dragCreateLine({
	down,
	move,
	up,
}: {
	down: [number, number]
	move: [number, number]
	up: [number, number]
}): TLShapeId {
	editor.setCurrentTool('line')
	editor.pointerDown(...down)
	editor.pointerMove(...move)
	editor.pointerUp(...up)
	const shapes = editor.getSelectedShapes()
	const lineId = shapes[0].id
	return lineId
}

function createRect({ pos, size }: { pos: [number, number]; size: [number, number] }) {
	const rectId: TLShapeId = createShapeId()
	editor.createShapes([
		{
			id: rectId,
			x: pos[0],
			y: pos[1],
			props: { w: size[0], h: size[1] },
			type: 'geo',
		},
	])
	return rectId
}

describe('Unparenting behavior', () => {
	it("unparents a shape when it's completely dragged out of a frame, even when the pointer doesn't move across the edge of the frame", () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		dragCreateRect({ down: [80, 50], move: [120, 60], up: [120, 60] })
		const [frame, rect] = editor.getLastCreatedShapes(2)

		expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
		editor.pointerDown(110, 50)
		editor.pointerMove(140, 50)
		expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
		editor.pointerUp(140, 50)
		expect(editor.getShape(rect.id)!.parentId).toBe(editor.getCurrentPageId())
	})

	it("doesn't unparent a shape when it's partially dragged out of a frame, when the pointer doesn't move across the edge of the frame", () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		dragCreateRect({ down: [80, 50], move: [120, 60], up: [120, 60] })
		const [frame, rect] = editor.getLastCreatedShapes(2)

		expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
		editor.pointerDown(110, 50)
		editor.pointerMove(120, 50)
		expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
		editor.pointerUp(120, 50)
		expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
	})

	// it('unparents a shape when the pointer drags across the edge of a frame, even if its geometry overlaps with the frame', () => {
	// 	dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
	// 	dragCreateRect({ down: [80, 50], move: [120, 60], up: [120, 60] })
	// 	const [frame, rect] = editor.getLastCreatedShapes(2)

	// 	expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
	// 	editor.pointerDown(90, 50)
	// 	editor.pointerMove(110, 50)
	// 	vi.advanceTimersByTime(200)
	// 	expect(editor.getShape(rect.id)!.parentId).toBe(editor.getCurrentPageId())
	// 	editor.pointerUp(110, 50)
	// 	expect(editor.getShape(rect.id)!.parentId).toBe(editor.getCurrentPageId())
	// })

	it('unparents a shape when the pointer drags across the edge of a frame, even if its geometry overlaps with the frame', () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		dragCreateRect({ down: [80, 50], move: [120, 60], up: [120, 60] })
		const [frame, rect] = editor.getLastCreatedShapes(2)

		expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
		editor.pointerDown(90, 50)
		editor.pointerMove(110, 50)
		vi.advanceTimersByTime(200)
		expect(editor.getShape(rect.id)!.parentId).toBe(editor.getCurrentPageId())
		editor.pointerUp(110, 50)
		expect(editor.getShape(rect.id)!.parentId).toBe(editor.getCurrentPageId())
	})

	it('reparents a shape to the page on release after rotating it out of its frame', () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		dragCreateRect({ down: [95, 10], move: [200, 20], up: [200, 20] })
		const [frame, rect] = editor.getLastCreatedShapes(2)

		expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
		editor.pointerDown(200, 20, {
			target: 'selection',
			handle: 'top_right_rotate',
		})
		editor.pointerMove(200, 200)
		expect(editor.getShape(rect.id)!.parentId).toBe(frame.id)
		editor.pointerUp(200, 200)
		expect(editor.getShape(rect.id)!.parentId).toBe(editor.getCurrentPageId())
	})

	it("unparents shapes if they're resized out of a frame", () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		dragCreateRect({ down: [10, 10], move: [20, 20], up: [20, 20] })
		dragCreateRect({ down: [80, 80], move: [90, 90], up: [90, 90] })
		const [frame, rect1, rect2] = editor.getLastCreatedShapes(3)

		editor.select(rect1.id, rect2.id)
		editor.pointerDown(90, 90, { target: 'selection', handle: 'top_right' })
		expect(editor.getShape(rect2.id)!.parentId).toBe(frame.id)
		editor.pointerMove(200, 200)
		expect(editor.getShape(rect2.id)!.parentId).toBe(frame.id)
		editor.pointerUp(200, 200)
		expect(editor.getShape(rect2.id)!.parentId).toBe(editor.getCurrentPageId())
	})

	it("unparents a shape if its geometry doesn't overlap with the frame", () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })

		editor.setStyleForNextShapes(GeoShapeGeoStyle, 'triangle')
		editor.setCurrentTool('geo')
		editor.pointerMove(85, 85)
		editor.pointerDown(85, 85)
		editor.pointerMove(184, 184)
		editor.pointerMove(185, 185)

		const [frame, triangle] = editor.getLastCreatedShapes(2)

		// still a child of the frame because we're creating the shape
		expect(editor.getShape(triangle.id)!.parentId).toBe(frame.id)
		editor.pointerUp(185, 185)
		// But after pointer up, the triangle is reparented because it's not overlapping
		expect(editor.getShape(triangle.id)!.parentId).toBe(editor.getCurrentPageId())
	})

	it("only parents on pointer up if the shape's geometry overlaps with the frame", () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })

		editor.setStyleForNextShapes(GeoShapeGeoStyle, 'triangle')
		editor.setCurrentTool('geo')

		editor.pointerMove(85, 85)
		editor.pointerDown(85, 85)
		editor.pointerMove(185, 185)

		const [frame, triangle] = editor.getLastCreatedShapes(2)
		// still a child of the frame because we're crating the shape
		expect(editor.getShape(triangle.id)!.parentId).toBe(frame.id)
		editor.pointerUp(185, 185)
		// But after pointer up, the triangle is reparented because it's not overlapping
		expect(editor.getShape(triangle.id)!.parentId).toBe(editor.getCurrentPageId())
	})

	it('unparents a resized shape if its geometry no longer overlaps with the frame', () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })

		editor.setStyleForNextShapes(GeoShapeGeoStyle, 'triangle')
		editor.setCurrentTool('geo')

		// Create the triangle in the middle of the frame
		editor.pointerMove(10, 10)
		editor.pointerDown(10, 10)
		editor.pointerMove(90, 90)

		const [frame, triangle] = editor.getLastCreatedShapes(2)
		expect(editor.getShape(triangle.id)!.parentId).toBe(frame.id)

		// select the triangle
		editor.click(50, 50)
		expect(editor.getOnlySelectedShape()?.id).toBe(triangle.id)
		expect(editor.getShape(triangle.id)!.parentId).toBe(frame.id)

		editor.pointerDown(50, 50)
		editor.pointerMove(135, 135) // the bounds are still overlapping but the geometry is not

		// At first, the triangle is still a child of the frame
		expect(editor.getShape(triangle.id)!.parentId).toBe(frame.id)

		// But after a delay, the triangle is reparented because it's not overlapping
		vi.advanceTimersByTime(200)
		expect(editor.getShape(triangle.id)!.parentId).toBe(editor.getCurrentPageId())

		editor.pointerMove(50, 50)

		// At first, the triangle is still a child of the page
		expect(editor.getShape(triangle.id)!.parentId).toBe(editor.getCurrentPageId())

		// But after a delay, the triangle is reparented because it's overlapping
		vi.advanceTimersByTime(200)
		expect(editor.getShape(triangle.id)!.parentId).toBe(frame.id)
	})

	it('unparents an occluded shape after dragging a handle out of a frame', () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		dragCreateLine({ down: [90, 90], move: [120, 120], up: [120, 120] })
		const [frame, line] = editor.getLastCreatedShapes(2)

		expect(editor.getShape(line.id)!.parentId).toBe(frame.id)
		editor.pointerDown(90, 90)
		editor.pointerMove(110, 110)
		expect(editor.getShape(line.id)!.parentId).toBe(frame.id)
		editor.pointerUp(110, 110)
		expect(editor.getShape(line.id)!.parentId).toBe(editor.getCurrentPageId())
	})

	it('when a large shape wraps the whole frame, reparents or not correctly', () => {
		// Create a small frame
		const frameId = dragCreateFrame({ down: [200, 200], move: [300, 300], up: [300, 300] })

		// Create a large rectangle that will completely encompass the frame
		// but whose center is outside the frame
		editor.setCurrentTool('geo')
		dragCreateRect({ down: [350, 350], move: [1350, 1350], up: [1350, 1350] })
		const largeRect = editor.getLastCreatedShape() as TLGeoShape

		// Initially, the large rectangle should be on the page
		expect(largeRect.parentId).toBe(editor.getCurrentPageId())

		function dragOntoFrame() {
			// Now drag the large rectangle so it completely covers the small frame
			// but the center of the large rectangle is outside the frame
			editor.pointerDown(850, 850) // Start dragging somewhere inside the large rectangle
			editor.pointerMove(250, 250) // Move it so shape is inside the large rectangle

			expect(editor.getSelectedShapeIds()).toMatchObject([largeRect.id])
			expect(editor.isIn('select.translating')).toBe(true)

			// Wait for reparenting to happen
			vi.advanceTimersByTime(250)
			expect(editor.getShape(largeRect.id)!.parentId).toBe(frameId)

			// The large rectangle should now be reparented to the frame, even though the frame covers it
			editor.pointerUp(250, 250)
			vi.advanceTimersByTime(250)
		}

		// When the shape has no fill and an empty label, it should fall out of the frame
		dragOntoFrame()
		expect(editor.getShape(largeRect.id)!.parentId).toBe(editor.getCurrentPageId())

		// When the shape has a fill, it should not fall out of the frame
		editor.undo()
		editor.updateShape({ ...largeRect, props: { fill: 'solid' } })
		dragOntoFrame()
		expect(editor.getShape(largeRect.id)!.parentId).toBe(frameId)

		// When the shape has a label and that label is on top of the frame, it should not fall out of the frame
		editor.undo()
		editor.updateShape({
			...largeRect,
			props: { fill: 'none', richText: toRichText('hello') },
		})
		dragOntoFrame()
		expect(editor.getShape(largeRect.id)!.parentId).toBe(frameId)
	})
})

describe('When resizing a frame', () => {
	it('drops kicked out children into other frames, if there is one beneath the kicked out shape', () => {
		// Create another frame that will be beneath the kicked out shape
		const frame2Id = dragCreateFrame({ down: [50, 0], move: [250, 200], up: [250, 200] })

		// Create a frame
		const frame1Id = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })

		expect(editor.getShape(frame2Id)?.parentId).toBe(editor.getCurrentPageId())
		expect(editor.getShape(frame1Id)?.parentId).toBe(editor.getCurrentPageId())

		// Create a shape inside the frame
		const rectId = createRect({ pos: [70, 10], size: [20, 20] })
		expect(editor.getShape(rectId)?.parentId).toBe(frame1Id)

		// Resize the first frame to kick out the rectangle - it should land in frame2
		editor.select(frame1Id)
		editor.pointerDown(100, 50, { target: 'selection', handle: 'right' })
		editor.pointerMove(60, 50) // Make frame smaller so rect gets kicked out
		editor.pointerUp(60, 50)

		// The rectangle should now be parented to frame2 since it overlaps with it
		expect(editor.getShape(rectId)?.parentId).toBe(frame2Id)
	})

	it('drops kicked out children into other frames only if there is one beneath, not above', () => {
		// Create a frame
		const frame1Id = dragCreateFrame({ down: [0, 0], move: [150, 200], up: [1500, 200] })

		expect(editor.getShape(frame1Id)?.parentId).toBe(editor.getCurrentPageId())

		// Create a shape inside the frame
		const rectId = createRect({ pos: [50, 10], size: [90, 50] })
		expect(editor.getShape(rectId)?.parentId).toBe(frame1Id)

		// Create another frame that will be beneath the kicked out shape
		const frame2Id = dragCreateFrame({ down: [200, 200], move: [90, 0], up: [90, 0] })
		expect(editor.getShape(frame2Id)?.parentId).toBe(editor.getCurrentPageId())

		editor.bringToFront([frame2Id])

		// Resize the first frame to kick out the rectangle - it should land in frame2
		editor.select(frame1Id)
		editor.pointerDown(150, 50, { target: 'selection', handle: 'right' })
		editor.pointerMove(40, 50) // Make frame smaller so rect gets kicked out
		editor.pointerUp(40, 50)

		// The rectangle should now be parented to frame2 since it overlaps with it
		expect(editor.getShape(rectId)?.parentId).not.toBe(frame1Id)
		expect(editor.getShape(rectId)?.parentId).not.toBe(frame2Id)
		expect(editor.getShape(rectId)?.parentId).toBe(editor.getCurrentPageId())
	})

	it('drops kicked out children into the containing group, if there is one', () => {
		// Create a couple of shapes and group them
		const rect1ID = createRect({ pos: [10, 10], size: [20, 20] })
		const rect2Id = createRect({ pos: [200, 10], size: [20, 20] })
		editor.select(rect1ID, rect2Id)
		editor.groupShapes(editor.getSelectedShapeIds())
		const groupId = editor.getOnlySelectedShape()!.id

		// Select the first rect, making the editor's "focused group" the group
		editor.select(rect1ID)
		expect(editor.getFocusedGroupId()).toBe(groupId)

		// Create a frame inside the group
		const frameId = dragCreateFrame({ down: [50, 50], move: [150, 150], up: [150, 150] })
		expect(editor.getShape(frameId)?.parentId).toBe(groupId)

		// Create a shape inside the frame
		const innerRectId = createRect({ pos: [120, 60], size: [20, 20] })
		expect(editor.getShape(innerRectId)?.parentId).toBe(frameId)

		// Resize the frame to kick out the inner rectangle
		editor.select(frameId)
		editor.pointerDown(150, 100, { target: 'selection', handle: 'right' })
		editor.pointerMove(110, 100) // Make frame smaller so inner rect gets kicked out
		editor.pointerUp(110, 100)

		// The kicked out rectangle should be parented to the containing group
		expect(editor.getShape(innerRectId)?.parentId).toBe(groupId)
	})

	it('drops kicked out children onto the page', () => {
		// Create a frame
		const frameId = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })

		// Create a shape inside the frame that extends to the right
		const rectId = createRect({ pos: [70, 50], size: [40, 20] })
		expect(editor.getShape(rectId)?.parentId).toBe(frameId)

		// Resize the frame to kick out the rectangle with no other frame to catch it
		editor.select(frameId)
		editor.pointerDown(100, 50, { target: 'selection', handle: 'right' })
		editor.pointerMove(60, 50) // Make frame smaller so rect gets kicked out
		editor.pointerUp(60, 50)

		// The rectangle should be dropped onto the page since there's no other frame beneath it
		expect(editor.getShape(rectId)?.parentId).toBe(editor.getCurrentPageId())
	})
})

it('avoids crash when dragging into descendant', () => {
	const frame1id = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
	const frame2id = dragCreateFrame({ down: [50, 50], move: [150, -50], up: [150, -50] })

	expect(editor.getShape(frame2id)?.parentId).toBe(frame1id)

	editor.select(frame1id)
	editor.pointerDown(25, 25, frame1id).pointerMove(75, 25)
	editor.expectToBeIn('select.translating')
	vi.advanceTimersByTime(1000)
	editor.pointerUp().expectToBeIn('select.idle')
	expect(editor.getShape(frame1id)?.parentId).toBe(editor.getCurrentPageId())
	expect(editor.getShape(frame2id)?.parentId).toBe(frame1id)
})

it('unparents a frame dragged out of its parent by a point over its own nested child', () => {
	const outer = createShapeId('outer')
	const mid = createShapeId('mid')
	const inner = createShapeId('inner')
	editor.createShapes([
		{ id: outer, type: 'frame', x: 0, y: 0, props: { w: 1000, h: 1000 } },
		{ id: mid, type: 'frame', parentId: outer, x: 100, y: 100, props: { w: 500, h: 500 } },
		{ id: inner, type: 'frame', parentId: mid, x: 100, y: 100, props: { w: 200, h: 200 } },
	])

	// inner travels with mid and stays under the pointer the whole drag; it must not be taken
	// for the drop target, or outer never sees mid leave
	editor.select(mid)
	editor.pointerDown(250, 250)
	editor.pointerMove(2000, 2000)
	vi.advanceTimersByTime(300)

	expect(editor.getShape(mid)!.parentId).toBe(editor.getCurrentPageId())
	expect(editor.getShape(inner)!.parentId).toBe(mid)
})

describe('When dragging groups or shapes within a group', () => {
	it('Allows dragging groups into frames', () => {
		editor.createShape({ type: 'frame', x: 100, y: 100, props: { w: 500, h: 500 } })
		editor.createShape({ type: 'geo', x: 1000, y: 1000, props: { w: 100, h: 100 } })
		editor.createShape({ type: 'geo', x: 1200, y: 1300, props: { w: 100, h: 100 } })
		const [frame, box1, box2] = editor.getLastCreatedShapes(3)
		editor.groupShapes([box1, box2])
		const group = editor.getLastCreatedShape()
		editor.select(group)

		editor.pointerDown(1100, 1100)
		editor.pointerMove(250, 250)

		vi.advanceTimersByTime(200)

		expect(editor.getShape(group)!.parentId).toBe(frame.id)
	})

	it('avoids breaking groups when dragging one group member out of the frame', () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		const frame = editor.getLastCreatedShape()

		const rect1ID = createRect({ pos: [10, 10], size: [20, 20] })
		const rect2ID = createRect({ pos: [30, 30], size: [20, 20] })
		editor.select(rect1ID, rect2ID)
		editor.groupShapes(editor.getSelectedShapeIds())

		const group = editor.getLastCreatedShape()

		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(group.parentId).toBe(frame.id)

		editor.select(rect1ID)
		editor.pointerDown(15, 15)
		editor.pointerMove(100, 100)
		vi.advanceTimersByTime(200)

		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(group.parentId).toBe(frame.id)

		editor.pointerUp(100, 100)
		vi.advanceTimersByTime(200)

		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(group.parentId).toBe(frame.id)
	})

	it('drops the whole group if its children are all selected', () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		const frame = editor.getLastCreatedShape()

		const rect1ID = createRect({ pos: [10, 10], size: [20, 20] })
		const rect2ID = createRect({ pos: [30, 30], size: [20, 20] })
		editor.select(rect1ID, rect2ID)
		editor.groupShapes(editor.getSelectedShapeIds())

		const group = editor.getLastCreatedShape()
		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(frame.id)

		editor.select(rect1ID, rect2ID)
		editor.pointerDown(15, 15)
		editor.pointerMove(200, 200)

		vi.advanceTimersByTime(200)
		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(editor.getCurrentPageId())

		editor.pointerUp()
		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(editor.getCurrentPageId())
	})

	it('moves the intact group to the page when one child is dragged outside', () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		const frame = editor.getLastCreatedShape()

		const rect1ID = createRect({ pos: [10, 10], size: [20, 20] })
		const rect2ID = createRect({ pos: [30, 30], size: [20, 20] })
		editor.select(rect1ID, rect2ID)
		editor.groupShapes(editor.getSelectedShapeIds())

		const group = editor.getLastCreatedShape()
		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(frame.id)

		editor.select(rect1ID)
		editor.pointerDown(15, 15)
		editor.pointerMove(200, 200)

		vi.advanceTimersByTime(200)
		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(editor.getCurrentPageId())

		editor.pointerUp()
		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(editor.getCurrentPageId())
	})

	it('drops the whole group out if all of its children are outside of the frame', () => {
		dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })

		const rect1ID = createRect({ pos: [10, 10], size: [20, 20] })
		const rect2ID = createRect({ pos: [30, 30], size: [20, 20] })
		editor.select(rect1ID, rect2ID)
		editor.groupShapes(editor.getSelectedShapeIds())

		const group = editor.getLastCreatedShape()
		editor.select(rect1ID)
		editor.pointerDown(15, 15)
		editor.pointerMove(200, 200)
		editor.pointerUp()

		editor.select(rect2ID)
		editor.pointerDown(35, 35)
		editor.pointerMove(300, 300)
		editor.pointerUp()

		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(editor.getCurrentPageId())
	})

	it('drags the whole group into a frame when a groups child is dragged inside of the frame', () => {
		const frameID = dragCreateFrame({ down: [0, 0], move: [100, 100], up: [100, 100] })
		const rect1ID = createRect({ pos: [210, 210], size: [20, 20] })
		const rect2ID = createRect({ pos: [230, 230], size: [20, 20] })
		editor.select(rect1ID, rect2ID)
		editor.groupShapes(editor.getSelectedShapeIds())
		const group = editor.getLastCreatedShape()

		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(editor.getCurrentPageId())

		editor.select(rect1ID)
		editor.pointerDown(215, 215)
		editor.pointerMove(15, 15)

		vi.advanceTimersByTime(200)
		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(frameID)

		editor.pointerUp(15, 15)
		expect(editor.getShape(rect1ID)?.parentId).toBe(group.id)
		expect(editor.getShape(rect2ID)?.parentId).toBe(group.id)
		expect(editor.getShape(group.id)?.parentId).toBe(frameID)
	})
})

it('drops into the top-most frame, if there is one', () => {
	const frame1Id = dragCreateFrame({ down: [100, 100], move: [300, 300], up: [300, 300] })
	const frame2Id = dragCreateFrame({ down: [50, 50], move: [250, 250], up: [250, 250] })
	const frame3Id = dragCreateFrame({ down: [0, 0], move: [200, 200], up: [200, 200] })

	const rect = dragCreateRect({ down: [190, 190], move: [199, 199], up: [199, 199] })
	expect(editor.getShape(rect)?.parentId).toBe(frame3Id)

	editor.select(frame3Id)
	editor.pointerDown(200, 150, { target: 'selection', handle: 'right' })
	editor.pointerMove(100, 150)
	editor.pointerUp(100, 150)

	expect(editor.getShape(rect)?.parentId).toBe(frame2Id)

	editor.select(frame2Id)
	editor.pointerDown(250, 300, { target: 'selection', handle: 'right' })
	editor.pointerMove(100, 300)
	editor.pointerUp(100, 300)

	expect(editor.getShape(rect)?.parentId).toBe(frame1Id)

	editor.select(frame1Id)
	editor.pointerDown(300, 350, { target: 'selection', handle: 'right' })
	editor.pointerMove(100, 350)
	editor.pointerUp(100, 350)

	expect(editor.getShape(rect)?.parentId).toBe(editor.getCurrentPageId())
})

it('keeps occluded children parented to the nested frame', () => {
	const frame1Id = dragCreateFrame({ down: [100, 100], move: [300, 300], up: [300, 300] })
	const frame2Id = dragCreateFrame({ down: [150, 150], move: [290, 290], up: [290, 290] })

	const rect1 = createRect({ pos: [280, 160], size: [10, 30] })

	expect(editor.getShape(rect1)?.parentId).toBe(frame2Id)
	expect(editor.getShape(frame2Id)?.parentId).toBe(frame1Id)

	editor.select(frame2Id)
	editor.translateSelection(30, 0)

	expect(editor.getShape(rect1)?.parentId).toBe(frame2Id)
})

describe('When double-clicking a frame edge', () => {
	it('fits the frame to its content without moving the children', () => {
		const frameId = createShapeId()
		const boxId = createShapeId()
		editor.createShapes([
			{ id: frameId, type: 'frame', x: 0, y: 0, props: { w: 800, h: 600 } },
			{ id: boxId, type: 'geo', parentId: frameId, x: 300, y: 200, props: { w: 100, h: 100 } },
		])
		editor.select(frameId)

		const boxPageBoundsBefore = editor.getShapePageBounds(boxId)!

		editor.doubleClick(800, 300, { target: 'selection', handle: 'right' })

		// The frame fits the content horizontally (100 wide plus 10 of padding either
		// side) and moves right to compensate; its height is left alone
		expect(editor.getShapePageBounds(frameId)).toMatchObject({ x: 290, y: 0, w: 120, h: 600 })
		expect(editor.getShapePageBounds(boxId)).toMatchObject(boxPageBoundsBefore)
	})

	it('keeps the children in place when the frame is rotated', () => {
		const frameId = createShapeId()
		const boxId = createShapeId()
		editor.createShapes([
			{ id: frameId, type: 'frame', x: 0, y: 0, rotation: Math.PI / 2, props: { w: 800, h: 600 } },
			{ id: boxId, type: 'geo', parentId: frameId, x: 300, y: 200, props: { w: 100, h: 100 } },
		])
		editor.select(frameId)

		const boxPageBoundsBefore = editor.getShapePageBounds(boxId)!

		const bounds = editor.getSelectionPageBounds()!
		editor.doubleClick(bounds.maxX, bounds.midY, { target: 'selection', handle: 'right' })

		// The frame moved by the same 290 as above, but along its own rotated x axis
		const frame = editor.getShape(frameId)!
		expect(frame.x).toBeCloseTo(0)
		expect(frame.y).toBeCloseTo(290)

		const boxPageBoundsAfter = editor.getShapePageBounds(boxId)!
		expect(boxPageBoundsAfter.x).toBeCloseTo(boxPageBoundsBefore.x)
		expect(boxPageBoundsAfter.y).toBeCloseTo(boxPageBoundsBefore.y)
	})
})

describe('removeFrame', () => {
	it('leaves non-frame shapes passed alongside a frame in place', () => {
		const frameId = createShapeId('frame')
		const childId = createShapeId('child')
		const rectId = createShapeId('rect')
		editor.createShapes([
			{ id: frameId, type: 'frame', x: 0, y: 0, props: { w: 200, h: 200 } },
			{ id: childId, type: 'geo', parentId: frameId, x: 10, y: 10 },
			{ id: rectId, type: 'geo', x: 400, y: 0 },
		])

		removeFrame(editor, [frameId, rectId])

		expect(editor.getShape(frameId)).toBeUndefined()
		expect(editor.getShape(childId)?.parentId).toBe(editor.getCurrentPageId())
		expect(editor.getShape(rectId)).toBeDefined()
	})
})

describe('Undoing a double-click fit to content', () => {
	let frameId: TLShapeId
	let boxId: TLShapeId

	beforeEach(() => {
		boxId = createRect({ pos: [300, 300], size: [100, 100] })
		// Drawn with the tool so the frame's creation is a marked undo step the fit could leak into
		frameId = dragCreateFrame({ down: [100, 100], move: [600, 600], up: [600, 600] })
		expect(editor.getShape(boxId)).toMatchObject({ parentId: frameId, x: 200, y: 200 })
	})

	it('undoes a corner double-click as its own step', () => {
		const frameBefore = editor.getShape(frameId)!
		const boxBefore = editor.getShape(boxId)!

		editor.doubleClick(100, 100, { target: 'selection', handle: 'top_left' })
		const frameAfter = editor.getShape(frameId)!
		const boxAfter = editor.getShape(boxId)!
		expect(frameAfter).toMatchObject({ x: 290, y: 290, props: { w: 120, h: 120 } })
		expect(boxAfter).toMatchObject({ x: 10, y: 10 })

		// The first undo unfits the frame rather than deleting it
		editor.undo()
		expect(editor.getShape(frameId)).toEqual(frameBefore)
		expect(editor.getShape(boxId)).toEqual(boxBefore)

		editor.redo()
		expect(editor.getShape(frameId)).toEqual(frameAfter)
		expect(editor.getShape(boxId)).toEqual(boxAfter)
		editor.undo()

		editor.undo()
		expect(editor.getShape(frameId)).toBeUndefined()
		expect(editor.getShape(boxId)).toMatchObject({
			parentId: editor.getCurrentPageId(),
			x: 300,
			y: 300,
		})
	})

	it('undoes an edge double-click as its own step, children included', () => {
		const frameBefore = editor.getShape(frameId)!
		const boxBefore = editor.getShape(boxId)!

		editor.doubleClick(600, 350, { target: 'selection', handle: 'right' })
		const frameAfter = editor.getShape(frameId)!
		const boxAfter = editor.getShape(boxId)!
		expect(frameAfter).toMatchObject({ x: 290, y: 100, props: { w: 120, h: 500 } })
		expect(boxAfter).toMatchObject({ x: 10, y: 200 })

		// The children are moved before the frame is, but one undo reverts both
		editor.undo()
		expect(editor.getShape(frameId)).toEqual(frameBefore)
		expect(editor.getShape(boxId)).toEqual(boxBefore)

		editor.redo()
		expect(editor.getShape(frameId)).toEqual(frameAfter)
		expect(editor.getShape(boxId)).toEqual(boxAfter)
		editor.undo()

		editor.undo()
		expect(editor.getShape(frameId)).toBeUndefined()
		expect(editor.getShape(boxId)).toMatchObject({
			parentId: editor.getCurrentPageId(),
			x: 300,
			y: 300,
		})
	})
})

describe('frame heading geometry', () => {
	const frameId = createShapeId('frame')

	beforeEach(() => {
		editor.createShape<TLFrameShape>({
			id: frameId,
			type: 'frame',
			x: 0,
			y: 0,
			props: { w: 10000, h: 10000 },
		})
	})

	function getHeadingBounds() {
		const geometry = editor.getShapeGeometry(frameId) as Group2d
		return geometry.children.find((child) => child.isLabel)!.bounds
	}

	it('stops growing past the max heading scale when zoomed out', () => {
		editor.setCamera({ x: 0, y: 0, z: 1 })
		expect(getHeadingBounds().h).toBeCloseTo(24)

		editor.setCamera({ x: 0, y: 0, z: 0.5 })
		expect(getHeadingBounds().h).toBeCloseTo(48)

		editor.setCamera({ x: 0, y: 0, z: 0.1 })
		expect(getHeadingBounds().h).toBeCloseTo(24 * FRAME_HEADING_MAX_SCALE)
		expect(getHeadingBounds().maxY).toBeCloseTo(-4 * FRAME_HEADING_MAX_SCALE)
	})

	it('does not select the frame from empty space above its heading when zoomed out', () => {
		editor.setCamera({ x: 0, y: 0, z: 0.1 })

		// Above the capped heading (~98 page units) but inside the old 1 / z area (~280)
		expect(editor.getShapeAtPoint({ x: 100, y: -200 }, { hitLabels: true })).toBeUndefined()
		expect(editor.getShapeAtPoint({ x: 100, y: -40 }, { hitLabels: true })?.id).toBe(frameId)
	})
})
