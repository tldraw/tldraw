import { getIndexAbove, promiseWithResolve, ZERO_INDEX_KEY } from '@tldraw/utils'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
	atom,
	createTLStore,
	defaultBindingUtils,
	defaultShapeUtils,
	Editor,
	AssetUrlsProvider,
	EditorContext,
	LibraryRecordType,
	setInLocalStorage,
	type TLLibraryId,
} from 'tldraw'
import { InMemoryLibrarySource } from '../lib/InMemoryLibrarySource'
import type { LibrarySource } from '../lib/LibrarySource'
import { LibraryItemRecordType, type TLLibraryItem, type TLLibraryItemContent } from '../lib/schema'
import { getItemPreviewUrl } from './item-previews'
import { collapsedLibraryIds } from './state'
import { useLibraries } from './use-libraries'
import { registerLibrarySource, useLibraryCan } from './use-library-can'
import { useLibraryCollapsed } from './use-library-collapsed'
import { useLibraryItemOrder } from './use-library-item-order'
import { useLibraryItems } from './use-library-items'
import { useLibraryThumbnailUrls } from './use-library-thumbnail-urls'

const assetUrls = {
	fonts: { tldraw_draw: 'https://fonts.example/draw.woff2' },
	icons: {},
	embedIcons: {},
	translations: {},
} as any

const renderItemPreview = vi.hoisted(() =>
	vi.fn(async (..._args: unknown[]): Promise<Blob | null> => null)
)
vi.mock('./render-item-preview', () => ({ renderItemPreview }))

const library = LibraryRecordType.create({ name: 'Shapes' })
const content: TLLibraryItemContent = {
	formatVersion: 1,
	content: { shapes: [], bindings: [], rootShapeIds: [], assets: [], schema: {} as any },
}

let lastIndex = ZERO_INDEX_KEY
function makeItem(name: string, createdAt: number, partial: Partial<TLLibraryItem> = {}) {
	lastIndex = getIndexAbove(lastIndex)
	const index = lastIndex
	return LibraryItemRecordType.create({ libraryId: library.id, index, name, createdAt, ...partial })
}

function makeSource(items: TLLibraryItem[], options: { can?(): boolean; id?: string } = {}) {
	return new InMemoryLibrarySource({
		id: options.id ?? 'test',
		can: options.can,
		initial: {
			libraries: [library],
			items,
			contents: Object.fromEntries(items.map((item) => [item.id, content])),
		},
	})
}

let container: HTMLDivElement
let root: Root
let editor: Editor

beforeAll(() => {
	;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
	globalThis.ResizeObserver ??= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	} as unknown as typeof ResizeObserver
})

beforeEach(() => {
	container = document.createElement('div')
	document.body.appendChild(container)
	root = createRoot(container)
	editor = new Editor({
		shapeUtils: defaultShapeUtils,
		bindingUtils: defaultBindingUtils,
		tools: [],
		store: createTLStore({ shapeUtils: defaultShapeUtils, bindingUtils: defaultBindingUtils }),
		getContainer: () => container,
	})
})

afterEach(() => {
	act(() => root.unmount())
	editor.dispose()
	container.remove()
})

/** Renders `useHook` inside an editor and returns a getter for its latest result. */
function renderHook<T>(useHook: () => T) {
	const result: { current?: T } = {}
	function Probe() {
		result.current = useHook()
		return null
	}
	act(() => {
		root.render(
			<AssetUrlsProvider assetUrls={assetUrls}>
				<AssetUrlsProvider assetUrls={assetUrls}>
					<EditorContext.Provider value={editor}>
						<Probe />
					</EditorContext.Provider>
				</AssetUrlsProvider>
			</AssetUrlsProvider>
		)
	})
	return () => result.current as T
}

describe('useLibraries', () => {
	it('lists the source’s libraries and follows changes', async () => {
		const source = makeSource([])
		const libraries = renderHook(() => useLibraries(source))
		expect(libraries().map((l) => l.name)).toEqual(['Shapes'])
		await act(() => source.createLibrary('Icons'))
		expect(libraries().map((l) => l.name)).toEqual(['Shapes', 'Icons'])
	})
})

