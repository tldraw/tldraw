import { Dialog as RadixDialog } from 'radix-ui'
import { act, type ButtonHTMLAttributes } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
	Box,
	ContainerProvider,
	createShapeId,
	createTLStore,
	defaultBindingUtils,
	defaultShapeTools,
	defaultShapeUtils,
	defaultTools,
	Editor,
	EditorContext,
	LibraryRecordType,
	TldrawUiContextProvider,
	useDialogs,
	useToasts,
	type TLLibraryItemId,
	type TLPointerEventInfo,
	type TLShape,
	type TLUiDialog,
} from 'tldraw'
import { vi } from 'vitest'
import { InMemoryLibrarySource } from '../lib/InMemoryLibrarySource'
import type { TLLibraryItemContent } from '../lib/schema'
import {
	defaultPlaceLibraryItem,
	type LibraryItemPlacer,
	type TLLibraryItemPlacement,
} from './place-item'
import {
	activeLibraryId,
	activeLibraryItemId,
	librariesPanelOpen,
	librariesSearchQuery,
} from './state'
import { useLibraryItemDrag, type LibraryItemDragOptions } from './use-item-drag'
import { useItemMoveDrop } from './use-item-move-drop'
import { useLibraryActions } from './use-library-actions'
import { useLibraryDrop } from './use-library-drop'
import { useLibraryItemActions } from './use-library-item-actions'
import { useSaveSelectionToLibrary } from './use-save-selection-to-library'

const shapes = LibraryRecordType.create({ name: 'Shapes' })
const icons = LibraryRecordType.create({ name: 'Icons' })
const pack = LibraryRecordType.create({ name: 'Pack' })

// Copied from the canvas, so the content is what saving a shape would store.
function makeContent(): TLLibraryItemContent {
	const id = createShapeId()
	editor.run(
		() => editor.createShapes([{ id, type: 'geo', x: 0, y: 0, props: { w: 100, h: 100 } }]),
		{ history: 'ignore' }
	)
	const content = editor.getContentFromCurrentPage([id])!
	editor.run(() => editor.deleteShapes([id]), { history: 'ignore' })
	return { formatVersion: 1, content }
}

async function makeSource() {
	const source = new InMemoryLibrarySource({
		id: 'test',
		initial: { libraries: [shapes, icons, pack], items: [], contents: {} },
	})
	const box = await source.addItem(shapes.id, { name: 'Box', content: makeContent() })
	// The host's rule: the pack takes no items, and its own can't be renamed.
	for (const permission of ['create-library-items', 'update-library-items'] as const) {
		editor.registerPermissionHandler(
			permission,
			(data) => !data || data.items.every((item) => item.libraryId !== pack.id)
		)
	}
	return { source, box }
}

let container: HTMLDivElement
let root: Root
let editor: Editor

beforeAll(() => {
	;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
	Element.prototype.setPointerCapture ??= () => {}
	Element.prototype.releasePointerCapture ??= () => {}
	URL.createObjectURL ??= () => 'blob:thumbnail'
	URL.revokeObjectURL ??= () => {}
})

beforeEach(() => {
	container = document.createElement('div')
	document.body.appendChild(container)
	root = createRoot(container)
	editor = new Editor({
		shapeUtils: defaultShapeUtils,
		bindingUtils: defaultBindingUtils,
		tools: [...defaultTools, ...defaultShapeTools],
		store: createTLStore({ shapeUtils: defaultShapeUtils, bindingUtils: defaultBindingUtils }),
		getContainer: () => container,
		initialState: 'select',
	})
})

afterEach(() => {
	act(() => root.unmount())
	editor.dispose()
	container.remove()
})

/** Renders `useHook` inside the editor's UI and returns a getter for its latest result. */
function renderHook<T>(
	useHook: () => T,
	children?: (value: T) => React.ReactNode,
	{ forceMobile = false } = {}
) {
	const result: { current?: T } = {}
	function Probe() {
		result.current = useHook()
		return children ? children(result.current) : null
	}
	act(() => {
		root.render(
			<ContainerProvider container={container}>
				<EditorContext.Provider value={editor}>
					<TldrawUiContextProvider forceMobile={forceMobile}>
						<Probe />
					</TldrawUiContextProvider>
				</EditorContext.Provider>
			</ContainerProvider>
		)
	})
	return () => result.current as T
}

function pointer(type: string, x: number, y: number) {
	return new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 })
}

async function flush() {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0))
	})
}

/** Renders a dialog an action opened, and returns its text. */
function renderDialog(dialog: TLUiDialog) {
	const Dialog = dialog.component
	renderHook(
		() => null,
		() => (
			<RadixDialog.Root open>
				<Dialog onClose={() => {}} />
			</RadixDialog.Root>
		)
	)
	return container.textContent
}

