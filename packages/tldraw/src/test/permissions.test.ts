import { TLNoteShape, Vec, createShapeId, toRichText } from '@tldraw/editor'
import { defaultOverlayUtils } from '../lib/defaultOverlayUtils'
import { getNoteShapeForAdjacentPosition } from '../lib/shapes/note/noteHelpers'
import {
	canDeletePage,
	canDuplicatePage,
	canUpdatePage,
} from '../lib/ui/components/PageMenu/edit-pages-shared'
import { TestEditor } from './TestEditor'

const id = createShapeId('a')

function setupEditor() {
	const editor = new TestEditor()
	editor.createShapes([{ id, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
	return editor
}

describe('the default tools ask permissions', () => {
	it('does not draw without create-shapes', () => {
		const editor = setupEditor()
		editor.registerPermissionHandler('create-shapes', () => false)
		editor.setCurrentTool('geo')
		editor.pointerDown(300, 300).pointerMove(400, 400).pointerUp()
		expect(editor.getCurrentPageShapeIds().size).toBe(1)
	})

	it("passes the tool's shape type to create-shapes", () => {
		const editor = setupEditor()
		const seen: unknown[] = []
		editor.registerPermissionHandler('create-shapes', (data) => {
			seen.push(data)
			return data?.shapes[0].type !== 'geo'
		})
		editor.setCurrentTool('geo')
		editor.pointerDown(300, 300).pointerMove(400, 400).pointerUp()
		expect(editor.getCurrentPageShapeIds().size).toBe(1)
		expect(seen).toEqual([{ shapes: [{ type: 'geo', props: { geo: 'rectangle' } }] }])

		editor.setCurrentTool('draw')
		editor.pointerDown(300, 300).pointerMove(400, 400).pointerUp()
		expect(editor.getCurrentPageShapeIds().size).toBe(2)
	})

	it('passes the shapes to update-shapes, so a check can allow some of them', () => {
		const editor = setupEditor()
		const other = createShapeId('b')
		editor.createShapes([{ id: other, type: 'geo', x: 200, y: 0, props: { w: 100, h: 100 } }])
		editor.registerPermissionHandler('update-shapes', (data) =>
			data?.shapes.every((shape) => shape.id !== id)
		)
		editor.pointerDown(50, 50, id).pointerMove(150, 150).pointerUp()
		expect(editor.getShape(id)!.x).toBe(0)
		editor.pointerDown(250, 50, other).pointerMove(350, 150).pointerUp()
		expect(editor.getShape(other)!.x).toBe(300)
	})

	it('selects but does not drag, nudge or edit without update-shapes', () => {
		const editor = setupEditor()
		editor.registerPermissionHandler('update-shapes', () => false)
		editor.pointerDown(50, 50, id).pointerMove(150, 150).pointerUp()
		expect(editor.getSelectedShapeIds()).toEqual([id])
		expect(editor.getShape(id)!.x).toBe(0)

		editor.keyDown('ArrowRight').keyUp('ArrowRight')
		expect(editor.getShape(id)!.x).toBe(0)

		expect(editor.canEditShape(id)).toBe(false)
	})

	it('does not run double click handlers without update-shapes', () => {
		const editor = setupEditor()
		editor.registerPermissionHandler('update-shapes', () => false)
		editor.doubleClick(50, 50, id, { altKey: true })
		expect(editor.getShape(id)!.props).toMatchObject({ geo: 'rectangle' })

		const frameId = createShapeId('frame')
		editor.createShapes([
			{ id: frameId, type: 'frame', x: 200, y: 0, props: { w: 800, h: 600 } },
			{ type: 'geo', parentId: frameId, x: 300, y: 200, props: { w: 100, h: 100 } },
		])
		editor.select(frameId)
		editor.doubleClick(1000, 300, { target: 'selection', handle: 'right' })
		expect(editor.getShape(frameId)!.props).toMatchObject({ w: 800, h: 600 })
	})

	it('does not move an arrow label without update-shapes', () => {
		const editor = setupEditor()
		const arrowId = createShapeId('arrow')
		editor.createShapes([
			{
				id: arrowId,
				type: 'arrow',
				x: 100,
				y: 300,
				props: { richText: toRichText('label'), start: { x: 0, y: 0 }, end: { x: 200, y: 0 } },
			},
		])
		editor.registerPermissionHandler('update-shapes', () => false)
		const before = editor.getShape(arrowId)!.props
		const shape = editor.getShape(arrowId)!
		editor.pointerDown(200, 300, { target: 'shape', shape }).pointerMove(220, 320)
		editor.expectToBeIn('select.pointing_arrow_label')
		editor.pointerMove(260, 300).pointerUp()
		expect(editor.getShape(arrowId)!.props).toEqual(before)
	})

	it('does not replace external content without update-shapes', async () => {
		const editor = setupEditor()
		const handler = vi.fn()
		editor.registerExternalContentHandler('text', handler)
		editor.registerPermissionHandler('update-shapes', () => false)
		await editor.replaceExternalContent({ type: 'text', text: 'hi' })
		expect(handler).not.toHaveBeenCalled()
	})

	it('does not erase without delete-shapes', () => {
		const editor = setupEditor()
		editor.registerPermissionHandler('delete-shapes', () => false)
		editor.setCurrentTool('eraser')
		editor.pointerDown(0, 50).pointerUp()
		expect(editor.getShape(id)).toBeDefined()
	})

	it('erases only the shapes that delete-shapes allows', () => {
		const editor = setupEditor()
		const other = createShapeId('b')
		editor.createShapes([{ id: other, type: 'geo', x: 200, y: 0, props: { w: 100, h: 100 } }])
		editor.registerPermissionHandler('delete-shapes', (data) =>
			data?.shapes.every((shape) => shape.id !== id)
		)
		editor.setCurrentTool('eraser')
		editor.pointerDown(0, 50).pointerUp()
		editor.pointerDown(200, 50).pointerUp()
		expect([!!editor.getShape(id), !!editor.getShape(other)]).toEqual([true, false])
	})

	it('does not erase with an accel-click in the draw tool without delete-shapes', () => {
		const editor = setupEditor()
		editor.registerPermissionHandler('delete-shapes', () => false)
		editor.setCurrentTool('draw')
		editor
			.pointerDown(0, 50, undefined, { ctrlKey: true })
			.pointerUp(0, 50, undefined, { ctrlKey: true })
		expect(editor.getShape(id)).toBeDefined()
	})

	it('does not take external content without create-shapes', async () => {
		const editor = setupEditor()
		editor.registerPermissionHandler('create-shapes', () => false)
		await editor.putExternalContent({ type: 'text', text: 'hello' })
		expect(editor.getCurrentPageShapeIds().size).toBe(1)
	})
})

describe('the page checks that the page menu and the command palette share', () => {
	it('follow the page and shape permissions', () => {
		const editor = new TestEditor()
		const pageId = editor.getCurrentPageId()
		editor.createPage({ name: 'Second' })
		editor.createShapes([{ id, type: 'geo', x: 0, y: 0 }])
		const check = () => [
			canDuplicatePage(editor, pageId),
			canUpdatePage(editor, pageId),
			canDeletePage(editor, pageId),
		]
		expect(check()).toEqual([true, true, true])

		editor.registerPermissionHandler('delete-shapes', () => false)
		editor.registerPermissionHandler('create-shapes', () => false)
		expect(check()).toEqual([false, true, false])

		const remove = editor.registerPermissionHandler('update-pages', () => false)
		editor.registerPermissionHandler('delete-pages', () => false)
		expect(check()).toEqual([false, false, false])
		remove()
		expect(canUpdatePage(editor, pageId)).toBe(true)
	})
})

describe('a throwing permission handler', () => {
	it('rejects, and logs once per handler', () => {
		const editor = setupEditor()
		const error = vi.spyOn(console, 'error').mockImplementation(() => {})
		editor.registerPermissionHandler('update-shapes', () => {
			throw new Error('boom')
		})
		expect(editor.can('update-shapes')).toBe(false)
		expect(editor.can('update-shapes')).toBe(false)
		expect(error).toHaveBeenCalledTimes(1)
		error.mockRestore()
	})
})

describe('actions that touch descendants', () => {
	it('does not alt-drag a copy without create-shapes', () => {
		const editor = setupEditor()
		editor.registerPermissionHandler('create-shapes', () => false)
		editor.pointerDown(50, 50, id).pointerMove(60, 60, { altKey: true })
		editor.pointerMove(150, 150, { altKey: true }).pointerUp()
		expect(editor.getCurrentPageShapeIds().size).toBe(1)
	})

	it("does not alt-drag a copy of a group whose child can't be created", () => {
		const editor = setupEditor()
		const other = createShapeId('b')
		editor.createShapes([{ id: other, type: 'geo', x: 200, y: 0, props: { w: 100, h: 100 } }])
		editor.groupShapes([id, other])
		const groupId = editor.getOnlySelectedShape()!.id
		editor.registerPermissionHandler(
			'create-shapes',
			(data) => !data?.shapes.some((s) => 'id' in s && s.id === id)
		)
		editor.pointerDown(50, 50, groupId).pointerMove(60, 60, { altKey: true })
		editor.pointerMove(150, 150, { altKey: true }).pointerUp()
		expect(editor.getCurrentPageShapeIds().size).toBe(3)
	})
})

describe('permission checks that match what the operation changes', () => {
	function setupGroup() {
		const editor = setupEditor()
		const other = createShapeId('b')
		editor.createShapes([{ id: other, type: 'geo', x: 200, y: 0, props: { w: 100, h: 100 } }])
		editor.groupShapes([id, other])
		editor.selectNone()
		editor.registerPermissionHandler(
			'delete-shapes',
			(data) => !data?.shapes.some((s) => s.id === id)
		)
		return { editor, other }
	}

	it("does not erase a group by clicking a child when another child can't be deleted", () => {
		const { editor, other } = setupGroup()
		editor.setCurrentTool('eraser')
		editor.pointerDown(200, 50).pointerUp()
		expect([!!editor.getShape(id), !!editor.getShape(other)]).toEqual([true, true])
	})

	it("does not erase a group by scribbling over a child when another child can't be deleted", () => {
		const { editor, other } = setupGroup()
		editor.setCurrentTool('eraser')
		editor.pointerDown(400, 50).pointerMove(250, 50).pointerMove(150, 50).pointerUp()
		expect([!!editor.getShape(id), !!editor.getShape(other)]).toEqual([true, true])
	})

	it('does not clone a note from its handle without create-shapes', () => {
		const editor = new TestEditor()
		editor.createShape({ type: 'note', x: 1000, y: 1000 })
		const shape = editor.getLastCreatedShape()!
		editor.registerPermissionHandler('create-shapes', () => false)
		const handle = editor.getShapeHandles(shape.id)![1]
		editor.select(shape.id)
		editor.pointerDown(handle.x, handle.y, { target: 'handle', shape, handle }).pointerUp()
		editor.pointerDown(handle.x, handle.y, { target: 'handle', shape, handle })
		editor.pointerMove(handle.x + 30, handle.y + 30).pointerUp()
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
	})

	it("does not resize a group whose child can't be updated", () => {
		const editor = setupEditor()
		const other = createShapeId('b')
		editor.createShapes([{ id: other, type: 'geo', x: 200, y: 0, props: { w: 100, h: 100 } }])
		editor.groupShapes([id, other])
		editor.registerPermissionHandler('update-shapes', (data) =>
			data?.shapes.every((s) => s.id !== id)
		)
		editor
			.pointerDown(300, 100, { target: 'selection', handle: 'bottom_right' })
			.pointerMove(400, 200)
			.pointerUp()
		expect(editor.getShape(id)!.props).toMatchObject({ w: 100, h: 100 })
	})

	it("hides the resize handles of a group whose child can't be updated", () => {
		const editor = new TestEditor({ overlayUtils: defaultOverlayUtils })
		editor.createShapes([{ id, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }])
		const other = createShapeId('b')
		editor.createShapes([{ id: other, type: 'geo', x: 200, y: 0, props: { w: 100, h: 100 } }])
		editor.groupShapes([id, other])
		const util = editor.overlays.getOverlayUtil('selection_foreground')
		expect(util.getOverlays().length).toBeGreaterThan(0)
		editor.registerPermissionHandler('update-shapes', (data) =>
			data?.shapes.every((s) => s.id !== id)
		)
		expect(util.getOverlays()).toEqual([])
	})

	it("keeps editing a note on Tab if the next note can't be created", () => {
		const editor = new TestEditor()
		editor.createShape({ type: 'note', x: 0, y: 0 })
		const note = editor.getLastCreatedShape<TLNoteShape>()!
		editor.select(note.id)
		editor.setEditingShape(note.id)
		editor.setCurrentTool('select.editing_shape', { target: 'shape', shape: note })
		editor.registerPermissionHandler('create-shapes', () => false)
		const newNote = getNoteShapeForAdjacentPosition(editor, {
			shape: note,
			center: new Vec(400, 100),
			pageRotation: 0,
			noteWidth: 200,
			noteHeight: 200,
		})
		expect(newNote).toBeUndefined()
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
		expect(editor.getEditingShapeId()).toBe(note.id)
	})

	it("stops erasing at a frame that can't be erased, the same as one that can", () => {
		const editor = new TestEditor()
		const frameId = createShapeId('frame')
		const behind = createShapeId('behind')
		const above = createShapeId('above')
		editor.createShapes([
			{ id: behind, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } },
			{ id: frameId, type: 'frame', x: 0, y: 0, props: { w: 100, h: 100 } },
			{ id: above, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } },
		])
		editor.reparentShapes([above], editor.getCurrentPageId())
		editor.bringToFront([above])
		editor.registerPermissionHandler(
			'delete-shapes',
			(data) => !data?.shapes.some((s) => s.id === frameId)
		)
		editor.setCurrentTool('eraser')
		editor.pointerDown(0, 50).pointerUp()
		expect([
			!!editor.getShape(above),
			!!editor.getShape(frameId),
			!!editor.getShape(behind),
		]).toEqual([false, true, true])
	})

	it.each([
		['the text tool', (editor: TestEditor) => editor.setCurrentTool('text').click(300, 300)],
		['a double click on the canvas', (editor: TestEditor) => editor.doubleClick(300, 300)],
	])("doesn't leave an empty text shape after %s without update-shapes", (_, act) => {
		const editor = setupEditor()
		editor.registerPermissionHandler('update-shapes', (data) =>
			data?.shapes.every((s) => s.type !== 'text')
		)
		act(editor)
		expect(editor.getCurrentPageShapes().map((s) => s.type)).toEqual(['geo'])
	})

	it('does not crop without update-shapes', () => {
		const editor = new TestEditor()
		const imageId = createShapeId('image')
		editor.createShapes([{ id: imageId, type: 'image', props: { w: 100, h: 100 } }])
		expect(editor.canCropShape(imageId)).toBe(true)
		editor.registerPermissionHandler('update-shapes', () => false)
		expect(editor.canCropShape(imageId)).toBe(false)
		editor.select(imageId).keyDown('Enter').keyUp('Enter')
		expect(editor.getCroppingShapeId()).toBe(null)
	})
})