describe('useLibraryItems', () => {
	const items = [makeItem('Box', 1), makeItem('Arrow', 3), makeItem('Circle', 2)]

	it('keeps the source’s order by default', () => {
		const source = makeSource(items)
		const result = renderHook(() => useLibraryItems(source, library.id))
		expect(result().map((i) => i.name)).toEqual(['Box', 'Arrow', 'Circle'])
	})

	it('orders by name or date, reversed if asked', () => {
		const source = makeSource(items)
		const byName = renderHook(() => useLibraryItems(source, library.id, { ordering: 'name' }))
		expect(byName().map((i) => i.name)).toEqual(['Arrow', 'Box', 'Circle'])
		const newest = renderHook(() =>
			useLibraryItems(source, library.id, { ordering: 'newest', reversed: true })
		)
		expect(newest().map((i) => i.name)).toEqual(['Box', 'Circle', 'Arrow'])
	})

	it('follows items being added', async () => {
		const source = makeSource([])
		const result = renderHook(() => useLibraryItems(source, library.id))
		expect(result()).toEqual([])
		await act(() => source.addItem(library.id, { name: 'Box', content }))
		expect(result().map((i) => i.name)).toEqual(['Box'])
	})
})

describe('useLibraryItemOrder', () => {
	it('defaults to the source’s order and shares a choice between callers', () => {
		const source = makeSource([], { id: 'shared' })
		const result = renderHook(() => ({
			a: useLibraryItemOrder(source),
			b: useLibraryItemOrder(source),
		}))
		expect(result().a).toMatchObject({ ordering: 'source', reversed: false })
		act(() => result().a.setOrdering('name'))
		act(() => result().a.setReversed(true))
		expect(result().b).toMatchObject({ ordering: 'name', reversed: true })
	})

	it('reads a stale stored ordering as the default', () => {
		const source = makeSource([], { id: 'stale' })
		setInLocalStorage(
			'tldraw-libraries-item-order:stale',
			JSON.stringify({ orderingId: 'gone', reversed: false })
		)
		const result = renderHook(() => useLibraryItemOrder(source))
		expect(result().ordering).toBe('source')
	})
})