describe('useLibraryItemDrag', () => {
	function renderTile(
		source: InMemoryLibrarySource,
		itemId: TLLibraryItemId,
		options = {},
		{ forceMobile = false } = {}
	) {
		renderHook(
			() => useLibraryItemDrag(source, options as LibraryItemDragOptions),
			(getItemProps) => (
				<div className="region">
					<button
						className="tile"
						{...(getItemProps(itemId) as ButtonHTMLAttributes<HTMLButtonElement>)}
					/>
				</div>
			),
			{ forceMobile }
		)
		const tile = container.querySelector<HTMLButtonElement>('.tile')!
		const region = container.querySelector<HTMLDivElement>('.region')!
		tile.getBoundingClientRect = () => new DOMRect(0, 0, 50, 50)
		region.getBoundingClientRect = () => new DOMRect(0, 0, 300, 300)
		return tile
	}

	it('places the item in the viewport on a click, selected', async () => {
		const { source, box } = await makeSource()
		editor.updateViewportScreenBounds(new Box(0, 0, 800, 600))
		editor.setCamera({ x: -1200, y: 650, z: 1 })
		const tile = renderTile(source, box.id)
		await act(async () => {
			tile.dispatchEvent(pointer('pointerdown', 10, 10))
			tile.dispatchEvent(pointer('pointerup', 10, 10))
			tile.click()
		})
		await flush()
		const placed = editor.getCurrentPageShapes()
		expect(placed).toHaveLength(1)
		expect(editor.getSelectedShapeIds()).toEqual([placed[0].id])
		const viewport = editor.getViewportPageBounds()
		expect(editor.getShapePageBounds(placed[0].id)!.center).toEqual(viewport.center)
	})

	it('starts a drag once the pointer leaves the tile, outside a panel', async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id)
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 10, 10)))
		await flush()
		await act(async () => tile.dispatchEvent(pointer('pointermove', 100, 100)))
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
		expect(editor.isIn('select.translating')).toBe(true)
	})

	it("doesn't drag the item out on a phone, where a click still places it", async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id, {}, { forceMobile: true })
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 10, 10)))
		await flush()
		await act(async () => tile.dispatchEvent(pointer('pointermove', 400, 400)))
		expect(editor.getCurrentPageShapes()).toHaveLength(0)
		expect(editor.isIn('select.translating')).toBe(false)
		await act(async () => {
			tile.dispatchEvent(pointer('pointerup', 400, 400))
			tile.click()
		})
		await flush()
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
	})

	it('waits for the pointer to leave the region getDragRegion gives', async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id, {
			getDragRegion: (t: HTMLElement) => t.closest('.region'),
		})
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 10, 10)))
		await flush()
		await act(async () => tile.dispatchEvent(pointer('pointermove', 100, 100)))
		expect(editor.getCurrentPageShapes()).toHaveLength(0)
		await act(async () => tile.dispatchEvent(pointer('pointermove', 400, 400)))
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
		expect(editor.isIn('select.translating')).toBe(true)
	})

	it("releases no pointer capture for a press it ignored, like a right-click's", async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id)
		const release = vi.spyOn(tile, 'releasePointerCapture')
		const rightButton = { bubbles: true, clientX: 10, clientY: 10, button: 2 }
		await act(async () => {
			tile.dispatchEvent(new MouseEvent('pointerdown', rightButton))
			tile.dispatchEvent(new MouseEvent('pointerup', rightButton))
		})
		expect(release).not.toHaveBeenCalled()
	})

	it('places on a later synthetic click after a drag ended without a click', async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id)
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 10, 10)))
		await flush()
		await act(async () => {
			tile.dispatchEvent(pointer('pointermove', 100, 100))
			tile.dispatchEvent(pointer('pointerup', 100, 100))
		})
		await flush()
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
		await act(async () => tile.click())
		await flush()
		expect(editor.getCurrentPageShapes()).toHaveLength(2)
	})

	it('swallows the click that ends a drag', async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id)
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 10, 10)))
		await flush()
		await act(async () => {
			tile.dispatchEvent(pointer('pointermove', 100, 100))
			tile.dispatchEvent(pointer('pointerup', 100, 100))
			tile.click()
		})
		await flush()
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
	})

	it('cancels a drag released before it left the region, placing nothing', async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id, {
			getDragRegion: (t: HTMLElement) => t.closest('.region'),
		})
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 10, 10)))
		await flush()
		await act(async () => {
			tile.dispatchEvent(pointer('pointermove', 100, 100))
			tile.dispatchEvent(pointer('pointerup', 100, 100))
			tile.click()
		})
		await flush()
		expect(editor.getCurrentPageShapes()).toHaveLength(0)
		await act(async () => tile.click())
		await flush()
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
	})

	it("loads an item's content once however often it is hovered and pressed", async () => {
		const { source, box } = await makeSource()
		const getItemContent = vi.spyOn(source, 'getItemContent')
		const tile = renderTile(source, box.id)
		await act(async () => {
			tile.dispatchEvent(pointer('pointerover', 10, 10))
			tile.dispatchEvent(pointer('pointerdown', 10, 10))
		})
		await flush()
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 10, 10)))
		expect(getItemContent).toHaveBeenCalledTimes(1)
	})

	it("ignores a second touch's press, move and cancel during a drag", async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id)
		const touch = (type: string, x: number, y: number, pointerId: number) =>
			Object.assign(pointer(type, x, y), { pointerId })
		await act(async () => tile.dispatchEvent(touch('pointerdown', 10, 10, 1)))
		await flush()
		await act(async () => tile.dispatchEvent(touch('pointermove', 100, 100, 1)))
		expect(editor.isIn('select.translating')).toBe(true)
		await act(async () => {
			tile.dispatchEvent(touch('pointerdown', 20, 20, 2))
			tile.dispatchEvent(touch('pointermove', 200, 200, 2))
			tile.dispatchEvent(touch('pointercancel', 200, 200, 2))
		})
		expect(editor.isIn('select.translating')).toBe(true)
		await act(async () => tile.dispatchEvent(touch('pointerup', 100, 100, 1)))
		expect(editor.isIn('select.idle')).toBe(true)
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
	})

	it('starts no drag in an editor that became read-only while the content loaded', async () => {
		const { source, box } = await makeSource()
		const tile = renderTile(source, box.id)
		await act(async () => {
			tile.dispatchEvent(pointer('pointerdown', 10, 10))
			tile.dispatchEvent(pointer('pointermove', 100, 100))
			editor.updateInstanceState({ isReadonly: true })
		})
		await flush()
		expect(editor.getCurrentPageShapes()).toHaveLength(0)
		expect(editor.isIn('select.translating')).toBe(false)
	})

	it('shows a toast when the content of an item being dragged out fails to load', async () => {
		const { source, box } = await makeSource()
		vi.spyOn(source, 'getItemContent').mockRejectedValue(new Error('offline'))
		const hook = renderHook(
			() => ({ toasts: useToasts().toasts, getItemProps: useLibraryItemDrag(source) }),
			({ getItemProps }) => <button className="tile" {...getItemProps(box.id)} />
		)
		const tile = container.querySelector<HTMLButtonElement>('.tile')!
		tile.getBoundingClientRect = () => new DOMRect(0, 0, 50, 50)
		await act(async () => {
			tile.dispatchEvent(pointer('pointerdown', 10, 10))
			tile.dispatchEvent(pointer('pointermove', 100, 100))
		})
		await flush()
		expect(hook().toasts.get()).toMatchObject([{ title: "Couldn't place item" }])
		expect(editor.getCurrentPageShapes()).toHaveLength(0)
		// The click that ends the press doesn't try again, to fail with a second toast.
		await act(async () => {
			tile.dispatchEvent(pointer('pointerup', 100, 100))
			tile.click()
		})
		await flush()
		expect(hook().toasts.get()).toHaveLength(1)
	})
})

