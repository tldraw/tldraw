import { librarySchemaRecords } from '@tldraw/tlschema'
import { getIndices, type IndexKey } from '@tldraw/utils'
import { clearLocalStorage, MediaHelpers } from '@tldraw/utils'
import { act, useMemo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
	atom,
	createLibraryItemContentId,
	createTLSchema,
	createTLStore,
	Editor,
	LibraryItemContentRecordType,
	LibraryRecordType,
	Tldraw,
	useEditor,
	type TLLibraryId,
} from 'tldraw'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { BoardLibrarySource } from '../lib/BoardLibrarySource'
import { CompositeLibrarySource } from '../lib/CompositeLibrarySource'
import { InMemoryLibrarySource } from '../lib/InMemoryLibrarySource'
import type { LibrarySource } from '../lib/LibrarySource'
import { LibraryItemRecordType, type TLLibraryItemContent } from '../lib/schema'
import type { LibraryBrowseGroup } from './browse-libraries-dialog'
import { LibrariesPanel, type LibrariesPanelProps } from './libraries-panel'
import {
	activeLibraryId,
	activeLibraryItemId,
	collapsedLibraryIds,
	librariesPanelOpen,
	librariesSearchQuery,
} from './state'

beforeAll(() => {
	globalThis.ResizeObserver ??= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver
	globalThis.FontFace ??= class {
		load() {
			return Promise.resolve(this)
		}
	} as unknown as typeof FontFace
	Object.defineProperty(document, 'fonts', {
		configurable: true,
		value: { add() {}, delete() {}, forEach() {}, [Symbol.iterator]: () => [][Symbol.iterator]() },
	})
	Element.prototype.scrollIntoView ??= () => {}
	window.matchMedia ??= (query: string) =>
		({
			matches: false,
			media: query,
			addEventListener() {},
			removeEventListener() {},
			addListener() {},
			removeListener() {},
		}) as unknown as MediaQueryList
})

let root: Root | null = null
let panelEditor: Editor | undefined
let container: HTMLDivElement | null = null

afterEach(() => {
	act(() => root?.unmount())
	container?.remove()
	root = null
	container = null
})

async function renderPanel(
	source: LibrarySource | ((editor: Editor) => LibrarySource) = new InMemoryLibrarySource(),
	getBrowseGroups?: () => LibraryBrowseGroup[],
	collapsed: TLLibraryId[] = [],
	panelProps: Partial<LibrariesPanelProps> = {}
) {
	container = document.createElement('div')
	document.body.appendChild(container)
	let mounted: Editor | undefined
	const store = createTLStore({ schema: createTLSchema({ records: librarySchemaRecords }) })
	const Panel = () => {
		const editor = useEditor()
		const panelSource = useMemo(
			() => (typeof source === 'function' ? source(editor) : source),
			[editor]
		)
		return <LibrariesPanel source={panelSource} getBrowseGroups={getBrowseGroups} {...panelProps} />
	}
	root = createRoot(container)
	act(() => {
		root!.render(
			<div style={{ width: 800, height: 600 }}>
				<Tldraw
					store={store}
					onMount={(e) => void (mounted = e)}
					components={{ InFrontOfTheCanvas: Panel }}
				/>
			</div>
		)
	})
	await vi.waitFor(() => expect(mounted).toBeDefined())
	// jsdom lays nothing out, so the editor, measuring its canvas each second, would see 1px and show the phone sheet.
	const canvas = await vi.waitFor(() => {
		const el = container!.querySelector<HTMLElement>('.tl-canvas')
		expect(el).not.toBeNull()
		return el!
	})
	canvas.getBoundingClientRect = () => new DOMRect(0, 0, 1280, 800)
	act(() => mounted!.updateViewportScreenBounds(canvas))
	panelEditor = mounted
	act(() => collapsedLibraryIds.set(mounted!, collapsed))
	act(() => librariesPanelOpen.set(mounted!, true))
	await vi.waitFor(() => expect(container!.querySelector('.tlui-libraries-panel')).not.toBeNull())
	return container
}

it("opens the header's menu from a click with no press before it, as a screen reader sends", async () => {
	const container = await renderPanel()
	act(() =>
		container
			.querySelector<HTMLButtonElement>(
				'.tlui-libraries-panel > header [aria-label="Library options"]'
			)!
			.click()
	)
	await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-menu')).not.toBeNull())
})

const headerMenuItems = async (container: HTMLElement) => {
	const trigger = container.querySelector<HTMLButtonElement>(
		'.tlui-libraries-panel > header [aria-label="Library options"]'
	)
	if (!trigger) return undefined
	act(() => {
		trigger.dispatchEvent(
			new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 })
		)
	})
	await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-menu')).not.toBeNull())
	return [
		...document.querySelectorAll<HTMLButtonElement>(
			'.tlui-libraries-menu .tlui-libraries-menu__item'
		),
	]
}

const openBrowseFromMenu = async (container: HTMLElement) => {
	const items = await headerMenuItems(container)
	const add = items!.find((item) => item.textContent === 'Add library')!
	act(() => add.click())
	await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-browse')).not.toBeNull())
}

it.each([
	['one owner', () => new InMemoryLibrarySource()],
	[
		'a choice of owners',
		() =>
			new InMemoryLibrarySource({
				owners: [
					{ id: 'home', name: 'Home' },
					{ id: 'team', name: 'Team' },
				],
				defaultOwnerId: 'home',
			}),
	],
])(
	"keeps the name of a new library ready to edit once the header's Create library is done, with %s",
	async (_, makeSource) => {
		const container = await renderPanel(makeSource())
		const items = await headerMenuItems(container)
		const create = items!.find((item) => item.textContent === 'Create library')
		if (create) {
			act(() => create.click())
		} else {
			act(() => panelEditor!.menus.addOpenMenu('libraries-panel-menu-create'))
			const owner = await vi.waitFor(() => {
				const el = [
					...document.querySelectorAll<HTMLButtonElement>('.tlui-libraries-menu__item'),
				].find((item) => item.textContent === 'Home')
				expect(el).toBeDefined()
				return el!
			})
			act(() => owner.click())
		}

		const input = await vi.waitFor(() => {
			const el = container.querySelector<HTMLInputElement>('input.tlui-libraries-panel__rename')
			expect(el).not.toBeNull()
			return el!
		})
		// Give the closing menu its chance to hand focus back to its trigger.
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
		expect(container.querySelector('input.tlui-libraries-panel__rename')).toBe(input)
		expect(document.activeElement).toBe(input)
	}
)

it("offers Sort by, Add library, Create library and Close in the header's menu", async () => {
	const shapes = LibraryRecordType.create({ name: 'Shapes' })
	const container = await renderPanel(
		new InMemoryLibrarySource({ initial: { libraries: [shapes], items: [], contents: {} } }),
		() => []
	)
	const items = await headerMenuItems(container)
	const submenus = [
		...document.querySelectorAll('.tlui-libraries-menu .tlui-menu__submenu__trigger'),
	]
	expect(submenus.map((item) => item.textContent)).toEqual(['Sort by'])
	expect(items!.map((item) => item.textContent)).toEqual(['Add library', 'Create library', 'Close'])
	act(() => items![0].click())
	await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-browse')).not.toBeNull())
})

it('pins Browse libraries below the list, which opens Browse', async () => {
	const container = await renderPanel(new InMemoryLibrarySource(), () => [])
	await vi.waitFor(() =>
		expect(container.querySelector('.tlui-libraries-panel__browse-more')).not.toBeNull()
	)
	const sections = container.querySelector('.tlui-libraries-sections')!
	expect(sections.querySelector('.tlui-libraries-panel__browse-more')).toBeNull()
	const footer = sections.nextElementSibling!
	expect(footer.classList).toContain('tlui-libraries-panel__footer')
	const button = footer.querySelector<HTMLButtonElement>('.tlui-libraries-panel__browse-more')!
	expect(button.textContent).toBe('Browse libraries')
	act(() => button.click())
	await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-browse')).not.toBeNull())
})