describe('useLibraryThumbnailUrls', () => {
	it('gives each item its own thumbnail for the colour mode, undefined for none', () => {
		const withThumb = makeItem('Box', 1, {
			thumbnail: { light: 'https://x/light.png', dark: 'https://x/dark.png' },
		})
		const without = makeItem('Bare', 2)
		const source = makeSource([withThumb, without])
		const urls = renderHook(() => useLibraryThumbnailUrls(source, [withThumb, without]))
		expect(urls()).toEqual({ [withThumb.id]: 'https://x/light.png', [without.id]: undefined })
		act(() => editor.user.updateUserPreferences({ colorScheme: 'dark' }))
		expect(urls()[withThumb.id]).toBe('https://x/dark.png')
	})

	it('renders a preview for an item without a thumbnail, and only for that item', async () => {
		renderItemPreview.mockResolvedValue(new Blob(['png']))
		URL.createObjectURL = vi.fn(() => 'blob:preview')
		const withThumb = makeItem('Box', 1, { thumbnail: 'https://x/box.png' })
		const without = makeItem('Bare', 2)
		const source = makeSource([withThumb, without])
		const urls = renderHook(() => useLibraryThumbnailUrls(source, [withThumb, without]))
		await vi.waitFor(async () => {
			await act(async () => {})
			expect(urls()[without.id]).toBe('blob:preview')
		})
		expect(urls()[withThumb.id]).toBe('https://x/box.png')
		expect(renderItemPreview).toHaveBeenCalledTimes(1)
		expect(renderItemPreview).toHaveBeenCalledWith(editor, content.content, {
			darkMode: editor.getColorMode() === 'dark',
			themeId: editor.getCurrentThemeId(),
			fontAssetUrls: assetUrls.fonts,
		})
		renderItemPreview.mockResolvedValue(null)
	})

	it('stops rendering previews once nobody is showing them', async () => {
		renderItemPreview.mockClear()
		const first = promiseWithResolve<Blob | null>()
		renderItemPreview.mockReturnValueOnce(first)
		const items = [makeItem('A', 1), makeItem('B', 2), makeItem('C', 3), makeItem('D', 4)]
		const last = makeItem('Queue marker', 5)
		const source = makeSource([...items, last])
		renderHook(() => useLibraryThumbnailUrls(source, items))
		await vi.waitFor(() => expect(renderItemPreview).toHaveBeenCalledTimes(1))
		act(() => root.render(null))
		first.resolve(null)
		// This job runs after all of the unmounted hook's requests have left the queue.
		const done = vi.fn(async () => null)
		await getItemPreviewUrl(
			editor,
			source,
			last,
			{ theme: editor.getCurrentTheme(), darkMode: false },
			done
		)
		expect(done).toHaveBeenCalledTimes(1)
		expect(renderItemPreview).toHaveBeenCalledTimes(1)
	})

	it("drops one source's previews when the hook switches to another source", async () => {
		let next = 0
		URL.createObjectURL = vi.fn(() => `blob:${++next}`)
		renderItemPreview.mockClear()
		renderItemPreview.mockResolvedValueOnce(new Blob(['a'])).mockResolvedValue(null)
		const item = makeItem('Bare', 1)
		const sourceA = makeSource([item])
		const sourceB = makeSource([item])
		let result: Record<string, string | undefined> = {}
		let setSource!: (source: LibrarySource) => void
		function Probe() {
			const [source, set] = useState<LibrarySource>(sourceA)
			setSource = set
			result = useLibraryThumbnailUrls(source, [item])
			return null
		}
		act(() => {
			root.render(
				<AssetUrlsProvider assetUrls={assetUrls}>
					<EditorContext.Provider value={editor}>
						<Probe />
					</EditorContext.Provider>
				</AssetUrlsProvider>
			)
		})
		await vi.waitFor(async () => {
			await act(async () => {})
			expect(result[item.id]).toBe('blob:1')
		})
		act(() => setSource(sourceB))
		await vi.waitFor(() => expect(renderItemPreview).toHaveBeenCalledTimes(2))
		await act(async () => {})
		expect(result[item.id]).toBeUndefined()
		renderItemPreview.mockReset()
		renderItemPreview.mockResolvedValue(null)
	})

	it("renders previews again when the active theme's definition changes under the same id", async () => {
		renderItemPreview.mockClear()
		renderItemPreview.mockResolvedValue(new Blob(['png']))
		URL.createObjectURL = vi.fn(() => 'blob:preview')
		const item = makeItem('Bare', 1)
		const source = makeSource([item])
		renderHook(() => useLibraryThumbnailUrls(source, [item]))
		await vi.waitFor(() => expect(renderItemPreview).toHaveBeenCalledTimes(1))
		const id = editor.getCurrentThemeId()
		act(() =>
			editor.updateThemes((themes) => ({
				...themes,
				[id]: { ...themes[id]!, fontSize: 99 } as any,
			}))
		)
		await vi.waitFor(async () => {
			await act(async () => {})
			expect(renderItemPreview).toHaveBeenCalledTimes(2)
		})
		renderItemPreview.mockResolvedValue(null)
	})

	it('clears the light preview URL when rendering in dark mode fails', async () => {
		renderItemPreview.mockReset()
		renderItemPreview.mockImplementation(async (_editor, _content, options) =>
			(options as { darkMode: boolean }).darkMode ? null : new Blob(['light'])
		)
		URL.createObjectURL = vi.fn(() => 'blob:light')
		editor.user.updateUserPreferences({ colorScheme: 'light' })
		const item = makeItem('Bare', 1)
		const source = makeSource([item])
		const urls = renderHook(() => useLibraryThumbnailUrls(source, [item]))
		await vi.waitFor(async () => {
			await act(async () => {})
			expect(urls()[item.id]).toBe('blob:light')
		})
		act(() => editor.user.updateUserPreferences({ colorScheme: 'dark' }))
		await vi.waitFor(() => expect(renderItemPreview).toHaveBeenCalledTimes(2))
		await act(async () => {})
		expect(urls()[item.id]).toBeUndefined()
		renderItemPreview.mockReset()
		renderItemPreview.mockResolvedValue(null)
	})

	function makeResolvingSource() {
		const a = makeItem('A', 1)
		const b = makeItem('B', 2)
		const widths: number[] = []
		const source: LibrarySource = Object.assign(makeSource([a, b]), {
			resolveThumbnail: (item: TLLibraryItem, context: { width: number }) => {
				widths.push(context.width)
				return item.id === a.id ? `https://x/${context.width}.png` : null
			},
		})
		return { source, a, b, widths }
	}

	it('asks the source for URLs sized to the container’s tiles, giving undefined for null', () => {
		const { source, a, b, widths } = makeResolvingSource()
		const tiles = document.createElement('div')
		const thumbnail = document.createElement('div')
		thumbnail.className = 'tlui-libraries-tile__thumbnail'
		Object.defineProperty(thumbnail, 'offsetWidth', { value: 200 })
		tiles.appendChild(thumbnail)
		const urls = renderHook(() => useLibraryThumbnailUrls(source, [a, b], { container: tiles }))
		expect(urls()).toEqual({ [a.id]: 'https://x/256.png', [b.id]: undefined })
		expect(widths.at(-1)).toBe(256)
	})

	it('sizes URLs for a width it is given, rounded up to a power of two', () => {
		const { source, a, b, widths } = makeResolvingSource()
		const urls = renderHook(() => useLibraryThumbnailUrls(source, [a, b], { width: 300 }))
		expect(urls()[a.id]).toBe('https://x/512.png')
		expect(widths).toEqual([512, 512])
	})

	it('sizes URLs for the panel’s tiles when there is no tile to measure', () => {
		const { source, a, b, widths } = makeResolvingSource()
		const urls = renderHook(() =>
			useLibraryThumbnailUrls(source, [a, b], { container: document.createElement('div') })
		)
		expect(urls()[a.id]).toBe('https://x/128.png')
		expect(widths).toEqual([128, 128])
	})
})