describe('useLibraryItemDrag with a placer', () => {
	function renderPlacerTile(source: InMemoryLibrarySource, itemId: TLLibraryItemId) {
		const calls: TLLibraryItemPlacement[] = []
		const placeItem: LibraryItemPlacer = (e, placement) => {
			calls.push(placement)
			return defaultPlaceLibraryItem(e, { ...placement, select: false })
		}
		renderHook(
			() => useLibraryItemDrag(source, { placeItem }),
			(getItemProps) => <button className="tile" {...getItemProps(itemId)} />
		)
		const tile = container.querySelector<HTMLButtonElement>('.tile')!
		tile.getBoundingClientRect = () => new DOMRect(0, 0, 50, 50)
		return { tile, calls }
	}

	it('calls it for a click, with the item, and honours its select', async () => {
		const { source, box } = await makeSource()
		const { tile, calls } = renderPlacerTile(source, box.id)
		await act(async () => tile.click())
		await flush()
		expect(calls).toMatchObject([{ item: { id: box.id }, select: true, via: 'click' }])
		expect(editor.getCurrentPageShapes()).toHaveLength(1)
		expect(editor.getSelectedShapeIds()).toEqual([])
	})

	it('calls it for a drag, and selects what it placed so the drag can move it', async () => {
		const { source, box } = await makeSource()
		const { tile, calls } = renderPlacerTile(source, box.id)
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 10, 10)))
		await flush()
		await act(async () => tile.dispatchEvent(pointer('pointermove', 100, 100)))
		expect(calls).toMatchObject([{ item: { id: box.id }, select: true, via: 'drag' }])
		const placed = editor.getCurrentPageShapes()
		expect(editor.getSelectedShapeIds()).toEqual(placed.map((s) => s.id))
		expect(editor.isIn('select.translating')).toBe(true)
	})
})