it("leaves only Close in the header's menu, and no Browse libraries, for a source that allows neither", async () => {
	const container = await renderPanel(new InMemoryLibrarySource({ can: () => false }))
	const items = await headerMenuItems(container)
	expect(items!.map((item) => item.textContent)).toEqual(['Close'])
	expect(container.querySelector('.tlui-libraries-panel__browse-more')).toBeNull()
})

const browseRow = (name: string) =>
	[...document.querySelectorAll('.tlui-libraries-browse__row')].find(
		(el) => el.querySelector('.tlui-libraries-browse__name')!.textContent === name
	)!

/** A row's action: its button's label, or the "Added to file" it shows with no button. */
const actionOf = (row: Element) => {
	const added = row.querySelector('.tlui-libraries-browse__added')
	if (added) return added.textContent
	const button = row.querySelector<HTMLButtonElement>('.tlui-libraries-browse__action')!
	const label = button.querySelector('.tlui-button__label')!.textContent
	return `${label}${button.getAttribute('aria-disabled') === 'true' ? ' (disabled)' : ''}`
}

const clickAction = (row: Element) =>
	act(() => row.querySelector<HTMLButtonElement>('.tlui-libraries-browse__action')!.click())

it('removes an added library from the file in Browse, where the user may, so it can be added again', async () => {
	const icons = LibraryRecordType.create({ name: 'Icons', ownerId: 'home' })
	const pinned = LibraryRecordType.create({ name: 'Pinned', ownerId: 'home' })
	const source = new InMemoryLibrarySource({
		owners: [{ id: 'home', name: 'Home' }],
		defaultOwnerId: 'home',
		initial: { libraries: [icons, pinned], items: [], contents: {} },
		shownInDocument: [{ libraryId: pinned.id, placement: 'added' }],
		can: (action, target) => !(action === 'removeLibraryFromDocument' && target === pinned.id),
	})
	const container = await renderPanel(source)
	await openBrowseFromMenu(container)
	expect(actionOf(browseRow('Pinned'))).toBe('Added to file')
	expect(actionOf(browseRow('Icons'))).toBe('Add to file')

	clickAction(browseRow('Icons'))
	await vi.waitFor(() => expect(actionOf(browseRow('Icons'))).toBe('Remove from file'))
	expect(browseRow('Icons').querySelector('.tlui-libraries-browse__action-rest')!.textContent).toBe(
		'Added to file'
	)

	clickAction(browseRow('Icons'))
	await vi.waitFor(() => expect(actionOf(browseRow('Icons'))).toBe('Add to file'))
	expect(source.getLibraries().map((library) => library.id)).not.toContain(icons.id)
})

it("offers Remove from file for a host's added entry only where it gives a way to remove it", async () => {
	const remove = vi.fn(async () => {})
	const entry = (name: string, removable: boolean) => ({
		id: name,
		name,
		itemCount: 0,
		previews: [],
		added: true,
		canAdd: true,
		add: async () => LibraryRecordType.createId(name),
		remove: removable ? remove : undefined,
	})
	const groups = [
		{ id: 'packs', label: 'Packs', entries: [entry('Kept', false), entry('Doodles', true)] },
	]
	const container = await renderPanel(new InMemoryLibrarySource(), () => groups)
	await openBrowseFromMenu(container)
	expect(actionOf(browseRow('Kept'))).toBe('Added to file')
	expect(actionOf(browseRow('Doodles'))).toBe('Remove from file')
	clickAction(browseRow('Doodles'))
	expect(remove).toHaveBeenCalledOnce()
})

it('shows a spinner on the action while an add is under way, keeping the button named for it', async () => {
	let finish = () => {}
	const groups = [
		{
			id: 'packs',
			label: 'Packs',
			entries: [
				{
					id: 'Doodles',
					name: 'Doodles',
					itemCount: 0,
					previews: [],
					added: false,
					canAdd: true,
					add: () =>
						new Promise<TLLibraryId>((resolve) => {
							finish = () => resolve(LibraryRecordType.createId('Doodles'))
						}),
				},
			],
		},
	]
	const container = await renderPanel(new InMemoryLibrarySource(), () => groups)
	await openBrowseFromMenu(container)
	const action = () => browseRow('Doodles').querySelector('.tlui-libraries-browse__action')!
	expect(action().getAttribute('aria-busy')).toBe('false')
	expect(action().querySelector('.tl-spinner')).toBeNull()

	clickAction(browseRow('Doodles'))
	await vi.waitFor(() => expect(action().getAttribute('aria-busy')).toBe('true'))
	expect(action().querySelector('.tl-spinner')).not.toBeNull()
	expect(action().querySelector('.tl-spinner')!.closest('[aria-hidden="true"]')).not.toBeNull()
	expect(actionOf(browseRow('Doodles'))).toBe('Add to file (disabled)')

	await act(async () => finish())
	await vi.waitFor(() => expect(action().getAttribute('aria-busy')).toBe('false'))
	expect(action().querySelector('.tl-spinner')).toBeNull()
})

it("lists the host's groups under their labels, each row with up to ten tiles or a note that it's empty", async () => {
	const entry = (name: string, itemCount: number) => ({
		id: name,
		name,
		itemCount,
		previews: [],
		added: false,
		canAdd: true,
		add: async () => LibraryRecordType.createId(name),
	})
	const groups = [
		{
			id: 'public',
			label: 'Public libraries',
			entries: [entry('Big', 36), entry('Small', 3), entry('Bare', 0)],
		},
	]
	const container = await renderPanel(new InMemoryLibrarySource(), () => groups)
	await openBrowseFromMenu(container)
	const group = document.querySelector(
		'.tlui-libraries-browse__group[aria-label="Public libraries"]'
	)!
	expect(group.querySelector('.tlui-libraries-browse__group-toggle')!.textContent).toBe(
		'Public libraries'
	)
	const tiles = (name: string) =>
		[...browseRow(name).querySelectorAll('.tlui-libraries-tile__thumbnail')].map(
			(tile) => tile.textContent
		)
	expect(tiles('Big')).toEqual([...Array(9).fill(''), '+ 27'])
	expect(tiles('Small')).toEqual(['', '', ''])
	expect(tiles('Bare')).toEqual([])
	expect(browseRow('Bare').textContent).toContain('This library is empty.')
})

it('folds a group in Browse from its header, keeps it folded the next time, and opens it again', async () => {
	const groups = [
		{
			id: 'public',
			label: 'Public libraries',
			entries: [
				{
					id: 'Doodles',
					name: 'Doodles',
					itemCount: 0,
					previews: [],
					added: false,
					canAdd: true,
					add: async () => LibraryRecordType.createId('Doodles'),
				},
			],
		},
	]
	const source = new InMemoryLibrarySource()
	const group = () =>
		document.querySelector('.tlui-libraries-browse__group[aria-label="Public libraries"]')!
	const toggle = () =>
		group().querySelector<HTMLButtonElement>('.tlui-libraries-browse__group-toggle')!
	try {
		await openBrowseFromMenu(await renderPanel(source, () => groups))
		expect(toggle().getAttribute('aria-expanded')).toBe('true')
		act(() => toggle().click())
		expect(toggle().getAttribute('aria-expanded')).toBe('false')
		expect(group().querySelector('.tlui-libraries-browse__rows')).toBeNull()

		act(() => root?.unmount())
		container?.remove()
		await openBrowseFromMenu(await renderPanel(source, () => groups))
		expect(toggle().getAttribute('aria-expanded')).toBe('false')

		act(() => toggle().click())
		expect(browseRow('Doodles')).not.toBeNull()
	} finally {
		clearLocalStorage()
	}
})

const emptyContent: TLLibraryItemContent = {
	formatVersion: 1,
	content: { shapes: [], bindings: [], rootShapeIds: [], assets: [], schema: {} as any },
}

