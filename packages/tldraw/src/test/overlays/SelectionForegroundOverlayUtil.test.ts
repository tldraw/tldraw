import { Vec, createShapeId } from '@tldraw/editor'
import { vi } from 'vitest'
import { defaultOverlayUtils } from '../../lib/defaultOverlayUtils'
import { SelectionForegroundOverlayUtil } from '../../lib/overlays/SelectionForegroundOverlayUtil'
import { TestEditor } from '../TestEditor'

let editor: TestEditor

const ids = {
	box1: createShapeId('box1'),
	image1: createShapeId('image1'),
	note1: createShapeId('note1'),
	note2: createShapeId('note2'),
	text1: createShapeId('text1'),
}

beforeEach(() => {
	editor = new TestEditor({ overlayUtils: defaultOverlayUtils })
})

describe('SelectionForegroundOverlayUtil', () => {
	describe('isActive', () => {
		it('returns false when nothing is selected', () => {
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			expect(util.isActive()).toBe(false)
		})

		it('returns true in select.idle with a selected shape', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			expect(util.isActive()).toBe(true)
		})

		it('remains active while pointing at a crop handle', () => {
			editor
				.createShape({ id: ids.image1, type: 'image', props: { w: 100, h: 100 } })
				.select(ids.image1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			editor.setCroppingShape(ids.image1).setCurrentTool('select.crop.idle')
			editor.expectToBeIn('select.crop.idle')
			expect(util.isActive()).toBe(true)
			editor.pointerDownOnHandle('top_left').expectToBeIn('select.crop.pointing_crop_handle')
			expect(util.isActive()).toBe(true)
			editor.pointerUp().cancel()
			editor.expectToBeIn('select.idle')
			expect(editor.getCroppingShapeId()).toBeNull()
		})
	})

	describe('getOverlays', () => {
		it('returns empty array when nothing is selected', () => {
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			expect(util.getOverlays()).toEqual([])
		})

		it('includes resize corner handles for a resizable shape', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const overlays = util.getOverlays()
			expect(
				overlays
					.filter((o) => o.props.overlayType === 'resize_handle' && o.props.handle.includes('_'))
					.map((o) => o.props.handle)
					.sort()
			).toEqual(['bottom_left', 'bottom_right', 'top_left', 'top_right'])
		})

		it('includes resize edge handles', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect(idsSet.has('selection_fg:top')).toBe(true)
			expect(idsSet.has('selection_fg:right')).toBe(true)
			expect(idsSet.has('selection_fg:bottom')).toBe(true)
			expect(idsSet.has('selection_fg:left')).toBe(true)
		})

		it('includes rotate corner handles for non-coarse pointer', () => {
			editor.updateInstanceState({ isCoarsePointer: false })
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect(idsSet.has('selection_fg:top_left_rotate')).toBe(true)
			expect(idsSet.has('selection_fg:top_right_rotate')).toBe(true)
			expect(idsSet.has('selection_fg:bottom_left_rotate')).toBe(true)
			expect(idsSet.has('selection_fg:bottom_right_rotate')).toBe(true)
		})

		it.each(['top_left', 'top', 'top_left_rotate'] as const)(
			'keeps selection foreground overlays visible while pointing the %s handle',
			(handle) => {
				editor.updateInstanceState({ isCoarsePointer: false })
				editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
				editor.select(ids.box1)
				editor.pointerDown(0, 0, { target: 'selection', handle })

				const overlays = editor.overlays.getCurrentOverlays()
				const idsSet = new Set(overlays.map((o) => o.id))
				expect(idsSet.has('selection_fg:top_left')).toBe(true)
				expect(idsSet.has('selection_fg:top')).toBe(true)
				expect(idsSet.has('selection_fg:top_left_rotate')).toBe(true)
			}
		)

		it('includes mobile rotate handle for coarse pointer', () => {
			editor.updateInstanceState({ isCoarsePointer: true })
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 60, h: 60 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect(idsSet.has('selection_fg:mobile_rotate')).toBe(true)
		})

		it('hides alternate corners when selection is tiny', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 10, h: 20 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			// top_left present
			expect(idsSet.has('selection_fg:top_left')).toBe(true)
			// alternate corners hidden
			expect(idsSet.has('selection_fg:top_right')).toBe(false)
			expect(idsSet.has('selection_fg:bottom_left')).toBe(false)
			// bottom_right still present when only one axis is tiny
			expect(idsSet.has('selection_fg:bottom_right')).toBe(true)
		})

		it('shows only one handle when selection is tiny in both axes', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 10, h: 10 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect(idsSet.has('selection_fg:top_left')).toBe(true)
			expect(idsSet.has('selection_fg:bottom_right')).toBe(false)
			expect(idsSet.has('selection_fg:top_right')).toBe(false)
			expect(idsSet.has('selection_fg:bottom_left')).toBe(false)
		})

		it('hides rotate handles when shape hides them', () => {
			editor.createShapes([{ id: ids.box1, type: 'line', x: 0, y: 0 }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			editor
				.createShape({ id: ids.image1, type: 'image', props: { w: 100, h: 100 } })
				.select(ids.image1)
			expect(util.getOverlays().some((o) => o.props.overlayType === 'rotate_handle')).toBe(true)
			editor.select(ids.box1)
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect([...idsSet].some((id) => id.includes('rotate'))).toBe(false)
		})

		it('hides resize handles when shape hides them', () => {
			editor.createShapes([{ id: ids.box1, type: 'line', x: 0, y: 0 }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			editor
				.createShape({ id: ids.image1, type: 'image', props: { w: 100, h: 100 } })
				.select(ids.image1)
			expect(util.getOverlays().some((o) => o.props.overlayType === 'resize_handle')).toBe(true)
			editor.select(ids.box1)
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect(
				[...idsSet].some(
					(id) =>
						id === 'selection_fg:top_left' ||
						id === 'selection_fg:top_right' ||
						id === 'selection_fg:bottom_left' ||
						id === 'selection_fg:bottom_right' ||
						id === 'selection_fg:top' ||
						id === 'selection_fg:right' ||
						id === 'selection_fg:bottom' ||
						id === 'selection_fg:left'
				)
			).toBe(false)
		})

		it('renders crop marks instead of square resize handles in image crop mode', () => {
			editor
				.createShape({ id: ids.image1, type: 'image', props: { w: 100, h: 100 } })
				.select(ids.image1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			editor.setCroppingShape(ids.image1).setCurrentTool('select.crop.idle')
			const ctx = {
				save: vi.fn(),
				restore: vi.fn(),
				translate: vi.fn(),
				rotate: vi.fn(),
				strokeRect: vi.fn(),
				fillRect: vi.fn(),
				beginPath: vi.fn(),
				moveTo: vi.fn(),
				lineTo: vi.fn(),
				stroke: vi.fn(),
			} as unknown as CanvasRenderingContext2D
			util.render(ctx, util.getOverlays())
			expect(ctx.moveTo).toHaveBeenCalledTimes(8)
			expect(ctx.lineTo).toHaveBeenCalledTimes(12)
			expect(ctx.fillRect).not.toHaveBeenCalled()
		})

		it('hides crop edge targets when alternate crop handles are hidden', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 36, h: 36 } }])
			editor.select(ids.box1)
			editor.updateCurrentPageState({ croppingShapeId: ids.box1 })
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const idsSet = new Set(util.getOverlays().map((o) => o.id))

			expect(idsSet.has('selection_fg:top')).toBe(false)
			expect(idsSet.has('selection_fg:right')).toBe(false)
			expect(idsSet.has('selection_fg:bottom')).toBe(false)
			expect(idsSet.has('selection_fg:left')).toBe(false)
			expect(idsSet.has('selection_fg:top_left')).toBe(true)
			expect(idsSet.has('selection_fg:bottom_right')).toBe(true)
		})

		it('keeps resize handles while pressing a resize edge', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			editor.pointerDownOnHandle('top')
			expect(editor.getPath()).toBe('select.pointing_resize_handle')

			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect(idsSet.has('selection_fg:top_left')).toBe(true)
			expect(idsSet.has('selection_fg:top_right')).toBe(true)
			expect(idsSet.has('selection_fg:bottom_left')).toBe(true)
			expect(idsSet.has('selection_fg:bottom_right')).toBe(true)

			// Once an actual resize begins, the handles hide
			editor.pointerMoveBy(0, -30)
			expect(editor.getPath()).toBe('select.resizing')
			expect(util.getOverlays()).toEqual([])
		})

		it('keeps resize handles while pressing a rotate handle', () => {
			editor.updateInstanceState({ isCoarsePointer: false })
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			editor.pointerDownOnHandle('top_left_rotate')
			expect(editor.getPath()).toBe('select.pointing_rotate_handle')

			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			expect(util.isActive()).toBe(true)
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect(idsSet.has('selection_fg:top_left')).toBe(true)
			expect(idsSet.has('selection_fg:top_right')).toBe(true)
			expect(idsSet.has('selection_fg:bottom_left')).toBe(true)
			expect(idsSet.has('selection_fg:bottom_right')).toBe(true)

			// Once an actual rotation begins, the selection foreground hides
			editor.pointerMoveBy(-30, -30)
			expect(editor.getPath()).toBe('select.rotating')
			expect(util.isActive()).toBe(false)
		})

		it('hides edge handles on coarse pointer', () => {
			editor.updateInstanceState({ isCoarsePointer: true })
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const idsSet = new Set(util.getOverlays().map((o) => o.id))
			expect(idsSet.has('selection_fg:top_left')).toBe(true)
			expect(idsSet.has('selection_fg:top')).toBe(false)
			expect(idsSet.has('selection_fg:right')).toBe(false)
			expect(idsSet.has('selection_fg:bottom')).toBe(false)
			expect(idsSet.has('selection_fg:left')).toBe(false)
		})
	})

	describe('getGeometry', () => {
		function selectBox() {
			editor.createShape({ id: ids.box1, type: 'geo', props: { w: 100, h: 100 } }).select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			return (handle: string) =>
				util.getGeometry(util.getOverlays().find((o) => o.props.handle === handle)!)!
		}

		it('returns a geometry for handles', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const overlays = util.getOverlays()
			expect(overlays.map((o) => o.props.handle).sort()).toEqual([
				'bottom',
				'bottom_left',
				'bottom_left_rotate',
				'bottom_right',
				'bottom_right_rotate',
				'left',
				'right',
				'top',
				'top_left',
				'top_left_rotate',
				'top_right',
				'top_right_rotate',
			])
			for (const overlay of overlays) expect(util.getGeometry(overlay)).not.toBeNull()
		})

		it('desktop rotation target includes its outer corner and excludes points past it', () => {
			editor.updateInstanceState({ isCoarsePointer: false })
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const rot = util.getOverlays().find((o) => o.id === 'selection_fg:top_left_rotate')!
			const geom = util.getGeometry(rot)!
			expect(geom.hitTestPoint(new Vec(-7, -7))).toBe(true)
			expect(geom.hitTestPoint(new Vec(-14, -14))).toBe(true)
			expect(geom.hitTestPoint(new Vec(-16, -16))).toBe(false)
		})

		it('mobile rotation target includes the near edge and excludes points past it', () => {
			editor.updateInstanceState({ isCoarsePointer: true })
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 60, h: 60 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const mob = util.getOverlays().find((o) => o.id === 'selection_fg:mobile_rotate')!
			const geom = util.getGeometry(mob)!
			expect(geom.hitTestPoint(new Vec(30, -16))).toBe(true)
			expect(geom.hitTestPoint(new Vec(49, -16))).toBe(true)
			expect(geom.hitTestPoint(new Vec(51, -16))).toBe(false)
		})

		it('transforms geometry to page space with selection rotation', () => {
			const getGeometry = selectBox()
			editor.rotateSelection(Math.PI / 2)
			const geometry = getGeometry('top_right')
			expect(geometry.hitTestPoint(new Vec(100, 100))).toBe(true)
			expect(geometry.hitTestPoint(new Vec(100, 0))).toBe(false)
			expect(geometry.hitTestPoint(new Vec(200, 0))).toBe(false)
		})

		it('accounts for expanded selection outline', () => {
			const getGeometry = selectBox()
			const expansion = vi
				.spyOn(editor.getShapeUtil('geo'), 'expandSelectionOutlinePx')
				.mockReturnValue(20)
			try {
				const geometry = getGeometry('top')
				expect(geometry.hitTestPoint(new Vec(50, -20))).toBe(true)
				expect(geometry.hitTestPoint(new Vec(50, 0))).toBe(false)
			} finally {
				expansion.mockRestore()
			}
		})

		it('scales hit areas with zoom level', () => {
			const getGeometry = selectBox()
			const width = getGeometry('top_left').getBounds().width
			expect(width).toBeGreaterThan(0)
			editor.setCamera({ x: 0, y: 0, z: 2 })
			expect(getGeometry('top_left').getBounds().width * 2).toBeCloseTo(width)
		})

		it('enlarges hit areas for coarse pointer', () => {
			const getGeometry = selectBox()
			const point = new Vec(12, 0)
			expect(getGeometry('top_left').hitTestPoint(point)).toBe(false)
			editor.updateInstanceState({ isCoarsePointer: true })
			expect(getGeometry('top_left').hitTestPoint(point)).toBe(true)
		})
	})

	describe('render', () => {
		it('renders the selection box while brushing over multiple notes', () => {
			editor.createShapes([
				{ id: ids.note1, type: 'note', x: 200, y: 180 },
				{ id: ids.note2, type: 'note', x: 460, y: 180 },
			])

			editor.pointerDown(120, 120)
			editor.pointerMove(710, 450)

			expect(editor.getPath()).toBe('select.brushing')
			expect(editor.getSelectedShapeIds()).toHaveLength(2)

			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const ctx = {
				save: vi.fn(),
				restore: vi.fn(),
				rotate: vi.fn(),
				strokeRect: vi.fn(),
				translate: vi.fn(),
			} as unknown as CanvasRenderingContext2D

			expect(util.isActive()).toBe(true)
			util.render(ctx, [])

			expect(ctx.strokeRect).toHaveBeenCalledWith(0, 0, 460, 200)
		})
	})

	describe('getCursor', () => {
		it('returns correct cursors for handle types', () => {
			editor.createShapes([{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
			editor.select(ids.box1)
			const util =
				editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
			const tl = util.getOverlays().find((o) => o.id === 'selection_fg:top_left')!
			expect(util.getCursor(tl)).toBe('nwse-resize')
			const top = util.getOverlays().find((o) => o.id === 'selection_fg:top')!
			expect(util.getCursor(top)).toBe('ns-resize')
		})

		it('preserves selection rotation in cursor when pressing a handle on a rotated multi-selection', () => {
			editor.createShapes([
				{ id: ids.box1, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } },
				{ id: ids.image1, type: 'geo', x: 200, y: 0, props: { w: 100, h: 100 } },
			])
			editor.select(ids.box1, ids.image1)
			editor.rotateSelection(Math.PI / 4)

			// Hover the top-left resize handle — cursor should reflect selection rotation
			const p = editor.getSelectionHandlePagePoint('top_left')
			editor.pointerMove(p.x, p.y)
			const hoverRotation = editor.getInstanceState().cursor.rotation
			expect(hoverRotation).toBeCloseTo(editor.getSelectionRotation())

			// Press — cursor rotation should still match the selection rotation
			editor.pointerDown(p.x, p.y)
			const pressRotation = editor.getInstanceState().cursor.rotation
			expect(pressRotation).toBeCloseTo(editor.getSelectionRotation())
		})
	})
})
it('returns empty array for a locked shape', () => {
	editor.createShapes([
		{
			id: ids.box1,
			type: 'geo',
			x: 0,
			y: 0,
			isLocked: true,
			props: { w: 100, h: 100 } as any,
		} as any,
	])
	editor.select(ids.box1)
	const util =
		editor.overlays.getOverlayUtil<SelectionForegroundOverlayUtil>('selection_foreground')
	expect(util.getOverlays()).toEqual([])
})