describe('useSaveSelectionToLibrary', () => {
	beforeEach(() => {
		editor.toImage = async () => ({ blob: new Blob(), width: 1, height: 1 })
	})

	it('saves the selected shapes to a library', async () => {
		const { source } = await makeSource()
		const id = createShapeId()
		editor.createShapes([
			{ id, type: 'geo', x: 0, y: 0, props: { geo: 'star', w: 10, h: 20 } },
			{ type: 'geo', x: 100, y: 100, props: { geo: 'ellipse' } },
		])
		editor.select(id)
		const save = renderHook(() => useSaveSelectionToLibrary(source))
		act(() => save().saveSelection(icons.id))
		await flush()
		const items = source.getItems(icons.id)
		expect(items).toHaveLength(1)
		const { content } = await source.getItemContent(items[0].id)
		expect(content.rootShapeIds).toEqual([id])
		expect(content.shapes).toMatchObject([
			{ id, type: 'geo', props: { geo: 'star', w: 10, h: 20 } },
		])
	})

	function saveBoxToIcons(source: InMemoryLibrarySource) {
		const id = createShapeId()
		editor.createShapes([{ id, type: 'geo', x: 0, y: 0, props: { w: 10, h: 10 } }])
		editor.select(id)
		const save = renderHook(() => ({
			toasts: useToasts().toasts,
			...useSaveSelectionToLibrary(source),
		}))
		act(() => save().saveSelection(icons.id))
		return save
	}

	it('brings the library and its new item into view with the panel open', async () => {
		const { source } = await makeSource()
		librariesPanelOpen.set(editor, true)
		const save = saveBoxToIcons(source)
		await flush()
		expect(save().toasts.get()).toEqual([])
		expect(activeLibraryId.get(editor)).toBe(icons.id)
		expect(activeLibraryItemId.get(editor)).toBe(source.getItems(icons.id)[0].id)
	})

	it('confirms with a toast while the panel is searching, whose Open clears the search and shows the new item', async () => {
		const { source } = await makeSource()
		librariesPanelOpen.set(editor, true)
		librariesSearchQuery.set(editor, 'circle')
		const save = saveBoxToIcons(source)
		await flush()
		const [toast] = save().toasts.get()
		expect(toast).toMatchObject({ description: 'Added to Icons.' })
		expect(activeLibraryId.get(editor)).toBeNull()
		act(() => toast.actions![0].onClick())
		expect(librariesSearchQuery.get(editor)).toBe('')
		expect(activeLibraryId.get(editor)).toBe(icons.id)
		expect(activeLibraryItemId.get(editor)).toBe(source.getItems(icons.id)[0].id)
	})

	it('does nothing without a selection', async () => {
		const { source } = await makeSource()
		const before = source.getLibraries()
		const create = vi.spyOn(source, 'createLibrary')
		const add = vi.spyOn(source, 'addItem')
		const batch = vi.spyOn(source, 'addItems')
		const save = renderHook(() => useSaveSelectionToLibrary(source))
		act(() => {
			save().saveSelection(icons.id)
			save().saveToNewLibrary()
		})
		await flush()
		expect(create).not.toHaveBeenCalled()
		expect(add).not.toHaveBeenCalled()
		expect(batch).not.toHaveBeenCalled()
		expect(source.getLibraries()).toEqual(before)
	})

	it('deletes the new library again when the selection could not be saved to it', async () => {
		const { source } = await makeSource()
		const before = source.getLibraries()
		const create = vi.spyOn(source, 'createLibrary')
		const remove = vi.spyOn(source, 'deleteLibrary')
		const id = createShapeId()
		editor.createShapes([{ id, type: 'geo', x: 0, y: 0, props: { w: 10, h: 10 } }])
		editor.select(id)
		editor.toImage = async () => {
			throw new Error('export failed')
		}
		const save = renderHook(() => ({
			toasts: useToasts().toasts,
			...useSaveSelectionToLibrary(source),
		}))
		act(() => save().saveToNewLibrary())
		await flush()
		expect(create).toHaveBeenCalledTimes(1)
		const created = await create.mock.results[0].value
		expect(remove).toHaveBeenCalledExactlyOnceWith(created.id)
		expect(source.getLibraries()).toEqual(before)
		expect(save().toasts.get()).toMatchObject([{ title: "Couldn't save to library" }])
	})
})