function makeLibrary(name: string, itemNames: string[]) {
	const library = LibraryRecordType.create({ name })
	const indices = getIndices(itemNames.length)
	const items = itemNames.map((itemName, i) =>
		LibraryItemRecordType.create({ libraryId: library.id, index: indices[i], name: itemName })
	)
	return { library, items }
}

/** Lists a library's items only once `loadItems` has been asked for them and `finish` is called. */
class LazySource extends InMemoryLibrarySource {
	private readonly loaded = atom<ReadonlySet<TLLibraryId>>('loaded', new Set())
	requested: TLLibraryId[] = []
	override getItems(libraryId: TLLibraryId) {
		return this.loaded.get().has(libraryId) ? super.getItems(libraryId) : []
	}
	loadItems(libraryId: TLLibraryId) {
		if (!this.requested.includes(libraryId)) this.requested.push(libraryId)
	}
	isLoadingItems(libraryId: TLLibraryId) {
		return !this.loaded.get().has(libraryId)
	}
	finish(libraryId: TLLibraryId) {
		this.loaded.update((ids) => new Set(ids).add(libraryId))
	}
}

function makeSource<S extends InMemoryLibrarySource>(
	Source: new (options: ConstructorParameters<typeof InMemoryLibrarySource>[0]) => S,
	libraries: ReturnType<typeof makeLibrary>[],
	can?: () => boolean
) {
	const items = libraries.flatMap((l) => l.items)
	return new Source({
		can,
		initial: {
			libraries: libraries.map((l) => l.library),
			items,
			contents: Object.fromEntries(items.map((item) => [item.id, emptyContent])),
		},
	})
}

const tileLabels = (container: Element) =>
	[
		...container.querySelectorAll(
			'.tlui-libraries-tile:not(.tlui-libraries-add-tile) .tlui-libraries-tile__button'
		),
	].map((el) => el.getAttribute('aria-label'))

const toggles = (container: Element) =>
	[...container.querySelectorAll('.tlui-libraries-panel__toggle')].map(
		(el) => `${el.textContent}:${el.getAttribute('aria-expanded')}`
	)

it("scrolls to an item brought into view after its library's section", async () => {
	const shapes = makeLibrary('Shapes', ['Box', 'Circle'])
	const container = await renderPanel(makeSource(InMemoryLibrarySource, [shapes]))
	await vi.waitFor(() => expect(tileLabels(container)).toEqual(['Box', 'Circle']))
	const scrolled: Element[] = []
	const scrollIntoView = vi
		.spyOn(Element.prototype, 'scrollIntoView')
		.mockImplementation(function (this: Element) {
			scrolled.push(this)
		})
	try {
		act(() => {
			activeLibraryId.set(panelEditor!, shapes.library.id)
			activeLibraryItemId.set(panelEditor!, shapes.items[1].id)
		})
		const section = container.querySelector('.tlui-libraries-section')
		const circle = container
			.querySelector('.tlui-libraries-tile__button[aria-label="Circle"]')!
			.closest('li')
		await vi.waitFor(() => expect(scrolled).toEqual([section, circle]))
		expect(activeLibraryItemId.get(panelEditor!)).toBeNull()
	} finally {
		scrollIntoView.mockRestore()
	}
})

it('scrolls to an item in a library that loads its items once scrolled near the view', async () => {
	const observed = new Map<Element, (entries: Partial<IntersectionObserverEntry>[]) => void>()
	vi.stubGlobal(
		'IntersectionObserver',
		class {
			constructor(
				private callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
				options?: IntersectionObserverInit
			) {
				this.near = !!options && !!options.rootMargin
			}
			private near: boolean
			observe(element: Element) {
				if (this.near) observed.set(element, this.callback)
			}
			unobserve(element: Element) {
				observed.delete(element)
			}
			disconnect() {}
		}
	)
	const scrolled: Element[] = []
	// Scrolling an element into view brings it near the view, as a real scroll would.
	const scrollIntoView = vi
		.spyOn(Element.prototype, 'scrollIntoView')
		.mockImplementation(function (this: Element) {
			scrolled.push(this)
			const onNear = observed.get(this)
			if (onNear) onNear([{ isIntersecting: true, target: this }])
		})
	try {
		const far = makeLibrary('Far', ['Box', 'Star'])
		const source = makeSource(LazySource, [far])
		const container = await renderPanel(source)
		const section = container.querySelector('.tlui-libraries-section')!
		await vi.waitFor(() => expect(observed.has(section)).toBe(true))
		expect(source.requested).toEqual([])

		act(() => {
			activeLibraryId.set(panelEditor!, far.library.id)
			activeLibraryItemId.set(panelEditor!, far.items[1].id)
		})
		await vi.waitFor(() => expect(source.requested).toEqual([far.library.id]))
		act(() => source.finish(far.library.id))

		await vi.waitFor(() =>
			expect(scrolled).toEqual([
				section,
				container.querySelector('.tlui-libraries-tile__button[aria-label="Star"]')!.closest('li'),
			])
		)
		expect(activeLibraryItemId.get(panelEditor!)).toBeNull()
	} finally {
		scrollIntoView.mockRestore()
		vi.unstubAllGlobals()
	}
})

it('finds an empty library by its name, with its + tile to save into it', async () => {
	const shapes = makeLibrary('Shapes', ['Box'])
	const stash = makeLibrary('My stash', [])
	const container = await renderPanel(makeSource(InMemoryLibrarySource, [shapes, stash]))

	act(() => librariesSearchQuery.set(panelEditor!, 'stash'))
	await vi.waitFor(() =>
		expect(
			[...container.querySelectorAll('.tlui-libraries-section')].map((s) =>
				s.getAttribute('aria-label')
			)
		).toEqual(['My stash'])
	)
	expect(container.textContent).not.toContain('No items found')
	expect(container.querySelector('[aria-label="Add selection"]')).not.toBeNull()
})

it('lists search results under libraries a drag can drop on', async () => {
	const shapes = makeLibrary('Shapes', ['Box'])
	const container = await renderPanel(makeSource(InMemoryLibrarySource, [shapes]))
	act(() => librariesSearchQuery.set(panelEditor!, 'box'))
	await vi.waitFor(() => expect(tileLabels(container)).toEqual(['Box']))
	const section = container.querySelector<HTMLElement>('.tlui-libraries-section')!
	expect(section.dataset.libraryId).toBe(shapes.library.id)
})

it('searches a folded library, and leaves it folded once the search is cleared', async () => {
	const shapes = makeLibrary('Shapes', ['Box', 'Circle'])
	const container = await renderPanel(makeSource(InMemoryLibrarySource, [shapes]), undefined, [
		shapes.library.id,
	])
	expect(tileLabels(container)).toEqual([])

	act(() => librariesSearchQuery.set(panelEditor!, 'box'))
	await vi.waitFor(() => expect(tileLabels(container)).toEqual(['Box']))

	act(() => librariesSearchQuery.set(panelEditor!, ''))
	await vi.waitFor(() => expect(toggles(container)).toEqual(['Shapes:false']))
	expect(tileLabels(container)).toEqual([])
})

it('asks a source to load the items of unfolded libraries only, and shows none while they load', async () => {
	const open = makeLibrary('Open', ['Box'])
	const folded = makeLibrary('Folded', ['Star'])
	const source = makeSource(LazySource, [open, folded], () => false)
	const container = await renderPanel(source, undefined, [folded.library.id])

	await vi.waitFor(() => expect(source.requested).toEqual([open.library.id]))
	expect(tileLabels(container)).toEqual([])
	expect(container.textContent).not.toContain('No items yet.')

	act(() => source.finish(open.library.id))
	await vi.waitFor(() => expect(tileLabels(container)).toEqual(['Box']))
	expect(source.requested).toEqual([open.library.id])
})

