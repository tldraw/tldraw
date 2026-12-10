import { react } from '@tldraw/state'
import { MediaHelpers, getIndexAbove, getIndexBetween, type IndexKey } from '@tldraw/utils'
import {
	AssetRecordType,
	librarySchemaRecords,
	createLibraryItemContentId,
	createShapeId,
	createTLSchema,
	createTLStore,
	defaultAssetUtils,
	defaultBindingUtils,
	defaultShapeUtils,
	Editor,
	type TLAssetStore,
	type TLLibraryItemContentRecord,
	type TLLibraryItemRecord,
	type TLImageAsset,
	type TLRecord,
	LibraryRecordType,
} from 'tldraw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BoardLibrarySource } from './BoardLibrarySource'
import { CompositeLibrarySource } from './CompositeLibrarySource'
import { copyLibrary } from './copyLibrary'
import { InMemoryLibrarySource } from './InMemoryLibrarySource'
import { LibraryNotFoundError, LibraryPermissionError } from './LibrarySource'
import {
	sourceAllows,
	type LibrarySource,
	type TLLibraryCheck,
	type TLLibraryPermission,
	type TLLibraryPermissions,
} from './LibrarySource'
import {
	CURRENT_ITEM_CONTENT_FORMAT_VERSION,
	LibraryItemContentTooNewError,
	LibraryItemRecordType,
	type TLLibraryItem,
	type TLLibraryItemContent,
} from './schema'
import { whenItemsStored } from './whenItemsStored'

// Whether the source's state leaves room for a change, as it checks before each write.
const allows = <P extends TLLibraryPermission>(
	source: LibrarySource,
	permission: P,
	data?: TLLibraryPermissions[P]
) => sourceAllows(source, { permission, data } as TLLibraryCheck)

// An add, once its items are stored as well as listed.
async function added<T extends TLLibraryItem | TLLibraryItem[]>(adding: Promise<T>) {
	const result = await adding
	await whenItemsStored((Array.isArray(result) ? result : [result]).map((item) => item.id))
	return result
}

let editors: Editor[] = []

// The thumbnails are read as a pasted image is, which jsdom can't decode.
beforeEach(() => {
	vi.spyOn(MediaHelpers, 'getImageSize').mockResolvedValue({ w: 512, h: 256, pixelRatio: 1 })
})

afterEach(() => {
	vi.restoreAllMocks()
	for (const editor of editors) editor.dispose()
	editors = []
})

// An asset store that keeps uploads in memory, at URLs it resolves with a marker so tests can tell
// a resolved URL from a stored src.
function makeAssetStore() {
	const uploads = new Map<string, Blob>()
	const store: TLAssetStore = {
		upload: async (asset, file) => {
			const src = `https://uploads.example/${asset.id}`
			uploads.set(src, file)
			return { src }
		},
		resolve: async (asset) => (asset.props.src ? `${asset.props.src}?resolved` : null),
		remove: async (ids) => {
			for (const id of ids) uploads.delete(`https://uploads.example/${id}`)
		},
	}
	return { store, uploads }
}

// An asset store whose uploads wait until the test lets each one finish or fail.
function makeHeldAssetStore() {
	const assets = makeAssetStore()
	const upload = assets.store.upload
	const held: { name: string; finish(): void; fail(error: Error): void }[] = []
	assets.store.upload = (asset, file, signal) =>
		new Promise((resolve, reject) => {
			held.push({
				name: file instanceof File ? file.name : '',
				finish: () => resolve(upload(asset, file, signal)),
				fail: reject,
			})
		})
	return { ...assets, held }
}

function makeEditor(
	records: typeof librarySchemaRecords | undefined = librarySchemaRecords,
	assets = makeAssetStore()
) {
	const editor = new Editor({
		store: createTLStore({ schema: createTLSchema({ records }), assets: assets.store }),
		shapeUtils: defaultShapeUtils,
		bindingUtils: defaultBindingUtils,
		assetUtils: defaultAssetUtils,
		tools: [],
		getContainer: () => document.body,
	})
	// What tldraw's handler for a pasted file does, without decoding the image.
	editor.registerExternalAssetHandler('file', async ({ file, assetId }) => {
		const asset = AssetRecordType.create({
			id: assetId,
			type: 'image',
			props: {
				name: file.name,
				src: null,
				w: 512,
				h: 256,
				mimeType: file.type,
				isAnimated: false,
			},
		})
		const { src } = await editor.uploadAsset(asset, file)
		return { ...asset, props: { ...asset.props, src } } as TLImageAsset
	})
	editors.push(editor)
	return editor
}

const png = (text = 'png') => new Blob([text], { type: 'image/png' })

const assetId = AssetRecordType.createId('photo')

function photoAsset(): TLImageAsset {
	return AssetRecordType.create({
		id: assetId,
		type: 'image',
		props: {
			name: 'photo.png',
			src: 'https://example.com/photo.png',
			w: 100,
			h: 80,
			mimeType: 'image/png',
			isAnimated: false,
		},
		meta: { fileId: 'file-a' },
	}) as TLImageAsset
}

// An image shape on the page, and its asset in the document.
function addImage(editor: Editor) {
	const id = createShapeId()
	editor.createAssets([photoAsset()])
	editor.createShape({ id, type: 'image', x: 10, y: 20, props: { assetId, w: 100, h: 80 } })
	return id
}