describe('useLibraryItemActions', () => {
	it('lists the other libraries the user may add to as targets', async () => {
		const { source } = await makeSource()
		const actions = renderHook(() => useLibraryItemActions(source, shapes.id))
		expect(actions().copyTargets.map((t) => t.name)).toEqual(['Icons'])
		expect(actions().moveTargets.map((t) => t.name)).toEqual(['Icons'])
	})

	it('renames with a trimmed name and ignores a blank one', async () => {
		const { source, box } = await makeSource()
		const actions = renderHook(() => useLibraryItemActions(source, shapes.id))
		act(() => actions().rename(box.id, '   '))
		await flush()
		expect(source.getItems(shapes.id)[0].name).toBe('Box')
		act(() => actions().rename(box.id, '  Square '))
		await flush()
		expect(source.getItems(shapes.id)[0].name).toBe('Square')
	})

	it('copies an item as "(Copy)" and moves it under its own name', async () => {
		const { source, box } = await makeSource()
		const actions = renderHook(() => useLibraryItemActions(source, shapes.id))
		act(() => actions().copy(box.id, icons.id))
		await flush()
		expect(source.getItems(icons.id).map((i) => i.name)).toEqual(['Box (Copy)'])
		let movedId: TLLibraryItemId | undefined
		await act(async () => {
			movedId = await actions().move(box.id, icons.id)
		})
		expect(movedId).toBe(box.id)
		expect(source.getItems(shapes.id)).toEqual([])
		expect(
			source
				.getItems(icons.id)
				.map((i) => i.name)
				.sort()
		).toEqual(['Box', 'Box (Copy)'])
	})

	it('deletes only once the dialog is confirmed', async () => {
		const { source, box } = await makeSource()
		const actions = renderHook(() => ({
			dialogs: useDialogs().dialogs,
			...useLibraryItemActions(source, shapes.id),
		}))
		act(() => actions().requestDelete(box.id))
		const dialogs = actions().dialogs.get()
		expect(dialogs).toHaveLength(1)
		expect(source.getItems(shapes.id)).toHaveLength(1)
		renderDialog(dialogs[0])
		const confirm = [...container.querySelectorAll('button')].find(
			(b) => b.textContent === 'Delete'
		)!
		await act(async () => confirm.click())
		await flush()
		expect(source.getItems(shapes.id)).toEqual([])
	})

	it('names a library that is not in the document yet when deleting from it', async () => {
		const kit = LibraryRecordType.create({ name: 'Kit' })
		const source = new InMemoryLibrarySource({
			initial: { libraries: [shapes, kit], items: [], contents: {} },
			shownInDocument: [{ libraryId: shapes.id, placement: 'added' }],
		})
		const bolt = await source.addItem(kit.id, { name: 'Bolt', content: makeContent() })
		expect(source.getLibraries().map((l) => l.id)).toEqual([shapes.id])
		const actions = renderHook(() => ({
			dialogs: useDialogs().dialogs,
			...useLibraryItemActions(source, kit.id),
		}))
		act(() => actions().requestDelete(bolt.id))
		expect(renderDialog(actions().dialogs.get()[0])).toContain('Delete “Bolt” from “Kit”?')
	})
})