it("loads an unfolded library once it scrolls near the panel's view, with one observer", async () => {
	const observed = new Map<Element, (entries: Partial<IntersectionObserverEntry>[]) => void>()
	const roots: (Element | Document | null | undefined)[] = []
	vi.stubGlobal(
		'IntersectionObserver',
		class {
			constructor(
				private callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
				options?: IntersectionObserverInit
			) {
				// The observer for the sections' stuck headers has no margin.
				this.near = !!options && !!options.rootMargin
				if (this.near) roots.push(options && options.root)
			}
			private near: boolean
			observe(element: Element) {
				if (this.near) observed.set(element, this.callback)
			}
			unobserve(element: Element) {
				observed.delete(element)
			}
			disconnect() {}
		}
	)
	try {
		const near = makeLibrary('Near', ['Box'])
		const far = makeLibrary('Far', ['Star'])
		const source = makeSource(LazySource, [near, far], () => false)
		const container = await renderPanel(source)
		await vi.waitFor(() => expect(observed.size).toBe(2))
		expect(roots).toEqual([container.querySelector('.tlui-libraries-sections')])
		const [nearSection, farSection] = container.querySelectorAll('.tlui-libraries-section')
		const scrollNear = (section: Element) =>
			act(() => observed.get(section)!([{ isIntersecting: true, target: section }]))

		scrollNear(nearSection)
		await vi.waitFor(() => expect(source.requested).toEqual([near.library.id]))
		expect(observed.has(nearSection)).toBe(false)

		scrollNear(farSection)
		await vi.waitFor(() => expect(source.requested).toEqual([near.library.id, far.library.id]))
		expect(observed.size).toBe(0)
	} finally {
		vi.unstubAllGlobals()
	}
})

it("requests preview content only when a tile comes near the panel's view", async () => {
	const observed = new Map<Element, (entries: Partial<IntersectionObserverEntry>[]) => void>()
	vi.stubGlobal(
		'IntersectionObserver',
		class {
			constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
			observe(element: Element) {
				observed.set(element, this.callback)
			}
			unobserve(element: Element) {
				observed.delete(element)
			}
			disconnect() {}
		}
	)
	try {
		const { library, items } = makeLibrary('Shapes', ['Box', 'Star', 'Cloud'])
		const source = makeSource(InMemoryLibrarySource, [{ library, items }])
		const loaded: string[] = []
		const getItemContent = source.getItemContent.bind(source)
		source.getItemContent = (id) => {
			loaded.push(id)
			return getItemContent(id)
		}
		const container = await renderPanel(source)
		const scrollNear = (element: Element) =>
			act(() => observed.get(element)!([{ isIntersecting: true, target: element }]))
		const section = container.querySelector('.tlui-libraries-section')!
		await vi.waitFor(() => expect(observed.has(section)).toBe(true))
		scrollNear(section)
		await vi.waitFor(() =>
			expect(container.querySelectorAll('.tlui-libraries-grid > li')).toHaveLength(4)
		)
		const tiles = container.querySelectorAll('.tlui-libraries-grid > li')
		await new Promise((resolve) => setTimeout(resolve, 50))
		expect(loaded).toEqual([])

		scrollNear(tiles[1])
		await vi.waitFor(() => expect(loaded).toEqual([items[1].id]))
	} finally {
		vi.unstubAllGlobals()
	}
})

it('loads every library for a search, and says it is still searching until a match arrives', async () => {
	const open = makeLibrary('Open', ['Box'])
	const folded = makeLibrary('Folded', ['Star'])
	const source = makeSource(LazySource, [open, folded], () => false)
	const container = await renderPanel(source, undefined, [folded.library.id])
	act(() => source.finish(open.library.id))

	act(() => librariesSearchQuery.set(panelEditor!, 'star'))
	await vi.waitFor(() => expect(source.requested).toContain(folded.library.id))
	expect(container.textContent).toContain('Searching…')
	expect(container.textContent).not.toContain('No items found')

	act(() => source.finish(folded.library.id))
	await vi.waitFor(() => expect(tileLabels(container)).toEqual(['Star']))

	act(() => librariesSearchQuery.set(panelEditor!, 'nothing'))
	await vi.waitFor(() => expect(container.textContent).toContain('No items found'))

	act(() => librariesSearchQuery.set(panelEditor!, ''))
	await vi.waitFor(() => expect(toggles(container)).toEqual(['Open:true', 'Folded:false']))
})

/** Says which libraries may match from a list of item names it has without loading them. */
class IndexedLazySource extends LazySource {
	names = new Map<TLLibraryId, string[]>()
	mayHaveItemsMatching(libraryId: TLLibraryId, query: string) {
		return (this.names.get(libraryId) ?? []).some((name) => name.toLowerCase().includes(query))
	}
}

it('searches only the libraries the source says may match, and says at once when none do', async () => {
	const shapes = makeLibrary('Shapes', ['Box'])
	const stars = makeLibrary('Stars', ['Star'])
	const source = makeSource(IndexedLazySource, [shapes, stars], () => false)
	source.names.set(shapes.library.id, ['Box'])
	source.names.set(stars.library.id, ['Star'])
	const container = await renderPanel(source, undefined, [shapes.library.id, stars.library.id])
	expect(source.requested).toEqual([])

	act(() => librariesSearchQuery.set(panelEditor!, 'sta'))
	await vi.waitFor(() => expect(source.requested).toEqual([stars.library.id]))
	act(() => source.finish(stars.library.id))
	await vi.waitFor(() => expect(tileLabels(container)).toEqual(['Star']))

	act(() => librariesSearchQuery.set(panelEditor!, 'circle'))
	await vi.waitFor(() => expect(container.textContent).toContain('No items found'))
	expect(container.textContent).not.toContain('Searching…')
	expect(source.requested).toEqual([stars.library.id])

	act(() => librariesSearchQuery.set(panelEditor!, 'shapes'))
	await vi.waitFor(() => expect(source.requested).toEqual([stars.library.id, shapes.library.id]))
})

it('shows only the empty "This file" message for a board with no libraries', async () => {
	const container = await renderPanel((editor) => new BoardLibrarySource(editor))
	await vi.waitFor(() => expect(container.textContent).toContain('No libraries added yet.'))
	expect(container.textContent).not.toContain('No libraries yet.')
})

describe('a board with a library of its own', () => {
	const boardSource = (editor: Editor) =>
		new BoardLibrarySource(editor, { documentLibrary: { name: 'This file' } })
	const addTile = (container: Element) =>
		container.querySelector<HTMLButtonElement>('.tlui-libraries-add-tile button')

	it('shows "This file" as a library with the + tile', async () => {
		const container = await renderPanel(boardSource)
		await vi.waitFor(() => expect(toggles(container)).toEqual(['This file:true']))
		expect(addTile(container)).not.toBeNull()
		expect(container.textContent).not.toContain('No libraries added yet.')
	})

	it('saves the selection into the document with the + tile, and shows its tile', async () => {
		vi.spyOn(MediaHelpers, 'getImageSize').mockResolvedValue({ w: 1, h: 1, pixelRatio: 1 })
		const container = await renderPanel(boardSource)
		const editor = panelEditor!
		editor.toImage = async () => ({
			blob: new Blob(['png'], { type: 'image/png' }),
			width: 1,
			height: 1,
		})
		act(() => {
			editor.createShapes([{ type: 'geo', x: 0, y: 0, props: { w: 10, h: 10 } }])
			editor.selectAll()
		})
		await vi.waitFor(() => expect(addTile(container)).not.toBeNull())
		act(() => addTile(container)!.click())
		await vi.waitFor(() => expect(tileLabels(container)).toHaveLength(1))
		const typeNames = editor.store.allRecords().map((record) => record.typeName as string)
		expect(typeNames).toContain('library')
		expect(typeNames).toContain('library-item')
		vi.restoreAllMocks()
	})

	it('shows its items without the + tile while the board is read-only', async () => {
		const container = await renderPanel((editor) => {
			const source = boardSource(editor)
			const [own] = source.getLibraries()
			const item = LibraryItemRecordType.create({
				libraryId: own.id,
				index: 'a1' as IndexKey,
				name: 'Box',
			})
			editor.store.put([
				{ ...own, typeName: 'library' },
				{ ...item, index: 'a1' },
				LibraryItemContentRecordType.create({
					id: createLibraryItemContentId(item.id),
					itemId: item.id,
					content: { shapes: [], rootShapeIds: [], schema: emptyContent.content.schema },
					assetIds: [],
				}),
			] as any)
			editor.updateInstanceState({ isReadonly: true })
			return source
		})
		await vi.waitFor(() => expect(tileLabels(container)).toEqual(['Box']))
		expect(toggles(container)).toEqual(['This file:true'])
		expect(addTile(container)).toBeNull()
	})
})