function contentOf(editor: Editor, ids: ReturnType<typeof createShapeId>[]): TLLibraryItemContent {
	return {
		formatVersion: CURRENT_ITEM_CONTENT_FORMAT_VERSION,
		content: editor.getContentFromCurrentPage(ids)!,
	}
}

const allOfType = (editor: Editor, typeName: string) =>
	editor.store.allRecords().filter((r) => r.typeName === (typeName as TLRecord['typeName']))

describe('BoardLibrarySource', () => {
	it("refuses a store that doesn't register the library records", () => {
		expect(() => new BoardLibrarySource(makeEditor({} as any))).toThrow(
			/register librarySchemaRecords/
		)
	})

	it('keeps libraries as records in the document', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('Kit')
		await source.renameLibrary(library.id, 'Board kit')
		expect(source.getLibraries()).toEqual([{ ...library, name: 'Board kit' }])
		const stored: Record<string, unknown> = editor.getSnapshot().document.store
		expect(stored[library.id]).toMatchObject({ name: 'Board kit' })
	})

	it('houses its libraries in the document, which never adds or removes them', async () => {
		const source = new BoardLibrarySource(makeEditor())
		const library = await source.createLibrary('Kit')
		expect(source.getLibraryPlacement(library.id)).toBe('housed')
		expect(source.getLibraryPlacement(LibraryRecordType.createId('nope'))).toBeUndefined()
		expect(allows(source, 'update-document-libraries', { libraries: [library] })).toBe(false)
	})

	it('stores the meta a new library is given', async () => {
		const source = new BoardLibrarySource(makeEditor())
		const library = await source.createLibrary('Kit', { meta: { packId: 'shapes' } })
		expect(library.meta).toEqual({ packId: 'shapes' })
		expect(source.getLibraries()).toEqual([library])
	})

	it('stores the meta an item is given on its record', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('Kit')
		const item = await added(
			source.addItem(library.id, {
				content: contentOf(editor, [addImage(editor)]),
				meta: { category: 'Photos' },
			})
		)
		expect(item.meta).toEqual({ category: 'Photos' })
		expect(editor.store.get(item.id as any)).toMatchObject({ meta: { category: 'Photos' } })
	})

	it('updates an item’s name and meta on its record', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('Kit')
		const item = await added(
			source.addItem(library.id, {
				content: contentOf(editor, [addImage(editor)]),
				meta: { category: 'Photos' },
			})
		)
		await source.updateItem(item.id, { name: 'Cat', meta: { starred: true } })
		expect(editor.store.get(item.id as any)).toMatchObject({
			name: 'Cat',
			meta: { category: 'Photos', starred: true },
		})
	})

	it("refuses an owner, since the board doesn't track them", async () => {
		const source = new BoardLibrarySource(makeEditor())
		await expect(source.createLibrary('Kit', { ownerId: 'acme' })).rejects.toThrow(
			LibraryNotFoundError
		)
		expect(source.getLibraries()).toEqual([])
	})

	it('allows no owner for a new library, since the board tracks none', async () => {
		const source = new BoardLibrarySource(makeEditor())
		const library = await source.createLibrary('Kit')
		expect(allows(source, 'create-libraries', { libraries: [{}, { parentId: library.id }] })).toBe(
			true
		)
		expect(allows(source, 'create-libraries', { libraries: [{ ownerId: 'home' }] })).toBe(false)
	})

	it('allows adding items only to a library on the board', async () => {
		const source = new BoardLibrarySource(makeEditor())
		const library = await source.createLibrary('Kit')
		expect(allows(source, 'create-library-items', { items: [{ libraryId: library.id }] })).toBe(
			true
		)
		expect(
			allows(source, 'create-library-items', {
				items: [{ libraryId: 'library:missing' as typeof library.id }],
			})
		).toBe(false)
	})

	it('stores content apart from the item, naming the assets the board already has', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const imageId = addImage(editor)
		const library = await source.createLibrary('Photos')
		const item = await added(
			source.addItem(library.id, {
				name: 'Photo',
				content: contentOf(editor, [imageId]),
			})
		)

		expect(source.getItems(library.id)).toEqual([item])
		const stored = editor.store.get(
			createLibraryItemContentId(item.id) as any
		) as unknown as TLLibraryItemContentRecord
		expect(stored.itemId).toBe(item.id)
		expect(stored.assetIds).toEqual([assetId])
		expect(stored.content).not.toHaveProperty('assets')
		expect(allOfType(editor, 'asset')).toHaveLength(1)
	})

	it('adds assets the board lacks as top-level asset records', async () => {
		const from = makeEditor()
		const content = contentOf(from, [addImage(from)])

		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('Photos')
		await added(source.addItem(library.id, { content }))

		expect(allOfType(editor, 'asset')).toEqual([photoAsset()])
	})

	it('loads content with its assets from the document, and placing it reuses them', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const imageId = addImage(editor)
		const library = await source.createLibrary('Photos')
		const item = await added(source.addItem(library.id, { content: contentOf(editor, [imageId]) }))
		editor.deleteShape(imageId)

		const { content } = await source.getItemContent(item.id)
		expect(content.assets).toEqual([photoAsset()])
		expect(content.schema).toEqual(editor.store.schema.serialize())

		editor.putContentOntoCurrentPage(content, { select: true })
		const [placed] = editor.getCurrentPageShapes()
		expect(placed).toMatchObject({ type: 'image', props: { assetId } })
		expect(allOfType(editor, 'asset')).toEqual([photoAsset()])
	})

	it('migrates content saved at an older schema when loading it', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const imageId = addImage(editor)
		const library = await source.createLibrary('Photos')
		const item = await added(source.addItem(library.id, { content: contentOf(editor, [imageId]) }))
		const contentId = createLibraryItemContentId(item.id)
		const stored = editor.store.get(contentId as any) as unknown as TLLibraryItemContentRecord
		// The image shape's earliest version, before url, altText and flip props existed.
		const {
			url: _u,
			altText: _a,
			flipX: _x,
			flipY: _y,
			...oldProps
		} = stored.content.shapes[0].props as any
		const schema = structuredClone(stored.content.schema) as any
		schema.sequences['com.tldraw.shape.image'] = 0
		editor.store.put([
			{
				...stored,
				content: {
					...stored.content,
					schema,
					shapes: [{ ...stored.content.shapes[0], props: oldProps }],
				},
			} as any,
		])

		const { content } = await source.getItemContent(item.id)
		expect(content.shapes[0].props).toMatchObject({ url: '', altText: '', flipX: false })
	})

	describe('content from a newer version of tldraw', () => {
		async function addAndEditStored(
			edit: (stored: TLLibraryItemContentRecord) => TLLibraryItemContentRecord
		) {
			const editor = makeEditor()
			const source = new BoardLibrarySource(editor)
			const library = await source.createLibrary('Photos')
			const item = await added(
				source.addItem(library.id, { content: contentOf(editor, [addImage(editor)]) })
			)
			const contentId = createLibraryItemContentId(item.id)
			const stored = editor.store.get(contentId as any) as unknown as TLLibraryItemContentRecord
			editor.store.put([edit(stored) as any])
			return { source, item }
		}

		it('rejects content saved at a newer shape version', async () => {
			const { source, item } = await addAndEditStored((stored) => {
				const schema = structuredClone(stored.content.schema) as any
				schema.sequences['com.tldraw.shape.image'] += 1
				return { ...stored, content: { ...stored.content, schema } }
			})
			await expect(source.getItemContent(item.id)).rejects.toThrow(LibraryItemContentTooNewError)
		})

		it('rejects content with a shape type the editor has no util for', async () => {
			const { source, item } = await addAndEditStored((stored) => ({
				...stored,
				content: {
					...stored.content,
					shapes: [{ ...stored.content.shapes[0], type: 'hologram' } as any],
				},
			}))
			await expect(source.getItemContent(item.id)).rejects.toThrow(LibraryItemContentTooNewError)
		})
	})

	it('deletes items and libraries with their content, leaving the assets', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const imageId = addImage(editor)
		const library = await source.createLibrary('Photos')
		const first = await added(source.addItem(library.id, { content: contentOf(editor, [imageId]) }))
		await added(source.addItem(library.id, { content: contentOf(editor, [imageId]) }))

		await source.deleteItem(first.id)
		expect(source.getItems(library.id)).toHaveLength(1)
		expect(editor.store.has(createLibraryItemContentId(first.id) as any)).toBe(false)

		await source.deleteLibrary(library.id)
		expect(source.getLibraries()).toEqual([])
		expect(allOfType(editor, 'library-item')).toEqual([])
		expect(allOfType(editor, 'library-item-content')).toEqual([])
		expect(allOfType(editor, 'asset')).toHaveLength(1)
		await expect(source.getItemContent(first.id)).rejects.toThrow(LibraryNotFoundError)
	})

	describe('thumbnails', () => {
		async function addWithThumbnail(editor: Editor, source = new BoardLibrarySource(editor)) {
			const library = await source.createLibrary('Photos')
			const item = await added(
				source.addItem(library.id, {
					name: 'Photo',
					content: contentOf(editor, [addImage(editor)]),
					thumbnail: { light: png('light'), dark: png('dark') },
				})
			)
			const stored = editor.store.get(item.id as any) as unknown as TLLibraryItemRecord
			return { source, library, item, stored }
		}

		const isLight = (asset: TLImageAsset) => Number(asset.props.name.includes('-light'))
		// The light image first, then the dark one.
		const thumbnailAssets = (editor: Editor) =>
			(allOfType(editor, 'asset') as TLImageAsset[])
				.filter((asset) => asset.id !== assetId)
				.sort((a, b) => isLight(b) - isLight(a))

		it("names an SVG's file .svg, not after the whole of its type", async () => {
			const editor = makeEditor()
			const source = new BoardLibrarySource(editor)
			const library = await source.createLibrary('Icons')
			await added(
				source.addItem(library.id, {
					name: 'Icon',
					content: contentOf(editor, [addImage(editor)]),
					thumbnail: new Blob(['<svg/>'], { type: 'image/svg+xml' }),
				})
			)
			expect(thumbnailAssets(editor)).toMatchObject([
				{ props: { name: 'Icon.svg', mimeType: 'image/svg+xml' } },
			])
		})

		it('uploads the images and keeps them as image assets the item names', async () => {
			const assets = makeAssetStore()
			const editor = makeEditor(librarySchemaRecords, assets)
			const { stored } = await addWithThumbnail(editor)

			const [light, dark] = thumbnailAssets(editor)
			expect(stored.thumbnail).toEqual({ light: light.id, dark: dark.id })
			expect(light).toMatchObject({
				type: 'image',
				props: {
					name: 'Photo-light.png',
					src: `https://uploads.example/${light.id}`,
					mimeType: 'image/png',
					w: 512,
					h: 256,
				},
			})
			expect(dark.props.name).toBe('Photo-dark.png')
			expect(await assets.uploads.get(light.props.src!)!.text()).toBe('light')
			expect(await assets.uploads.get(dark.props.src!)!.text()).toBe('dark')
		})

		it('lists the item with the asset store’s URLs once stored', async () => {
			const editor = makeEditor()
			const { source, library } = await addWithThumbnail(editor)
			const [light, dark] = thumbnailAssets(editor)

			await vi.waitFor(() =>
				expect(source.getItems(library.id)[0].thumbnail).toEqual({
					light: `https://uploads.example/${light.id}?resolved`,
					dark: `https://uploads.example/${dark.id}?resolved`,
				})
			)
		})

		it('lists an item stored by another session once its URLs resolve', async () => {
			const editor = makeEditor()
			const { library, stored } = await addWithThumbnail(editor)

			const { light, dark } = stored.thumbnail as { light: string; dark: string }
			const other = makeEditor()
			other.store.mergeRemoteChanges(() => other.store.put(editor.store.allRecords()))
			const fresh = new BoardLibrarySource(other)
			expect(fresh.getItems(library.id)[0]).not.toHaveProperty('thumbnail')
			await vi.waitFor(() =>
				expect(fresh.getItems(library.id)[0].thumbnail).toEqual({
					light: `https://uploads.example/${light}?resolved`,
					dark: `https://uploads.example/${dark}?resolved`,
				})
			)
		})

		describe('while the images upload', () => {
			async function startAdding() {
				const assets = makeHeldAssetStore()
				const editor = makeEditor(librarySchemaRecords, assets)
				const toasts = { addToast: vi.fn() }
				const source = new BoardLibrarySource(editor, {
					toasts,
					msg: (message) => message.defaultMessage ?? message.id,
				})
				const library = await source.createLibrary('Photos')
				const adding = source.addItem(library.id, {
					name: 'Photo',
					content: contentOf(editor, [addImage(editor)]),
					thumbnail: { light: png('light'), dark: png('dark') },
				})
				await vi.waitFor(() => expect(assets.held).toHaveLength(2))
				const [item] = source.getItems(library.id)
				return { assets, editor, source, library, adding, item, toasts }
			}

			it('resolves once the item is listed, before the images have uploaded', async () => {
				const { assets, adding, item } = await startAdding()
				const settled = vi.fn()
				expect(await adding).toEqual(item)
				whenItemsStored([item.id]).then(settled)

				await Promise.resolve()
				expect(settled).not.toHaveBeenCalled()
				for (const upload of assets.held) upload.finish()
				await whenItemsStored([item.id])
			})

			it('lists the item at once, with its images not yet stored', async () => {
				const { editor, item } = await startAdding()
				const stored = editor.store.get(item.id as any) as unknown as TLLibraryItemRecord
				const [light, dark] = thumbnailAssets(editor)

				expect(stored.thumbnail).toEqual({ light: light.id, dark: dark.id })
				expect(light).toMatchObject({
					type: 'image',
					props: { name: 'Photo-light.png', src: '', mimeType: 'image/png', w: 512, h: 256 },
				})
				expect(dark.props).toMatchObject({ name: 'Photo-dark.png', src: '' })
			})

			it('shows the images’ temporary previews until they are stored', async () => {
				const { editor, source, item } = await startAdding()
				const [light, dark] = thumbnailAssets(editor)
				const previews = {
					light: editor.getTemporaryAssetPreview(light.id),
					dark: editor.getTemporaryAssetPreview(dark.id),
				}

				expect(previews.light).toMatch(/^blob:/)
				expect(previews.dark).toMatch(/^blob:/)
				expect(item.thumbnail).toEqual(previews)
				expect(
					await source.resolveThumbnail(item, {
						colorMode: 'dark',
						width: 256,
						dpr: 1,
						networkEffectiveType: null,
					})
				).toBe(previews.dark)
			})

			it('stores the srcs once uploaded, and lists the asset store’s URLs', async () => {
				const { assets, editor, source, library, adding } = await startAdding()
				const item = await adding
				for (const upload of assets.held) upload.finish()
				await whenItemsStored([item.id])
				const [light, dark] = thumbnailAssets(editor)

				expect(light.props.src).toBe(`https://uploads.example/${light.id}`)
				expect(dark.props.src).toBe(`https://uploads.example/${dark.id}`)
				await vi.waitFor(() =>
					expect(source.getItems(library.id)[0].thumbnail).toEqual({
						light: `https://uploads.example/${light.id}?resolved`,
						dark: `https://uploads.example/${dark.id}?resolved`,
					})
				)
			})

			it('removes the item again when an image fails to upload, and reports it', async () => {
				vi.spyOn(console, 'error').mockImplementation(() => {})
				const { assets, editor, source, library, adding, toasts } = await startAdding()
				const item = await adding
				assets.held[0].finish()
				assets.held[1].fail(new Error('upload failed'))

				await expect(whenItemsStored([item.id])).rejects.toThrow('upload failed')
				expect(toasts.addToast).toHaveBeenCalledWith({
					title: "Couldn't save to library",
					severity: 'error',
				})
				expect(source.getItems(library.id)).toEqual([])
				expect(allOfType(editor, 'library-item-content')).toEqual([])
				expect(thumbnailAssets(editor)).toEqual([])
				await vi.waitFor(() => expect(assets.uploads.size).toBe(0))
			})

			it('doesn’t bring back the images of an item deleted meanwhile', async () => {
				const { assets, editor, source, adding, item, toasts } = await startAdding()
				await adding
				await source.deleteItem(item.id)
				for (const upload of assets.held) upload.finish()
				await whenItemsStored([item.id])
				expect(toasts.addToast).not.toHaveBeenCalled()

				expect(thumbnailAssets(editor)).toEqual([])
				await vi.waitFor(() => expect(assets.uploads.size).toBe(0))
			})
		})

		describe('resolveThumbnail', () => {
			const context = {
				colorMode: 'light',
				width: 256,
				dpr: 2,
				networkEffectiveType: null,
			} as const

			function makeSizingAssetStore() {
				const assets = makeAssetStore()
				assets.store.resolve = vi.fn(async (asset, { screenScale, dpr }) =>
					asset.props.src ? `${asset.props.src}?scale=${screenScale}&dpr=${dpr}` : null
				)
				return assets
			}

			it('resolves the image for the colour mode', async () => {
				const editor = makeEditor(librarySchemaRecords, makeSizingAssetStore())
				const { source, item } = await addWithThumbnail(editor)
				const [light, dark] = thumbnailAssets(editor)

				expect(await source.resolveThumbnail(item, context)).toMatch(
					`https://uploads.example/${light.id}?`
				)
				expect(await source.resolveThumbnail(item, { ...context, colorMode: 'dark' })).toMatch(
					`https://uploads.example/${dark.id}?`
				)
			})

			it('resolves it at the scale the tile shows it, with the tile’s pixel ratio', async () => {
				const assets = makeSizingAssetStore()
				const editor = makeEditor(librarySchemaRecords, assets)
				const { source, item } = await addWithThumbnail(editor)
				const [light] = thumbnailAssets(editor)

				// The uploaded image is 512 wide and the tile 256.
				expect(await source.resolveThumbnail(item, context)).toBe(
					`https://uploads.example/${light.id}?scale=0.5&dpr=2`
				)
				expect(assets.store.resolve).toHaveBeenLastCalledWith(
					expect.objectContaining({ id: light.id }),
					expect.objectContaining({
						screenScale: 0.5,
						steppedScreenScale: 0.5,
						dpr: 2,
						shouldResolveToOriginal: false,
					})
				)
			})

			it('resolves to null when the item has no thumbnail or its image is gone', async () => {
				const editor = makeEditor()
				const { source, library, item } = await addWithThumbnail(editor)
				const plain = await added(
					source.addItem(library.id, {
						content: contentOf(editor, [addImage(editor)]),
					})
				)
				expect(await source.resolveThumbnail(plain, context)).toBeNull()

				const [light] = thumbnailAssets(editor)
				editor.run(() => editor.store.remove([light.id]), { history: 'ignore' })
				expect(await source.resolveThumbnail(item, context)).toBeNull()
			})

			it('resolves to null for an item it no longer has', async () => {
				const editor = makeEditor()
				const { source, item } = await addWithThumbnail(editor)
				await source.deleteItem(item.id)
				expect(await source.resolveThumbnail(item, context)).toBeNull()
			})
		})

		it('deletes the images with the item, from the document and the asset store', async () => {
			const assets = makeAssetStore()
			const editor = makeEditor(librarySchemaRecords, assets)
			const { source, item } = await addWithThumbnail(editor)

			await source.deleteItem(item.id)
			expect(thumbnailAssets(editor)).toEqual([])
			await vi.waitFor(() => expect(assets.uploads.size).toBe(0))
			expect(allOfType(editor, 'asset')).toHaveLength(1)
		})

		it('deletes the images with the library', async () => {
			const editor = makeEditor()
			const { source, library } = await addWithThumbnail(editor)

			await source.deleteLibrary(library.id)
			expect(thumbnailAssets(editor)).toEqual([])
		})

		it('removes the item when an image fails to upload, and the one that did', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {})
			const assets = makeAssetStore()
			const upload = assets.store.upload
			assets.store.upload = async (asset, file, signal) => {
				if (file.name.includes('dark')) throw new Error('upload failed')
				return upload(asset, file, signal)
			}
			const editor = makeEditor(librarySchemaRecords, assets)
			const source = new BoardLibrarySource(editor)
			const library = await source.createLibrary('Photos')

			const item = await source.addItem(library.id, {
				content: contentOf(editor, [addImage(editor)]),
				thumbnail: { light: png(), dark: png() },
			})
			await expect(whenItemsStored([item.id])).rejects.toThrow('upload failed')
			expect(source.getItems(library.id)).toEqual([])
			expect(thumbnailAssets(editor)).toEqual([])
			await vi.waitFor(() => expect(assets.uploads.size).toBe(0))
		})
	})

	describe('copying a library onto the board', () => {
		function setUpCopy(upload: TLAssetStore['upload']) {
			const assets = makeAssetStore()
			assets.store.upload = upload
			const editor = makeEditor(librarySchemaRecords, assets)
			const toasts = { addToast: vi.fn() }
			const board = new BoardLibrarySource(editor, {
				toasts,
				msg: (message) => message.defaultMessage ?? message.id,
			})
			const kit = LibraryRecordType.create({ name: 'Kit' })
			const star = LibraryItemRecordType.create({
				libraryId: kit.id,
				index: 'a1' as IndexKey,
				name: 'Star',
				thumbnail: 'data:image/png;base64,iVBORw0KGgo=',
			})
			const kits = new InMemoryLibrarySource({
				initial: {
					libraries: [kit],
					items: [star],
					contents: { [star.id]: contentOf(editor, [addImage(editor)]) },
				},
			})
			const source = new CompositeLibrarySource({
				parts: [
					{ owner: { id: 'kits', name: 'Kits' }, source: kits },
					{ owner: { id: 'board', name: 'This file' }, source: board },
				],
			})
			return { source, board, kit, toasts }
		}

		it('resolves once the copy is listed, before its thumbnails have uploaded', async () => {
			const uploads: (() => void)[] = []
			const { source, board, kit } = setUpCopy(
				(asset) =>
					new Promise((resolve) =>
						uploads.push(() => resolve({ src: `https://uploads.example/${asset.id}` }))
					)
			)
			const copy = await copyLibrary(source, kit.id, 'board')
			const [item] = board.getItems(copy.id)
			expect(item.name).toBe('Star')
			expect(uploads).toHaveLength(1)
			for (const finish of uploads) finish()
			await whenItemsStored([item.id])
		})

		it('deletes the copy and reports it when its thumbnails fail to upload', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {})
			const { source, board, kit, toasts } = setUpCopy(async () => {
				throw new Error('upload failed')
			})
			const copy = await copyLibrary(source, kit.id, 'board')
			expect(board.getLibraries().map((library) => library.id)).toEqual([copy.id])

			await vi.waitFor(() => expect(board.getLibraries()).toEqual([]))
			expect(toasts.addToast).toHaveBeenCalledWith(
				expect.objectContaining({ title: "Couldn't save to library", severity: 'error' })
			)
		})
	})

	describe('adding several items', () => {
		it('lists them together, in the order given, and stores their thumbnails', async () => {
			const editor = makeEditor()
			const source = new BoardLibrarySource(editor)
			const library = await source.createLibrary('Photos')
			const listings: string[][] = []
			const stop = react('listing', () => {
				listings.push(source.getItems(library.id).map((item) => item.name ?? ''))
			})

			const items = await source.addItems(library.id, [
				{ name: 'One', content: contentOf(editor, [addImage(editor)]), thumbnail: png('1') },
				{ name: 'Two', content: contentOf(editor, [addImage(editor)]) },
				{ name: 'Three', content: contentOf(editor, [addImage(editor)]), thumbnail: png('3') },
			])
			await whenItemsStored(items.map((item) => item.id))
			await vi.waitFor(() =>
				expect(source.getItems(library.id).map((item) => item.thumbnail)).toEqual([
					expect.stringMatching(/\?resolved$/),
					undefined,
					expect.stringMatching(/\?resolved$/),
				])
			)
			stop()

			expect(items.map((item) => item.name)).toEqual(['One', 'Two', 'Three'])
			// Listed again as their thumbnails upload and resolve, but never some without the others.
			expect(listings[0]).toEqual([])
			expect(listings.length).toBeGreaterThan(2)
			for (const listing of listings.slice(1)) expect(listing).toEqual(['One', 'Two', 'Three'])
			expect(items[0].thumbnail).toMatch(/^blob:/)
			expect(items[1].thumbnail).toBeUndefined()
			expect(items[0].createdAt).toBeLessThan(items[2].createdAt!)
		})

		it('removes them all when a thumbnail fails to upload, with the ones that did', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {})
			const assets = makeAssetStore()
			const upload = assets.store.upload
			assets.store.upload = async (asset, file, signal) => {
				if (file.name.startsWith('Two')) throw new Error('upload failed')
				return upload(asset, file, signal)
			}
			const editor = makeEditor(librarySchemaRecords, assets)
			const source = new BoardLibrarySource(editor)
			const library = await source.createLibrary('Photos')

			const items = await source.addItems(library.id, [
				{ name: 'One', content: contentOf(editor, [addImage(editor)]), thumbnail: png() },
				{ name: 'Two', content: contentOf(editor, [addImage(editor)]), thumbnail: png() },
				{ name: 'Three', content: contentOf(editor, [addImage(editor)]), thumbnail: png() },
			])
			await expect(whenItemsStored(items.map((item) => item.id))).rejects.toThrow('upload failed')
			expect(source.getItems(library.id)).toEqual([])
			expect(allOfType(editor, 'asset').filter((asset) => asset.id !== assetId)).toEqual([])
			await vi.waitFor(() => expect(assets.uploads.size).toBe(0))
		})
	})

	it('lists items by their index, whatever order the store holds them in', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('A')
		const content = contentOf(editor, [addImage(editor)])
		const first = await added(source.addItem(library.id, { name: 'first', content }))
		const [second, third] = await added(
			source.addItems(library.id, [
				{ name: 'second', content },
				{ name: 'third', content },
			])
		)
		const records = allOfType(editor, 'library-item') as unknown as TLLibraryItemRecord[]
		const indices = [first, second, third].map(
			(item) => records.find((record) => record.id === item.id)!.index
		)
		expect(indices).toEqual([...indices].sort())
		expect(new Set(indices).size).toBe(3)

		// As after a reload, when the store's records come back in an order of its own.
		editor.store.mergeRemoteChanges(() => {
			editor.store.remove(records.map((record) => record.id) as unknown as TLRecord['id'][])
			editor.store.put([...records].reverse() as unknown as TLRecord[])
		})
		expect(source.getItems(library.id).map((item) => item.name)).toEqual([
			'first',
			'second',
			'third',
		])
	})

	it('orders items that share an index, as concurrent edits could leave them, by when they were saved', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('A')
		const item = (name: string, createdAt: number) =>
			({
				...LibraryItemRecordType.create({
					libraryId: library.id,
					index: 'a1' as IndexKey,
					name,
					createdAt,
				}),
			}) as unknown as TLRecord
		editor.store.put([item('newer', 20), item('older', 10)])
		expect(source.getItems(library.id).map((i) => i.name)).toEqual(['older', 'newer'])
	})

	it('puts an item moved to a library after the items already there', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const a = await source.createLibrary('A')
		const b = await source.createLibrary('B')
		const content = contentOf(editor, [addImage(editor)])
		const moved = await added(source.addItem(a.id, { name: 'moved', content }))
		await added(source.addItem(b.id, { name: 'there', content }))
		await added(source.addItem(b.id, { name: 'also there', content }))
		await source.moveItem(moved.id, b.id)
		expect(source.getItems(b.id).map((item) => item.name)).toEqual(['there', 'also there', 'moved'])
	})

	it('reorders an item within its library, and refuses while the editor is read-only', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const a = await source.createLibrary('A')
		const content = contentOf(editor, [addImage(editor)])
		const [first, second, third] = await added(
			source.addItems(a.id, [
				{ name: 'first', content },
				{ name: 'second', content },
				{ name: 'third', content },
			])
		)
		await source.reorderItem(third.id, getIndexBetween(first.index, second.index))
		expect(source.getItems(a.id).map((item) => item.name)).toEqual(['first', 'third', 'second'])

		editor.updateInstanceState({ isReadonly: true })
		await expect(source.reorderItem(first.id, getIndexAbove(second.index))).rejects.toThrow(
			LibraryPermissionError
		)
		expect(source.getItems(a.id).map((item) => item.name)).toEqual(['first', 'third', 'second'])
	})

	it('moves items between its libraries', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const a = await source.createLibrary('A')
		const b = await source.createLibrary('B')
		const item = await added(
			source.addItem(a.id, { content: contentOf(editor, [addImage(editor)]) })
		)
		await source.moveItem(item.id, b.id)
		expect(source.getItems(a.id)).toEqual([])
		expect(source.getItems(b.id)).toEqual([{ ...item, libraryId: b.id }])
	})

	it('keeps its changes off the undo stack, as comments do', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const imageId = addImage(editor)
		editor.markHistoryStoppingPoint()
		const library = await source.createLibrary('Photos')
		const item = await added(source.addItem(library.id, { content: contentOf(editor, [imageId]) }))
		expect(editor.getShape(imageId)?.type).toBe('image')
		editor.undo()
		expect(editor.getShape(imageId)).toBeUndefined()
		expect(source.getLibraries()).toEqual([library])
		expect(source.getItems(library.id)).toEqual([item])
	})

	it('disables create and add and rejects renaming in a read-only editor', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('Photos')
		editor.updateInstanceState({ isReadonly: true })
		expect(allows(source, 'create-libraries')).toBe(false)
		expect(allows(source, 'create-library-items', { items: [{ libraryId: library.id }] })).toBe(
			false
		)
		await expect(source.renameLibrary(library.id, 'No')).rejects.toThrow(LibraryPermissionError)
	})

	it('refuses to update an item while the editor is read-only', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('Photos')
		const item = await added(
			source.addItem(library.id, { content: contentOf(editor, [addImage(editor)]) })
		)
		editor.updateInstanceState({ isReadonly: true })
		expect(allows(source, 'update-library-items', { items: [item] })).toBe(false)
		await expect(source.updateItem(item.id, { meta: { starred: true } })).rejects.toThrow(
			LibraryPermissionError
		)
		expect(source.getItems(library.id)).toEqual([item])
	})

	describe("the document's own library", () => {
		const documentLibrary = { name: 'This file' }

		function setUp() {
			const editor = makeEditor()
			const source = new BoardLibrarySource(editor, { documentLibrary })
			const [own] = source.getLibraries()
			return { editor, source, own }
		}

		it('is listed and can be saved to before the document holds it', () => {
			const { editor, source, own } = setUp()
			expect(source.getLibraries()).toEqual([own])
			expect(own.name).toBe('This file')
			expect(source.getLibraryPlacement(own.id)).toBe('document')
			expect(allows(source, 'create-library-items', { items: [{ libraryId: own.id }] })).toBe(true)
			expect(source.getItems(own.id)).toEqual([])
			expect(allOfType(editor, 'library')).toEqual([])
		})

		it('is kept in the document from the first save, with the item', async () => {
			const { editor, source, own } = setUp()
			const item = await added(
				source.addItem(own.id, { content: contentOf(editor, [addImage(editor)]) })
			)
			expect(allOfType(editor, 'library')).toMatchObject([{ id: own.id, name: 'This file' }])
			expect(source.getItems(own.id)).toEqual([item])
			expect(source.getLibraries()).toEqual([own])
		})

		it('is listed under the name it is given, whatever name it was stored with', async () => {
			const { editor, source, own } = setUp()
			await added(source.addItem(own.id, { content: contentOf(editor, [addImage(editor)]) }))
			const elsewhere = new BoardLibrarySource(editor, { documentLibrary: { name: 'Ce tableau' } })
			expect(elsewhere.getLibraries()).toMatchObject([{ id: own.id, name: 'Ce tableau' }])
		})

		it('is listed only once the document holds it, with hideUntilSaved, under the name it is given', async () => {
			const { editor, source, own } = setUp()
			const viewer = new BoardLibrarySource(editor, {
				documentLibrary: { name: 'Ce fichier', hideUntilSaved: true },
			})
			expect(viewer.getLibraries()).toEqual([])
			expect(viewer.getLibraryPlacement(own.id)).toBeUndefined()
			await added(source.addItem(own.id, { content: contentOf(editor, [addImage(editor)]) }))
			expect(viewer.getLibraries()).toMatchObject([{ id: own.id, name: 'Ce fichier' }])
			expect(viewer.getLibraryPlacement(own.id)).toBe('document')
		})

		it("can't be renamed or deleted, and no other library can be created", async () => {
			const { source, own } = setUp()
			expect(allows(source, 'update-libraries', { libraries: [own] })).toBe(false)
			expect(allows(source, 'delete-libraries', { libraries: [own] })).toBe(false)
			expect(allows(source, 'create-libraries')).toBe(false)
			await expect(source.renameLibrary(own.id, 'Renamed')).rejects.toThrow(LibraryPermissionError)
			expect(source.getLibraries()).toMatchObject([{ id: own.id, name: documentLibrary.name }])
			await expect(source.deleteLibrary(own.id)).rejects.toThrow(LibraryPermissionError)
			await expect(source.createLibrary('Kit')).rejects.toThrow(LibraryPermissionError)
		})

		it('lists the libraries the document already houses after it', async () => {
			const editor = makeEditor()
			const kit = await new BoardLibrarySource(editor).createLibrary('Kit')
			const source = new BoardLibrarySource(editor, { documentLibrary })
			const [own, housed] = source.getLibraries()
			expect(housed).toEqual(kit)
			expect(source.getLibraryPlacement(own.id)).toBe('document')
			expect(source.getLibraryPlacement(kit.id)).toBe('housed')
			expect(allows(source, 'delete-libraries', { libraries: [kit] })).toBe(true)
		})

		it('takes items moved into it, keeping it from then on', async () => {
			const editor = makeEditor()
			const kit = await new BoardLibrarySource(editor).createLibrary('Kit')
			const source = new BoardLibrarySource(editor, { documentLibrary })
			const [own] = source.getLibraries()
			const item = await added(
				source.addItem(kit.id, { content: contentOf(editor, [addImage(editor)]) })
			)
			await source.moveItem(item.id, own.id)
			expect(source.getItems(own.id)).toEqual([{ ...item, libraryId: own.id }])
			expect(allOfType(editor, 'library').map((library) => library.id)).toContain(own.id)
		})

		it('is listed while read-only only once it has been saved to, and takes nothing', async () => {
			const { editor, source, own } = setUp()
			editor.updateInstanceState({ isReadonly: true })
			expect(source.getLibraries()).toEqual([])
			editor.updateInstanceState({ isReadonly: false })
			const content = contentOf(editor, [addImage(editor)])
			const item = await added(source.addItem(own.id, { content }))
			editor.updateInstanceState({ isReadonly: true })
			expect(source.getLibraries()).toEqual([own])
			expect(source.getItems(own.id)).toEqual([item])
			expect(allows(source, 'create-library-items', { items: [{ libraryId: own.id }] })).toBe(false)
			await expect(source.addItem(own.id, { content })).rejects.toThrow(LibraryPermissionError)
			expect(source.getItems(own.id)).toEqual([item])
		})
	})
})