describe('useLibraryActions', () => {
	it('asks to delete an empty library without counting its items', async () => {
		const { source } = await makeSource()
		const forEmpty = renderHook(() => ({
			dialogs: useDialogs().dialogs,
			...useLibraryActions(source, icons),
		}))
		act(() => forEmpty().menuActions.onDelete!())
		expect(renderDialog(forEmpty().dialogs.get()[0])).toContain('Delete “Icons”?')

		const forFull = renderHook(() => ({
			dialogs: useDialogs().dialogs,
			...useLibraryActions(source, shapes),
		}))
		act(() => forFull().menuActions.onDelete!())
		expect(renderDialog(forFull().dialogs.get().at(-1)!)).toContain(
			'Delete “Shapes” and its 1 item?'
		)
	})

	it('offers delete for a library inside one added to the document, which stays added', async () => {
		const kit = LibraryRecordType.create({ name: 'Kit' })
		const inner = LibraryRecordType.create({ name: 'Inner', parentId: kit.id })
		const source = new InMemoryLibrarySource({
			initial: { libraries: [kit, inner], items: [], contents: {} },
			shownInDocument: [{ libraryId: kit.id, placement: 'added' }],
		})
		const outer = renderHook(() => useLibraryActions(source, kit))
		expect(outer().menuActions.onDelete).toBeUndefined()
		expect(outer().menuActions.onRemoveFromDocument).toBeDefined()
		const nested = renderHook(() => ({
			dialogs: useDialogs().dialogs,
			...useLibraryActions(source, inner),
		}))
		expect(nested().menuActions.onDelete).toBeDefined()
		expect(nested().menuActions.onRemoveFromDocument).toBeUndefined()
		act(() => nested().menuActions.onDelete!())
		expect(renderDialog(nested().dialogs.get()[0])).toContain('Delete “Inner”?')
		const confirm = [...container.querySelectorAll('button')].find(
			(button) => button.textContent === 'Delete'
		)!
		await act(async () => confirm.click())
		await flush()
		expect(source.getLibraries()).toEqual([kit])
		expect(source.getLibraryPlacement!(kit.id)).toBe('added')
	})

	it("offers no Rename for the user's default library", async () => {
		const stash = LibraryRecordType.create({ name: 'My stash' })
		const other = LibraryRecordType.create({ name: 'Shapes' })
		const source = new InMemoryLibrarySource({
			initial: { libraries: [stash, other], items: [], contents: {} },
			shownInDocument: [
				{ libraryId: stash.id, placement: 'default' },
				{ libraryId: other.id, placement: 'added' },
			],
		})
		const forStash = renderHook(() => useLibraryActions(source, stash))
		const forOther = renderHook(() => useLibraryActions(source, other))
		expect(forStash().menuActions.onRename).toBeUndefined()
		expect(forOther().menuActions.onRename).toBeDefined()
	})

	it('copies a library to an owner as "(Copy)", its items keeping their names', async () => {
		const source = new InMemoryLibrarySource({
			owners: [
				{ id: 'home', name: 'Personal' },
				{ id: 'acme', name: 'Acme workspace' },
			],
		})
		const library = await source.createLibrary('Shapes')
		await source.addItem(library.id, { name: 'Box', content: makeContent() })
		const actions = renderHook(() => useLibraryActions(source, library))
		const copy = actions().menuActions.copy!
		act(() => copy.onSelect('acme'))
		await flush()
		const copied = source.getLibraries().find((l) => l.id !== library.id)!
		expect(copied).toMatchObject({ name: 'Shapes (Copy)', ownerId: 'acme' })
		expect(source.getItems(copied.id).map((i) => i.name)).toEqual(['Box'])
	})
})