const openMenu = (trigger: Element) =>
	act(() => {
		trigger.dispatchEvent(
			new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 })
		)
	})
const choose = async (label: string) => {
	const item = await vi.waitFor(() => {
		const el = [...document.querySelectorAll<HTMLButtonElement>('.tlui-libraries-menu__item')].find(
			(e) => e.textContent === label
		)
		expect(el).toBeDefined()
		return el!
	})
	await act(async () => item.click())
}
const findInput = (within: Element) =>
	vi.waitFor(() => {
		const el = within.querySelector<HTMLInputElement>('input')
		expect(el).not.toBeNull()
		return el!
	})
// A closing menu hands focus back to its trigger on a 0 ms timer, which this one queues behind.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
const press = (input: HTMLInputElement, key: string) =>
	act(() => {
		input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
	})
const makeShapesSource = (placement?: 'added') => {
	const { library, items } = makeLibrary('Shapes', ['Box'])
	return new InMemoryLibrarySource({
		initial: {
			libraries: [library],
			items,
			contents: Object.fromEntries(items.map((item) => [item.id, emptyContent])),
		},
		shownInDocument: placement ? [{ libraryId: library.id, placement }] : undefined,
	})
}

describe("a library's place in the document, from its ⋮", () => {
	const setUp = (removeDeletes = false) => {
		const stash = makeLibrary('My stash', [])
		const icons = makeLibrary('Icons', ['Star'])
		const empty = makeLibrary('Empty', [])
		const items = [...icons.items]
		const source = new InMemoryLibrarySource({
			initial: {
				libraries: [icons.library, empty.library, stash.library],
				items,
				contents: Object.fromEntries(items.map((item) => [item.id, emptyContent])),
			},
			shownInDocument: [
				{ libraryId: stash.library.id, placement: 'default' },
				{ libraryId: icons.library.id, placement: 'added' },
				{ libraryId: empty.library.id, placement: 'added' },
			],
		})
		if (removeDeletes) {
			Object.assign(source, {
				removeDeletesLibrary: (id: TLLibraryId) => source.getItems(id).length === 0,
			})
		}
		return source
	}
	const sectionNames = (container: Element) =>
		[...container.querySelectorAll('.tlui-libraries-panel__toggle')].map((el) => el.textContent)
	const section = (container: Element, name: string) =>
		[...container.querySelectorAll('.tlui-libraries-section')].find(
			(el) => el.querySelector('.tlui-libraries-panel__toggle')!.textContent === name
		)!
	const menuLabels = async (container: Element, name: string) => {
		openMenu(section(container, name).querySelector('[aria-label="Library options"]')!)
		return vi.waitFor(() => {
			const labels = [...document.querySelectorAll('.tlui-libraries-menu__item')].map(
				(el) => el.textContent
			)
			expect(labels.length).toBeGreaterThan(0)
			return labels
		})
	}

	it('moves a library down and up, offering only the ways it can go', async () => {
		const container = await renderPanel(setUp())
		expect(sectionNames(container)).toEqual(['My stash', 'Icons', 'Empty'])
		const labels = await menuLabels(container, 'Icons')
		expect(labels).toContain('Move down')
		expect(labels).not.toContain('Move up')
		await choose('Move down')
		await vi.waitFor(() => expect(sectionNames(container)).toEqual(['My stash', 'Empty', 'Icons']))

		const moved = await menuLabels(container, 'Icons')
		expect(moved).toContain('Move up')
		expect(moved).not.toContain('Move down')
		await choose('Move up')
		await vi.waitFor(() => expect(sectionNames(container)).toEqual(['My stash', 'Icons', 'Empty']))
	})

	it('offers Delete in place of Remove from file where removing deletes the library', async () => {
		const container = await renderPanel(setUp(true))
		const kept = await menuLabels(container, 'Icons')
		expect(kept).toContain('Remove from file')
		expect(kept).not.toContain('Delete')
		act(() => panelEditor!.menus.clearOpenMenus())

		const deleted = await menuLabels(container, 'Empty')
		expect(deleted).toContain('Delete')
		expect(deleted).not.toContain('Remove from file')
		await choose('Delete')
		await vi.waitFor(() =>
			expect(document.querySelector('.tlui-dialog__body')!.textContent).toBe(
				'Removing a library with no items left will delete the library. Delete “Empty”?'
			)
		)
	})
})

describe('renaming from a ⋮', () => {
	it.each([
		['Enter', 'Mine'],
		['Escape', 'Shapes'],
	])(
		"keeps a library's ⋮ and the name input's focus, and %s ends it without focusing the name",
		async (key, name) => {
			const container = await renderPanel(makeShapesSource())
			const section = container.querySelector('.tlui-libraries-section')!
			openMenu(section.querySelector('[aria-label="Library options"]')!)
			await choose('Rename')
			const input = await findInput(section)
			await settle()
			expect(document.activeElement).toBe(input)
			expect(section.querySelector('[aria-label="Library options"]')).not.toBeNull()
			expect(
				container.querySelector('.tlui-libraries-panel > header [aria-label="Library options"]')
			).not.toBeNull()

			input.value = 'Mine'
			await press(input, key)
			const toggle = section.querySelector<HTMLButtonElement>('.tlui-libraries-panel__toggle')!
			expect(toggle.textContent).toBe(name)
			expect(document.activeElement).not.toBe(toggle)
		}
	)

	it("keeps an item's ⋮ in Details while its name is edited", async () => {
		const container = await renderPanel(makeShapesSource())
		const tile = await vi.waitFor(() => {
			const el = container.querySelector('button[aria-label="Box"]')
			expect(el).not.toBeNull()
			return el!
		})
		await act(async () => {
			tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
		})
		await choose('Details')
		const header = await vi.waitFor(() => {
			const el = document.querySelector('.tlui-libraries-details__header')
			expect(el).not.toBeNull()
			return el!
		})
		openMenu(header.querySelector('[aria-label="Item options"]')!)
		await choose('Rename')
		const input = await findInput(document.querySelector('.tlui-libraries-details')!)
		await settle()
		expect(document.activeElement).toBe(input)
		expect(header.querySelector('[aria-label="Item options"]')).not.toBeNull()

		input.value = 'Crate'
		await press(input, 'Enter')
		const name = document.querySelector<HTMLButtonElement>('.tlui-libraries-details__name')!
		expect(name.textContent).toBe('Crate')
		expect(document.activeElement).not.toBe(name)
	})

	it("keeps a library's ⋮ in Browse's library view while its name is edited", async () => {
		const container = await renderPanel(makeShapesSource('added'), () => [])
		await openBrowseFromMenu(container)
		const view = await vi.waitFor(() => {
			const el = [
				...document.querySelectorAll<HTMLButtonElement>('.tlui-libraries-browse__view'),
			].find((button) => button.textContent === 'Shapes')
			expect(el).toBeDefined()
			return el!
		})
		act(() => view.click())
		const header = await vi.waitFor(() => {
			const el = document.querySelector('.tlui-libraries-browse__header')
			expect(el!.querySelector('.tlui-libraries-browse__title-rename')).not.toBeNull()
			return el!
		})
		openMenu(header.querySelector('[aria-label="Library options"]')!)
		await choose('Rename')
		const input = await findInput(header)
		await settle()
		expect(document.activeElement).toBe(input)
		expect(header.querySelector('[aria-label="Library options"]')).not.toBeNull()

		await press(input, 'Escape')
		const title = header.querySelector<HTMLButtonElement>('.tlui-libraries-browse__title-rename')!
		expect(title.textContent).toBe('Shapes')
		expect(document.activeElement).not.toBe(title)
	})
})

