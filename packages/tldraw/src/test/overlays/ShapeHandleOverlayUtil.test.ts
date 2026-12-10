import { Circle2d, createShapeId } from '@tldraw/editor'
import { defaultOverlayUtils } from '../../lib/defaultOverlayUtils'
import { ShapeHandleOverlayUtil } from '../../lib/overlays/ShapeHandleOverlayUtil'
import { TestEditor } from '../TestEditor'

let editor: TestEditor

const ids = {
	line1: createShapeId('line1'),
	arrow1: createShapeId('arrow1'),
	geo1: createShapeId('geo1'),
}

beforeEach(() => {
	editor = new TestEditor({ overlayUtils: defaultOverlayUtils })
})

describe('ShapeHandleOverlayUtil', () => {
	describe('isActive', () => {
		it('returns false when no shape is selected', () => {
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(false)
		})

		it('returns false when in readonly mode', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(true)
			editor.updateInstanceState({ isReadonly: true })
			expect(util.isActive()).toBe(false)
		})

		it('returns false when changing style', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(true)
			editor.updateInstanceState({ isChangingStyle: true })
			expect(util.isActive()).toBe(false)
		})

		it('returns false when selected shape has no handles', () => {
			editor.createShapes([
				{ id: ids.geo1, type: 'geo', x: 100, y: 100, props: { w: 100, h: 100 } },
			])
			editor.select(ids.geo1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(false)
		})

		it('returns true in select.idle with a shape that has handles', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(true)
		})

		it('returns true in select.pointing_handle', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const shape = editor.getShape(ids.line1)!
			const handle = editor.getShapeHandles(shape)![0]
			const pt = editor.getShapePageTransform(shape)!.applyToPoint(handle)
			editor.pointerMove(pt.x, pt.y)
			editor.pointerDown(pt.x, pt.y, { target: 'handle', shape, handle })
			editor.expectToBeIn('select.pointing_handle')
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(true)
			editor.pointerUp()
		})

		it('returns false in select.pointing_shape with a handle shape selected', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 120, y: 120 }])
			const shape = editor.getShape(ids.line1)!
			editor.pointerDown(shape.x + 1, shape.y + 1, { target: 'shape', shape })
			editor.expectToBeIn('select.pointing_shape')
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(false)
			editor.pointerUp()
		})

		it('returns true in select.editing_shape for note shapes', () => {
			editor.createShapes([{ id: ids.geo1, type: 'note', x: 100, y: 100 } as any])
			const shape = editor.getShape(ids.geo1)!
			editor.setEditingShape(shape)
			editor.expectToBeIn('select.editing_shape')
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(true)
		})

		it('hides arrow handles while editing its label', () => {
			editor
				.createShape({ id: ids.arrow1, type: 'arrow', props: { end: { x: 200, y: 0 } } })
				.select(ids.arrow1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.isActive()).toBe(true)
			editor.doubleClick(100, 0, ids.arrow1)
			editor.expectToBeIn('select.editing_shape')
			expect(editor.getEditingShapeId()).toBe(ids.arrow1)
			expect(util.isActive()).toBe(false)
		})
	})

	describe('getOverlays', () => {
		it('returns empty array when no shape is selected', () => {
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			expect(util.getOverlays()).toEqual([])
		})

		it('filters virtual handles that are too close to vertex handles', () => {
			// Use arc arrow which provides a 'virtual' middle handle; make it very short
			editor.createShapes([
				{
					id: ids.line1,
					type: 'arrow',
					x: 0,
					y: 0,
					props: { start: { x: 0, y: 0 }, end: { x: 30, y: 0 } } as any,
				},
			] as any)
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			const overlays = util.getOverlays()
			// Expect no 'virtual' middle handle due to threshold filter
			expect(overlays.map((o) => o.props.handle.id).sort()).toEqual(['end', 'start'])
		})

		it('uses coarse handle radius for filtering when pointer is coarse', () => {
			// Create a line where midpoint is far enough for normal (24px) but inside coarse (40px)
			editor.updateInstanceState({ isCoarsePointer: false })
			editor.createShapes([
				{
					id: ids.line1,
					type: 'arrow',
					x: 0,
					y: 0,
					props: { start: { x: 0, y: 0 }, end: { x: 70, y: 0 } } as any,
				},
			] as any)
			editor.select(ids.line1)
			let overlays = editor.overlays
				.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
				.getOverlays()
			// Virtual present at normal pointer
			expect(overlays.some((o) => o.props.handle.type === 'virtual')).toBe(true)
			// Now coarse pointer: virtual should be filtered
			editor.updateInstanceState({ isCoarsePointer: true })
			overlays = editor.overlays
				.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
				.getOverlays()
			expect(overlays.some((o) => o.props.handle.type === 'virtual')).toBe(false)
		})

		it('sorts vertex handles before other types for hit-test priority', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			const types = util.getOverlays().map((o) => o.props.handle.type)
			expect(types).toEqual(['vertex', 'vertex', 'create'])
		})

		it('returns empty array when shape is hidden', () => {
			const hiddenEditor = new TestEditor({
				overlayUtils: defaultOverlayUtils as any,
				getShapeVisibility: (shape: any) => (shape.type === 'line' ? 'hidden' : 'visible'),
			} as any)
			hiddenEditor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			hiddenEditor.select(ids.line1)
			const util = hiddenEditor.overlays.getOverlayUtil('shape_handle')
			expect(util.getOverlays()).toEqual([])
		})

		it('produces overlay ids that include shape id and handle id', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			const handles = editor.getShapeHandles(ids.line1)!
			expect(handles).toHaveLength(3)
			expect(
				util
					.getOverlays()
					.map((o) => o.id)
					.sort()
			).toEqual(handles.map((h) => `handle:${ids.line1}:${h.id}`).sort())
		})
	})

	describe('getGeometry', () => {
		it('centers the end handle on the rotated and translated arrow endpoint', () => {
			editor.createShapes([
				{
					id: ids.arrow1,
					type: 'arrow',
					x: 50,
					y: 75,
					rotation: Math.PI / 2,
					props: { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
				},
			])
			editor.select(ids.arrow1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			const end = util.getOverlays().find((o) => o.props.handle.id === 'end')!
			const geometry = util.getGeometry(end)!
			expect(geometry).toBeInstanceOf(Circle2d)
			expect(geometry.getBounds().width).toBeCloseTo(2 * editor.options.handleRadius)
			const center = geometry.getBounds().center
			expect(center.x).toBeCloseTo(50)
			expect(center.y).toBeCloseTo(175)
		})

		it('uses coarse handle radius when pointer is coarse', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			const o = util.getOverlays()[0]
			// Normal pointer
			editor.updateInstanceState({ isCoarsePointer: false })
			const g1 = util.getGeometry(o)!.getBounds()
			// Coarse pointer increases radius
			editor.updateInstanceState({ isCoarsePointer: true })
			const g2 = util.getGeometry(o)!.getBounds()
			expect(g2.width).toBeGreaterThan(g1.width)
		})

		it('scales radius inversely with zoom', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			const o = util.getOverlays()[0]
			// Zoom 1
			const camera = editor.getCamera()
			editor.setCamera({ ...camera, z: 1 })
			const d1 = util.getGeometry(o)!.getBounds().width
			// Zoom 2 yields half diameter
			editor.setCamera({ ...editor.getCamera(), z: 2 })
			const d2 = util.getGeometry(o)!.getBounds().width
			expect(d2).toBeCloseTo(d1 / 2)
		})
	})

	describe('getCursor', () => {
		it('returns grab cursor for all handles', () => {
			editor.createShapes([{ id: ids.line1, type: 'line', x: 100, y: 100 }])
			editor.select(ids.line1)
			const util = editor.overlays.getOverlayUtil<ShapeHandleOverlayUtil>('shape_handle')
			const overlays = util.getOverlays()
			expect(overlays.map((o) => o.props.handle.type)).toEqual(['vertex', 'vertex', 'create'])
			for (const overlay of overlays) expect(util.getCursor(overlay)).toBe('grab')
		})
	})
})