describe('useLibraryDrop', () => {
	beforeEach(() => {
		editor.toImage = async () => ({ blob: new Blob(), width: 1, height: 1 })
	})

	function canvasPointer(
		name: 'pointer_down' | 'pointer_move' | 'pointer_up',
		x: number,
		y: number,
		shape: TLShape
	): TLPointerEventInfo {
		return {
			type: 'pointer',
			name,
			target: 'shape',
			shape,
			point: { x, y, z: 0.5 },
			pointerId: 1,
			button: 0,
			isPen: false,
			shiftKey: false,
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			accelKey: false,
		}
	}

	/** A panel listing Icons in a section that covers 0,0 to 200,200 on screen. */
	function renderPanel(source: InMemoryLibrarySource) {
		const rect = () => new DOMRect(0, 0, 200, 200)
		const panel = document.createElement('div')
		panel.getBoundingClientRect = rect
		const list = document.createElement('div')
		list.className = 'tlui-libraries-sections'
		list.getBoundingClientRect = rect
		const section = document.createElement('section')
		section.className = 'tlui-libraries-section'
		section.dataset.libraryId = icons.id
		section.getBoundingClientRect = rect
		list.append(section)
		panel.append(list)
		container.append(panel)
		const getTarget = renderHook(() => useLibraryDrop(source, panel))
		return { getTarget, list, section }
	}

	function addBox() {
		const id = createShapeId()
		editor.createShapes([{ id, type: 'geo', x: 500, y: 500, props: { w: 100, h: 100 } }])
		editor.select(id)
		return editor.getShape(id)!
	}

	function dragTo(shape: TLShape, to: { x: number; y: number }) {
		act(() => {
			editor.dispatch(canvasPointer('pointer_down', 550, 550, shape))
			editor.dispatch(canvasPointer('pointer_move', 400, 400, shape))
			editor.dispatch(canvasPointer('pointer_move', to.x, to.y, shape))
		})
	}

	function drag(shape: TLShape, to: { x: number; y: number }) {
		dragTo(shape, to)
		act(() => {
			editor.dispatch(canvasPointer('pointer_up', to.x, to.y, shape))
		})
	}

	function tick() {
		act(() => {
			editor.emit('tick', 16)
		})
	}

	it('saves shapes released over a library, and puts them back with nothing to redo', async () => {
		const { source } = await makeSource()
		renderPanel(source)
		const box = addBox()
		drag(box, { x: 100, y: 100 })
		await flush()
		expect(source.getItems(icons.id)).toHaveLength(1)
		expect(editor.getShape(box.id)).toMatchObject({ x: 500, y: 500 })
		expect(editor.isIn('select.idle')).toBe(true)
		expect(editor.getCanRedo()).toBe(false)
	})

	it('moves shapes released outside the library as usual', async () => {
		const { source } = await makeSource()
		renderPanel(source)
		const box = addBox()
		drag(box, { x: 300, y: 300 })
		await flush()
		expect(source.getItems(icons.id)).toHaveLength(0)
		expect(editor.getShape(box.id)).toMatchObject({ x: 250, y: 250 })
	})

	it("doesn't save shapes the drag created", async () => {
		const { source } = await makeSource()
		renderPanel(source)
		const box = addBox()
		act(() => {
			editor.setCurrentTool('select.translating', {
				...canvasPointer('pointer_move', 550, 550, box),
				isCreating: true,
			})
			editor.dispatch(canvasPointer('pointer_move', 100, 100, box))
			editor.dispatch(canvasPointer('pointer_up', 100, 100, box))
		})
		await flush()
		expect(source.getItems(icons.id)).toHaveLength(0)
		expect(editor.getShape(box.id)).toBeDefined()
	})

	it('highlights the library under a still pointer, and follows the sections when they move', async () => {
		const { source } = await makeSource()
		const { getTarget, section } = renderPanel(source)
		const box = addBox()
		dragTo(box, { x: 100, y: 100 })
		tick()
		expect(getTarget()).toBe(icons.id)
		section.getBoundingClientRect = () => new DOMRect(0, 150, 200, 50)
		tick()
		expect(getTarget()).toBeUndefined()
	})

	it('scrolls the list while the drag is held near its edge', async () => {
		const { source } = await makeSource()
		const { list } = renderPanel(source)
		let scrollTop = 100
		Object.defineProperty(list, 'scrollTop', {
			get: () => scrollTop,
			set: (value: number) => {
				scrollTop = value
			},
		})
		const box = addBox()
		dragTo(box, { x: 100, y: 100 })
		tick()
		expect(scrollTop).toBe(100)
		act(() => {
			editor.dispatch(canvasPointer('pointer_move', 100, 195, box))
		})
		tick()
		expect(scrollTop).toBeGreaterThan(100)
		act(() => {
			editor.dispatch(canvasPointer('pointer_move', 100, 5, box))
		})
		tick()
		tick()
		expect(scrollTop).toBeLessThan(100)
	})

	it('ignores a palm lifted over a library while a pen moves shapes', async () => {
		const { source } = await makeSource()
		renderPanel(source)
		const box = addBox()
		editor.updateInstanceState({ isPenMode: true })
		const pen = (name: 'pointer_down' | 'pointer_move' | 'pointer_up', x: number, y: number) => ({
			...canvasPointer(name, x, y, box),
			isPen: true,
		})
		act(() => {
			editor.dispatch(pen('pointer_down', 550, 550))
			editor.dispatch(pen('pointer_move', 400, 400))
			editor.dispatch(pen('pointer_move', 100, 100))
			editor.dispatch(canvasPointer('pointer_up', 100, 100, box))
		})
		await flush()
		expect(source.getItems(icons.id)).toHaveLength(0)
		expect(editor.isIn('select.translating')).toBe(true)
		act(() => {
			editor.dispatch(pen('pointer_up', 100, 100))
		})
		await flush()
		expect(source.getItems(icons.id)).toHaveLength(1)
	})
})