describe('item Details after Move to', () => {
	const openDetails = async (container: HTMLElement, itemName: string) => {
		const tile = await vi.waitFor(() => {
			const el = container.querySelector(`button[aria-label="${itemName}"]`)
			expect(el).not.toBeNull()
			return el!
		})
		await act(async () => {
			tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
		})
		await choose('Details')
		return vi.waitFor(() => {
			const el = document.querySelector<HTMLElement>(
				'.tlui-dialog__content:has(.tlui-libraries-details)'
			)
			expect(el).not.toBeNull()
			return el!
		})
	}
	const fact = (dialog: Element, label: string) => {
		const dt = [...dialog.querySelectorAll('dt')].find((el) => el.textContent === label)!
		return dt.nextElementSibling!.textContent
	}
	const openDetailsMenu = (dialog: Element) =>
		openMenu(dialog.querySelector('[aria-label="Item options"]')!)
	const moveTargetsIn = async () => {
		const trigger = await vi.waitFor(() => {
			const el = [
				...document.querySelectorAll<HTMLElement>(
					'.tlui-libraries-menu .tlui-menu__submenu__trigger'
				),
			].find((e) => e.textContent!.startsWith('Move to'))
			expect(el).toBeDefined()
			return el!
		})
		await act(async () => {
			trigger.dispatchEvent(
				new MouseEvent('pointermove', { bubbles: true, pointerType: 'mouse' } as any)
			)
			trigger.click()
		})
		return vi.waitFor(() => {
			const items = [
				...document.querySelectorAll('.tlui-libraries-menu__submenu .tlui-libraries-menu__item'),
			]
			expect(items.length).toBeGreaterThan(0)
			return items.map((item) => item.textContent)
		})
	}
	const twoLibraries = () => {
		const shapes = makeLibrary('Shapes', ['Box'])
		const icons = makeLibrary('Icons', [])
		return { shapes, icons }
	}

	it('stays open on the item in the library it moved to, within a source', async () => {
		const { shapes, icons } = twoLibraries()
		const source = new InMemoryLibrarySource({
			initial: {
				libraries: [shapes.library, icons.library],
				items: shapes.items,
				contents: Object.fromEntries(shapes.items.map((item) => [item.id, emptyContent])),
			},
		})
		const container = await renderPanel(source)
		const dialog = await openDetails(container, 'Box')
		expect(fact(dialog, 'Library')).toBe('Shapes')
		openDetailsMenu(dialog)
		expect(await moveTargetsIn()).toEqual(['Icons'])
		await choose('Icons')

		await vi.waitFor(() => expect(fact(dialog, 'Library')).toBe('Icons'))
		expect(dialog.isConnected).toBe(true)
		expect(fact(dialog, 'Name')).toBe('Box')
		act(() => panelEditor!.menus.clearOpenMenus())
		openDetailsMenu(dialog)
		expect(await moveTargetsIn()).toEqual(['Shapes'])
	})

	it('follows an item a source moves by copying it, as between the parts of a composite', async () => {
		const { shapes, icons } = twoLibraries()
		const mine = new InMemoryLibrarySource({
			id: 'mine',
			initial: {
				libraries: [shapes.library],
				items: shapes.items,
				contents: Object.fromEntries(shapes.items.map((item) => [item.id, emptyContent])),
			},
		})
		const team = new InMemoryLibrarySource({
			id: 'team',
			initial: { libraries: [icons.library], items: [], contents: {} },
		})
		const source = new CompositeLibrarySource({
			parts: [
				{ owner: { id: 'me', name: 'Me' }, source: mine },
				{ owner: { id: 'team', name: 'Team' }, source: team },
			],
		})
		const container = await renderPanel(source)
		const dialog = await openDetails(container, 'Box')
		openDetailsMenu(dialog)
		await moveTargetsIn()
		await choose('Icons')

		await vi.waitFor(() => expect(fact(dialog, 'Library')).toBe('Icons'))
		await vi.waitFor(() => expect(mine.getItems(shapes.library.id)).toEqual([]))
		expect(dialog.isConnected).toBe(true)
		expect(fact(dialog, 'Name')).toBe('Box')
		const [moved] = team.getItems(icons.library.id)
		expect(moved.id).not.toBe(shapes.items[0].id)
		expect(dialog.querySelector('[aria-label="Item options"]')).not.toBeNull()
	})

	it('closes once the item is deleted', async () => {
		const { shapes } = twoLibraries()
		const source = new InMemoryLibrarySource({
			initial: {
				libraries: [shapes.library],
				items: shapes.items,
				contents: Object.fromEntries(shapes.items.map((item) => [item.id, emptyContent])),
			},
		})
		const container = await renderPanel(source)
		const dialog = await openDetails(container, 'Box')
		openDetailsMenu(dialog)
		await choose('Delete')
		const confirm = await vi.waitFor(() => {
			const el = [
				...document.querySelectorAll<HTMLButtonElement>('.tlui-dialog__footer button'),
			].find((b) => b.textContent === 'Delete')
			expect(el).toBeDefined()
			return el!
		})
		await act(async () => confirm.click())
		await vi.waitFor(() => expect(dialog.isConnected).toBe(false))
		expect(source.getItems(shapes.library.id)).toEqual([])
	})
})