describe('useLibraryCan', () => {
	it('answers as the source does and follows its answer', () => {
		const allowed = atom('allowed', false)
		const source = makeSource([], { can: () => allowed.get() })
		const can = renderHook(() =>
			useLibraryCan(source, 'create-library-items', { items: [{ libraryId: library.id }] })
		)
		expect(can()).toBe(false)
		act(() => allowed.set(true))
		expect(can()).toBe(true)
		const missing = renderHook(() =>
			useLibraryCan(source, 'create-library-items', {
				items: [{ libraryId: 'library:missing' as TLLibraryId }],
			})
		)
		expect(missing()).toBe(false)
	})

	it('refuses what a host permission handler refuses, and follows it', () => {
		const mine = makeItem('Mine', 1, { meta: { owner: 'me' } })
		const theirs = makeItem('Theirs', 2, { meta: { owner: 'them' } })
		const source = makeSource([mine, theirs])
		const can = renderHook(() => ({
			mine: useLibraryCan(source, 'delete-library-items', { items: [mine] }),
			theirs: useLibraryCan(source, 'delete-library-items', { items: [theirs] }),
			rename: useLibraryCan(source, 'update-library-items', { items: [theirs] }),
		}))
		expect(can()).toEqual({ mine: true, theirs: true, rename: true })
		let remove = () => {}
		act(() => {
			remove = editor.registerPermissionHandler(
				'delete-library-items',
				(data) => !data || data.items.every((item) => item.meta.owner === 'me')
			)
		})
		expect(can()).toEqual({ mine: true, theirs: false, rename: true })
		act(() => remove())
		expect(can()).toEqual({ mine: true, theirs: true, rename: true })
	})

	it('still refuses what the source refuses when a host handler allows it', () => {
		const source = makeSource([], { can: () => false })
		act(() => void editor.registerPermissionHandler('create-library-items', () => true))
		const can = renderHook(() =>
			useLibraryCan(source, 'create-library-items', { items: [{ libraryId: library.id }] })
		)
		expect(can()).toBe(false)
	})
})

describe('registerLibrarySource', () => {
	const data = { items: [{ libraryId: library.id }] }

	it('has the editor answer for the source until every registration is removed', () => {
		const source = makeSource([], { can: () => false })
		expect(editor.can('create-library-items', data)).toBe(true)
		const first = registerLibrarySource(editor, source)
		const second = registerLibrarySource(editor, source)
		expect(editor.can('create-library-items', data)).toBe(false)
		first()
		first()
		expect(editor.can('create-library-items', data)).toBe(false)
		second()
		expect(editor.can('create-library-items', data)).toBe(true)
	})

	it('asks a source registered twice once', () => {
		const can = vi.fn(() => true)
		const source = makeSource([], { can })
		registerLibrarySource(editor, source)
		registerLibrarySource(editor, source)
		editor.can('create-library-items', data)
		expect(can).toHaveBeenCalledTimes(1)
	})

	it('stops the UI offering what the source refuses once the hook unmounts', () => {
		const source = makeSource([], { can: () => false })
		renderHook(() => useLibraryCan(source, 'create-library-items', data))
		expect(editor.can('create-library-items', data)).toBe(false)
		act(() => root.render(null))
		expect(editor.can('create-library-items', data)).toBe(true)
	})
})

describe('useLibraryCollapsed', () => {
	it('reads and sets the editor’s collapsed libraries', () => {
		const result = renderHook(() => useLibraryCollapsed(library.id))
		expect(result()[0]).toBe(false)
		act(() => result()[1](true))
		expect(result()[0]).toBe(true)
		expect(collapsedLibraryIds.get(editor)).toEqual([library.id])
		act(() => result()[1](false))
		expect(collapsedLibraryIds.get(editor)).toEqual([])
	})
})