describe('useItemMoveDrop', () => {
	/**
	 * A panel covering 0,0 to 200,300 on screen, its sections stacked 100 tall: Shapes, Icons and
	 * Pack, which takes no new items. The item's tile is rendered with the hook's props.
	 */
	function renderPanel(source: InMemoryLibrarySource, itemId: TLLibraryItemId) {
		const panel = document.createElement('div')
		panel.getBoundingClientRect = () => new DOMRect(0, 0, 200, 300)
		const list = document.createElement('div')
		list.className = 'tlui-libraries-sections'
		list.getBoundingClientRect = () => new DOMRect(0, 0, 200, 300)
		;[shapes, icons, pack].forEach((library, i) => {
			const section = document.createElement('section')
			section.className = 'tlui-libraries-section'
			section.dataset.libraryId = library.id
			section.getBoundingClientRect = () => new DOMRect(0, i * 100, 200, 100)
			list.append(section)
		})
		panel.append(list)
		container.append(panel)
		const getResult = renderHook(
			() => useItemMoveDrop(source, panel),
			({ getMoveProps }) => (
				<button
					className="tile"
					{...(getMoveProps(itemId) as ButtonHTMLAttributes<HTMLButtonElement>)}
				/>
			)
		)
		const tile = container.querySelector<HTMLButtonElement>('.tile')!
		return { getTarget: () => getResult().target, tile }
	}

	function tick() {
		act(() => {
			editor.emit('tick', 16)
		})
	}

	async function dragTile(tile: HTMLButtonElement, to: { x: number; y: number }) {
		await act(async () => {
			tile.dispatchEvent(pointer('pointerdown', 50, 50))
			tile.dispatchEvent(pointer('pointermove', to.x, to.y))
		})
		tick()
	}

	async function release(tile: HTMLButtonElement, at: { x: number; y: number }, altKey = false) {
		await act(async () => {
			tile.dispatchEvent(
				new MouseEvent('pointerup', {
					bubbles: true,
					clientX: at.x,
					clientY: at.y,
					button: 0,
					altKey,
				})
			)
		})
		await flush()
	}

	it("moves an item dropped on another library's section there, and brings it into view", async () => {
		const { source, box } = await makeSource()
		const { getTarget, tile } = renderPanel(source, box.id)
		await dragTile(tile, { x: 50, y: 150 })
		expect(getTarget()).toBe(icons.id)
		await release(tile, { x: 50, y: 150 })
		expect(source.getItems(shapes.id)).toEqual([])
		expect(source.getItems(icons.id).map((item) => item.id)).toEqual([box.id])
		expect(activeLibraryId.get(editor)).toBe(icons.id)
		expect(activeLibraryItemId.get(editor)).toBe(box.id)
		expect(getTarget()).toBeUndefined()
	})

	it('copies it instead while Alt is held', async () => {
		const { source, box } = await makeSource()
		const { tile } = renderPanel(source, box.id)
		await dragTile(tile, { x: 50, y: 150 })
		await release(tile, { x: 50, y: 150 }, true)
		expect(source.getItems(shapes.id).map((item) => item.id)).toEqual([box.id])
		const [copy] = source.getItems(icons.id)
		expect(copy.name).toBe('Box (Copy)')
		expect(activeLibraryItemId.get(editor)).toBe(copy.id)
	})

	it("copies it from a library it can't leave", async () => {
		const source = new InMemoryLibrarySource({
			id: 'test',
			initial: { libraries: [shapes, icons, pack], items: [], contents: {} },
		})
		const box = await source.addItem(shapes.id, { name: 'Box', content: makeContent() })
		editor.registerPermissionHandler(
			'delete-library-items',
			(data) => !data || data.items.every((item) => item.libraryId !== shapes.id)
		)
		const { tile } = renderPanel(source, box.id)
		await dragTile(tile, { x: 50, y: 150 })
		await release(tile, { x: 50, y: 150 })
		expect(source.getItems(shapes.id).map((item) => item.id)).toEqual([box.id])
		expect(source.getItems(icons.id)).toHaveLength(1)
	})

	it("offers no target over the item's own library or one that takes no items", async () => {
		const { source, box } = await makeSource()
		const { getTarget, tile } = renderPanel(source, box.id)
		await dragTile(tile, { x: 50, y: 60 })
		expect(getTarget()).toBeUndefined()
		await act(async () => tile.dispatchEvent(pointer('pointermove', 50, 250)))
		tick()
		expect(getTarget()).toBeUndefined()
		await release(tile, { x: 50, y: 250 })
		expect(source.getItems(shapes.id).map((item) => item.id)).toEqual([box.id])
		expect(source.getItems(pack.id)).toEqual([])
	})

	it('lets the press go once the pointer leaves the panel, as it becomes a drag onto the canvas', async () => {
		const { source, box } = await makeSource()
		const { getTarget, tile } = renderPanel(source, box.id)
		await dragTile(tile, { x: 50, y: 150 })
		await act(async () => tile.dispatchEvent(pointer('pointermove', 400, 150)))
		await act(async () => tile.dispatchEvent(pointer('pointermove', 50, 150)))
		tick()
		expect(getTarget()).toBeUndefined()
		await release(tile, { x: 50, y: 150 })
		expect(source.getItems(icons.id)).toEqual([])
	})

	it('drops nothing for a press that moved less than the drag distance, though across a border', async () => {
		const { source, box } = await makeSource()
		const { tile } = renderPanel(source, box.id)
		await act(async () => tile.dispatchEvent(pointer('pointerdown', 50, 98)))
		await act(async () => tile.dispatchEvent(pointer('pointermove', 50, 102)))
		await release(tile, { x: 50, y: 102 })
		expect(source.getItems(shapes.id).map((item) => item.id)).toEqual([box.id])
	})

	it('cancels the drop on Escape', async () => {
		const { source, box } = await makeSource()
		const { getTarget, tile } = renderPanel(source, box.id)
		await dragTile(tile, { x: 50, y: 150 })
		await act(async () => {
			tile.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
		})
		expect(getTarget()).toBeUndefined()
		await release(tile, { x: 50, y: 150 })
		expect(source.getItems(icons.id)).toEqual([])
	})
})