describe("items in Browse's library view", () => {
	const openBrowse = async (container: HTMLElement) => {
		await openBrowseFromMenu(container)
	}
	const viewLibrary = async (name: string) => {
		const view = await vi.waitFor(() => {
			const el = [
				...document.querySelectorAll<HTMLButtonElement>('.tlui-libraries-browse__view'),
			].find((button) => button.textContent === name)
			expect(el).toBeDefined()
			return el!
		})
		act(() => view.click())
	}
	const browseTile = (name: string) =>
		vi.waitFor(() => {
			const el = document.querySelector<HTMLButtonElement>(
				`.tlui-libraries-browse__items button[aria-label="${name}"]`
			)
			expect(el).not.toBeNull()
			return el!
		})
	const detailsDialog = () =>
		vi.waitFor(() => {
			const el = document.querySelector<HTMLElement>(
				'.tlui-dialog__content:has(.tlui-libraries-details)'
			)
			expect(el).not.toBeNull()
			return el!
		})
	const facts = (dialog: Element) =>
		Object.fromEntries(
			[...dialog.querySelectorAll('dt')].map((dt) => [
				dt.textContent,
				dt.nextElementSibling!.textContent,
			])
		)

	it("shows a source library's item's Details in Browse, with its ⋮, and Back returns focus to the tile", async () => {
		const container = await renderPanel(makeShapesSource('added'), () => [])
		await openBrowse(container)
		await viewLibrary('Shapes')
		const tile = await browseTile('Box')
		expect(tile.type).toBe('button')
		act(() => tile.focus())
		act(() => tile.click())

		const dialog = await detailsDialog()
		expect(facts(dialog)).toEqual({ Name: 'Box', Library: 'Shapes' })
		expect(dialog.querySelector('[aria-label="Item options"]')).not.toBeNull()
		expect(dialog.querySelector('.tlui-dialog__header__title')!.textContent).toBe('Box')
		expect(document.querySelectorAll('.tlui-dialog__content')).toHaveLength(1)
		expect(document.querySelector('.tlui-libraries-browse__items')).toBeNull()

		await act(async () =>
			dialog.querySelector<HTMLButtonElement>('.tlui-libraries-browse__back')!.click()
		)
		await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-details')).toBeNull())
		await settle()
		expect(document.activeElement).toBe(await browseTile('Box'))
	})

	it("opens an item's menu on right-click, with Details and the source's item actions", async () => {
		const { library: icons } = makeLibrary('Icons', [])
		const source = makeShapesSource('added')
		await source.createLibrary(icons.name)
		const container = await renderPanel(source, () => [])
		await openBrowse(container)
		await viewLibrary('Shapes')
		const tile = await browseTile('Box')
		await act(async () => {
			tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
		})
		const labels = await vi.waitFor(() => {
			const items = [
				...document.querySelectorAll(
					'.tlui-libraries-menu :is(.tlui-libraries-menu__item, .tlui-menu__submenu__trigger)'
				),
			]
			expect(items.length).toBeGreaterThan(0)
			return items.map((item) => item.textContent)
		})
		expect(labels).toEqual(['Details', 'Move to', 'Copy to', 'Delete'])
		await choose('Details')
		expect(facts(await detailsDialog())).toEqual({ Name: 'Box', Library: 'Shapes' })
	})

	it("shows a host entry's item in a read-only Details, named for the entry", async () => {
		const groups: LibraryBrowseGroup[] = [
			{
				id: 'public',
				label: 'Public libraries',
				entries: [
					{
						id: 'doodles',
						name: 'Doodles',
						itemCount: 1,
						previews: [],
						added: false,
						canAdd: true,
						add: async () => LibraryRecordType.createId('doodles'),
						getItems: async () => [{ id: 'star', name: 'Star' }],
					},
				],
			},
		]
		const container = await renderPanel(new InMemoryLibrarySource(), () => groups)
		await openBrowse(container)
		await viewLibrary('Doodles')
		const tile = await browseTile('Star')
		act(() => tile.click())

		const dialog = await detailsDialog()
		expect(facts(dialog)).toEqual({ Name: 'Star', Library: 'Doodles' })
		expect(dialog.querySelector('[aria-label="Item options"]')).toBeNull()
		expect(dialog.querySelector('button.tlui-libraries-details__name')).toBeNull()
	})

	it("fetches a host entry's items once, though the host lists a new entry each time", async () => {
		const getItems = vi.fn(async () => [{ id: 'star', name: 'Star' }])
		const source = new InMemoryLibrarySource()
		const container = await renderPanel(source, () => [
			{
				id: 'public',
				label: 'Public libraries',
				entries: [
					{
						id: 'doodles',
						name: 'Doodles',
						itemCount: 1,
						previews: [],
						added: false,
						canAdd: true,
						add: async () => LibraryRecordType.createId('doodles'),
						getItems: () => getItems(),
					},
				],
			},
		])
		await openBrowse(container)
		await viewLibrary('Doodles')
		await browseTile('Star')

		await act(async () => void (await source.createLibrary('Another')))
		await settle()
		expect(getItems).toHaveBeenCalledTimes(1)
	})

	it("doesn't call a source library empty while its items load", async () => {
		const shapes = makeLibrary('Shapes', ['Box'])
		const source = new LazySource({
			initial: {
				libraries: [shapes.library],
				items: shapes.items,
				contents: Object.fromEntries(shapes.items.map((item) => [item.id, emptyContent])),
			},
			shownInDocument: [{ libraryId: shapes.library.id, placement: 'added' }],
		})
		const container = await renderPanel(source, () => [])
		await openBrowse(container)
		await viewLibrary('Shapes')
		await vi.waitFor(() =>
			expect(
				document.querySelector('.tlui-libraries-browse__items[aria-busy="true"]')
			).not.toBeNull()
		)
		expect(document.querySelector('.tlui-libraries-browse__empty--view')).toBeNull()

		act(() => source.finish(shapes.library.id))
		await browseTile('Box')
	})
})

it("treats a host's added entry as the source's library it's added as, with that library's menu and rename", async () => {
	const copy = LibraryRecordType.create({ name: 'Doodles', ownerId: 'home' })
	const source = new InMemoryLibrarySource({
		owners: [{ id: 'home', name: 'Home' }],
		defaultOwnerId: 'home',
		initial: { libraries: [copy], items: [], contents: {} },
		shownInDocument: [{ libraryId: copy.id, placement: 'added' }],
	})
	const groups: LibraryBrowseGroup[] = [
		{
			id: 'public',
			label: 'Public libraries',
			entries: [
				{
					id: 'doodles',
					name: 'Doodles',
					itemCount: 0,
					previews: [],
					added: true,
					libraryId: copy.id,
					canAdd: true,
					add: async () => copy.id,
					getItems: async () => [],
				},
			],
		},
	]
	const container = await renderPanel(source, () => groups)
	await openBrowseFromMenu(container)
	expect(document.querySelectorAll('.tlui-libraries-browse__row')).toHaveLength(1)
	const row = browseRow('Doodles')
	await act(async () => {
		row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
	})
	const labels = await vi.waitFor(() => {
		const items = [
			...document.querySelectorAll(
				'.tlui-libraries-menu :is(.tlui-libraries-menu__item, .tlui-menu__submenu__trigger)'
			),
		].map((item) => item.textContent)
		expect(items.length).toBeGreaterThan(0)
		return items
	})
	expect(labels).toEqual(expect.arrayContaining(['Remove from file', 'Rename']))
	act(() => panelEditor!.menus.clearOpenMenus())

	act(() => row.querySelector<HTMLButtonElement>('.tlui-libraries-browse__view')!.click())
	await vi.waitFor(() =>
		expect(document.querySelector('.tlui-libraries-browse__title-rename')!.textContent).toBe(
			'Doodles'
		)
	)
})

describe('libraries inside others', () => {
	function makeNestedLibrary(
		name: string,
		itemNames: string[],
		parent: ReturnType<typeof makeLibrary>
	) {
		const made = makeLibrary(name, itemNames)
		return { ...made, library: { ...made.library, parentId: parent.library.id } }
	}

	const depths = (container: Element) =>
		[...container.querySelectorAll<HTMLElement>('.tlui-libraries-section')].map(
			(section) =>
				`${section.querySelector('.tlui-libraries-panel__toggle')!.textContent}:${
					section.style.getPropertyValue('--tlui-libraries-section-depth') || '0'
				}`
		)

	it('lists each library after the one it is in, indented a level for each, top levels in order', async () => {
		const kit = makeLibrary('Kit', ['Box'])
		const icons = makeNestedLibrary('Icons', ['Arrow'], kit)
		const arrows = makeNestedLibrary('Arrows', ['Left'], icons)
		const other = makeLibrary('Other', ['Star'])
		const container = await renderPanel(
			makeSource(InMemoryLibrarySource, [arrows, other, icons, kit])
		)

		await vi.waitFor(() =>
			expect(depths(container)).toEqual(['Other:0', 'Kit:0', 'Icons:1', 'Arrows:2'])
		)
		expect(tileLabels(container)).toEqual(['Star', 'Box', 'Arrow', 'Left'])
	})
})