describe('BoardLibrarySource nesting', () => {
	it('creates and deletes libraries inside others, everything inside going along', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor)
		const kit = await source.createLibrary('Kit')
		const icons = await source.createLibrary('Icons', { parentId: kit.id })
		const arrows = await source.createLibrary('Arrows', { parentId: icons.id })
		await source.createLibrary('Other')
		const item = await added(
			source.addItem(arrows.id, { content: contentOf(editor, [addImage(editor)]) })
		)
		expect(arrows.parentId).toBe(icons.id)

		await source.deleteLibrary(icons.id)
		expect(
			source
				.getLibraries()
				.map((c) => c.name)
				.sort()
		).toEqual(['Kit', 'Other'])
		expect(editor.store.has(item.id as any)).toBe(false)
		expect(allOfType(editor, 'library-item-content')).toEqual([])
	})
})

describe("the document's own library stays flat", () => {
	it('allows no library inside it', async () => {
		const editor = makeEditor()
		const source = new BoardLibrarySource(editor, { documentLibrary: { name: 'This file' } })
		const [own] = source.getLibraries()
		expect(allows(source, 'create-libraries', { libraries: [{ parentId: own.id }] })).toBe(false)
		await expect(source.createLibrary('Inside', { parentId: own.id })).rejects.toThrow(
			LibraryPermissionError
		)
	})
})