describe('a burst of changes', () => {
	// Each change lands a microtask after the last, the way a batch of writes or a sync catch-up
	// reaches the panel. React only counts nested updates outside act().
	async function oneMicrotaskApart(count: number, change: (i: number) => void) {
		const actEnvironment = (globalThis as any).IS_REACT_ACT_ENVIRONMENT
		;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false
		try {
			for (let i = 0; i < count; i++) {
				change(i)
				await Promise.resolve()
			}
			await new Promise((resolve) => setTimeout(resolve, 200))
		} finally {
			;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = actEnvironment
		}
	}

	it(
		'keeps the panel up while many libraries are created and then deleted',
		{ timeout: 20_000 },
		async () => {
			const source = new InMemoryLibrarySource()
			const container = await renderPanel(source)
			const sections = () => container.querySelectorAll('.tlui-libraries-section').length

			await oneMicrotaskApart(60, (i) => void source.createLibrary(`Library ${i}`))
			expect(sections()).toBe(60)

			const libraries = source.getLibraries()
			await oneMicrotaskApart(libraries.length, (i) => void source.deleteLibrary(libraries[i].id))
			expect(container.querySelector('.tlui-libraries-panel')).not.toBeNull()
			expect(sections()).toBe(0)
		}
	)

	it(
		'keeps the panel up through a burst after a library menu has been opened and closed',
		{ timeout: 20_000 },
		async () => {
			const source = new InMemoryLibrarySource()
			const icons = await source.createLibrary('Icons')
			const container = await renderPanel(source)
			act(() => panelEditor!.menus.addOpenMenu(`libraries-library-menu-${icons.id}`))
			await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-menu')).not.toBeNull())
			act(() => panelEditor!.menus.clearOpenMenus())
			await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-menu')).toBeNull())
			await vi.waitFor(() =>
				expect(container.querySelector('.tlui-libraries-section button[data-state]')).toBeNull()
			)

			const names = () =>
				[...container.querySelectorAll('.tlui-libraries-panel__toggle')]
					.map((el) => el.textContent)
					.sort()
			await oneMicrotaskApart(60, (i) => void source.createLibrary(`Library ${i}`))
			expect(names()).toEqual(
				['Icons', ...Array.from({ length: 60 }, (_, i) => `Library ${i}`)].sort()
			)
			const libraries = source.getLibraries()
			await oneMicrotaskApart(
				libraries.length,
				(i) => void source.renameLibrary(libraries[i].id, `Renamed ${i}`)
			)
			expect(names()).toEqual(Array.from({ length: 61 }, (_, i) => `Renamed ${i}`).sort())
		}
	)

	it(
		'keeps the panel up while many items are added to one library',
		{ timeout: 20_000 },
		async () => {
			const source = new InMemoryLibrarySource()
			const library = await source.createLibrary('Icons')
			const container = await renderPanel(source)
			await oneMicrotaskApart(
				60,
				(i) => void source.addItem(library.id, { name: `Item ${i}`, content: emptyContent })
			)
			expect(container.querySelector('.tlui-libraries-panel')).not.toBeNull()
			expect(
				container.querySelectorAll('.tlui-libraries-tile__button:not([aria-label="Add selection"])')
					.length
			).toBe(60)
		}
	)
})

it("opens a library's menu from the keyboard before it has ever been opened", async () => {
	const source = new InMemoryLibrarySource()
	await source.createLibrary('Icons')
	const container = await renderPanel(source)
	const trigger = container.querySelector<HTMLButtonElement>(
		'.tlui-libraries-section [aria-label="Library options"]'
	)!
	expect(document.querySelector('.tlui-libraries-menu')).toBeNull()
	trigger.focus()
	act(() => {
		trigger.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
		)
	})
	await vi.waitFor(() => expect(document.querySelector('.tlui-libraries-menu')).not.toBeNull())
})

describe('the header search', () => {
	const searchButton = (container: Element) =>
		container.querySelector<HTMLButtonElement>('.tlui-libraries-panel__search-button')
	const openSearch = async (container: Element) => {
		act(() => searchButton(container)!.click())
		const input = await findInput(container.querySelector('.tlui-libraries-panel > header')!)
		await vi.waitFor(() => expect(document.activeElement).toBe(input))
		return input
	}

	it('returns focus to search when the empty input blurs to the clear button', async () => {
		const container = await renderPanel(
			makeSource(InMemoryLibrarySource, [makeLibrary('Shapes', [])])
		)
		const input = await openSearch(container)
		const clear = container.querySelector<HTMLButtonElement>('.tlui-libraries-search__clear')!
		// As a click on the ✕ does: the empty field blurs towards it, which closes the search.
		act(() => clear.focus())
		expect(input.isConnected).toBe(false)
		await vi.waitFor(() => expect(document.activeElement).toBe(searchButton(container)))
	})

	it('hands focus back to the search button when the empty field loses focus to nothing', async () => {
		const container = await renderPanel(
			makeSource(InMemoryLibrarySource, [makeLibrary('Shapes', [])])
		)
		const input = await openSearch(container)
		act(() => input.blur())
		await vi.waitFor(() => expect(document.activeElement).toBe(searchButton(container)))
	})

	it('leaves focus where it went when the empty field loses it to something else', async () => {
		const container = await renderPanel(
			makeSource(InMemoryLibrarySource, [makeLibrary('Shapes', [])])
		)
		await openSearch(container)
		const toggle = container.querySelector<HTMLButtonElement>('.tlui-libraries-panel__toggle')!
		act(() => toggle.focus())
		await vi.waitFor(() => expect(searchButton(container)).not.toBeNull())
		expect(document.activeElement).toBe(toggle)
	})

	it('stays closed when libraries come back after the last one went while it was open', async () => {
		const shapes = makeLibrary('Shapes', [])
		const source = makeSource(InMemoryLibrarySource, [shapes])
		const container = await renderPanel(source)
		await openSearch(container)
		await act(() => source.deleteLibrary(shapes.library.id))
		await vi.waitFor(() => expect(container.querySelector('.tlui-libraries-search')).toBeNull())
		await act(async () => void (await source.createLibrary('Icons')))
		await vi.waitFor(() => expect(searchButton(container)).not.toBeNull())
		expect(container.querySelector('.tlui-libraries-search')).toBeNull()
	})
})

describe("Browse when the user's workspace has no libraries", () => {
	const publicGroups = (): LibraryBrowseGroup[] => [
		{
			id: 'public',
			label: 'Public libraries',
			entries: [
				{
					id: 'doodles',
					name: 'Doodles',
					itemCount: 0,
					previews: [],
					added: false,
					canAdd: true,
					add: async () => LibraryRecordType.createId('doodles'),
				},
			],
		},
	]

	it('says so in its group, above the public ones', async () => {
		const source = new InMemoryLibrarySource({
			owners: [{ id: 'home', name: 'My workspace' }],
			defaultOwnerId: 'home',
			shownInDocument: [],
		})
		const container = await renderPanel(source, publicGroups)
		await openBrowseFromMenu(container)
		const empty = await vi.waitFor(() => {
			const el = document.querySelector('.tlui-libraries-browse__no-libraries')
			expect(el).not.toBeNull()
			return el!
		})
		expect(empty.querySelector('.tlui-libraries-browse__no-libraries-label')!.textContent).toBe(
			'No libraries yet'
		)
		const [own, publicGroup] = document.querySelectorAll('.tlui-libraries-browse__group')
		expect(own.getAttribute('aria-label')).toBe('My workspace')
		expect(own.contains(empty)).toBe(true)
		expect(publicGroup.getAttribute('aria-label')).toBe('Public libraries')
	})

	it("says what the host's getNoLibrariesLabel gives for the owner", async () => {
		const source = new InMemoryLibrarySource({
			owners: [{ id: 'home', name: 'My workspace' }],
			defaultOwnerId: 'home',
			shownInDocument: [],
		})
		const getNoLibrariesLabel = vi.fn(() => 'No workspace libraries')
		const container = await renderPanel(source, publicGroups, [], { getNoLibrariesLabel })
		await openBrowseFromMenu(container)
		const label = await vi.waitFor(() => {
			const el = document.querySelector('.tlui-libraries-browse__no-libraries-label')
			expect(el).not.toBeNull()
			return el!
		})
		expect(label.textContent).toBe('No workspace libraries')
		expect(getNoLibrariesLabel).toHaveBeenCalledWith({ id: 'home', name: 'My workspace' })
	})

	it('drops the empty state once the workspace has a library', async () => {
		const source = new InMemoryLibrarySource({
			owners: [{ id: 'home', name: 'My workspace' }],
			defaultOwnerId: 'home',
			shownInDocument: [],
		})
		const container = await renderPanel(source, publicGroups)
		await openBrowseFromMenu(container)
		await vi.waitFor(() =>
			expect(document.querySelector('.tlui-libraries-browse__no-libraries')).not.toBeNull()
		)
		await act(async () => {
			await source.createLibrary('Icons', { ownerId: 'home' })
		})
		await vi.waitFor(() =>
			expect(document.querySelector('.tlui-libraries-browse__no-libraries')).toBeNull()
		)
	})
})
