import {
	LIBRARY_PREVIEW_ITEM_COUNT,
	MAX_LIBRARY_ITEMS_PER_REQUEST,
	MAX_LIBRARY_NAME_LENGTH,
	ZErrorCode,
} from '@tldraw/dotcom-shared'
import {
	LibraryItemRecordType,
	LibraryNotFoundError,
	LibraryPermissionError,
	LibraryRecordType,
	copyLibrary,
	whenItemsStored,
	type TLLibrary,
	type TLLibraryItem,
	type TLLibraryItemContent,
	type TLLibraryThumbnailContext,
} from '@tldraw/libraries'
import { getIndexBelow, type IndexKey } from '@tldraw/utils'
import { computed, react } from 'tldraw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeLibrariesBackend } from './fakeLibrariesBackend'
import { getCopyName, TldrawAppLibrariesSource } from './librariesSource'

// An add, once its items are stored as well as listed.
async function added<T extends TLLibraryItem | TLLibraryItem[]>(adding: Promise<T>) {
	const result = await adding
	await whenItemsStored((Array.isArray(result) ? result : [result]).map((item) => item.id))
	return result
}

const content: TLLibraryItemContent = {
	formatVersion: 1,
	content: { shapes: [], bindings: [], rootShapeIds: [], assets: [], schema: {} as any },
}

const rowId = (id: string) => id.slice(id.indexOf(':') + 1)

const png = (text = 'png') => new Blob([text], { type: 'image/png' })

function setUp() {
	const backend = createFakeLibrariesBackend()
	vi.stubGlobal('fetch', backend.fetch)
	let urls = 0
	vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:local-${++urls}`)
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
	const source = new TldrawAppLibrariesSource(backend.app, backend.getToken)
	return { backend, source }
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

describe('TldrawAppLibrariesSource', () => {
	it("lists the user's workspaces as owners, home first, and creates new libraries there", async () => {
		const { source } = setUp()
		expect(source.getLibraryOwners()).toEqual([
			{ id: 'user_me', name: 'Home' },
			{ id: 'acme', name: 'Acme' },
		])
		expect(source.getDefaultOwnerId()).toBe('user_me')
		const library = await source.createLibrary('Kit')
		expect(library.ownerId).toBe('user_me')
		expect(source.getLibraries()).toMatchObject([{ id: library.id, name: 'Kit' }])
	})

	it('returns a new library named as it is stored: trimmed and clamped', async () => {
		const { source } = setUp()
		const name = `  ${'a'.repeat(MAX_LIBRARY_NAME_LENGTH + 10)}  `
		const library = await source.createLibrary(name)
		expect(library.name).toBe('a'.repeat(MAX_LIBRARY_NAME_LENGTH))
		expect(source.getLibraries()).toMatchObject([{ id: library.id, name: library.name }])
	})

	it("names who saved an item from its workspace's members", async () => {
		const { backend, source } = setUp()
		const kit = await source.createLibrary('Kit', { ownerId: 'acme' })
		const item = await added(source.addItem(kit.id, { content }))
		expect(source.getItemDetails(item)).toEqual({ creatorName: 'Me' })

		backend.rows.update((rows) =>
			rows.map((row) => ({
				...row,
				items: row.items.map((i) => ({ ...i, createdBy: 'user_gone' })),
			}))
		)
		expect(source.getItemDetails(source.getItems(kit.id)[0])).toEqual({})
	})

	it('lists libraries from the synced rows, with their workspace as owner', async () => {
		const { source } = setUp()
		await source.createLibrary('Team kit', { ownerId: 'acme' })
		await source.createLibrary('Kit', { ownerId: 'user_me' })
		expect(source.getLibraries().map((c) => [c.name, c.ownerId])).toEqual([
			['Team kit', 'acme'],
			['Kit', 'user_me'],
		])
	})

	it('gives the user one default library, "My stash", in their home workspace', async () => {
		const { backend, source } = setUp()
		const ensureDefault = vi.spyOn(backend.app.z.mutate.library, 'ensureDefault')
		source.ensureDefaultLibrary()
		source.ensureDefaultLibrary()
		expect(backend.rows.get()).toMatchObject([
			{ name: 'My stash', owningGroupId: 'user_me', isDefault: true },
		])
		await vi.waitFor(() => {
			source.ensureDefaultLibrary()
			expect(ensureDefault).toHaveBeenCalledTimes(1)
		})
	})

	it('never renames or deletes the default library', async () => {
		const { source } = setUp()
		source.ensureDefaultLibrary()
		const [mine] = source.getLibraries()
		const kit = await source.createLibrary('Kit')
		expect(source.can('delete-libraries', { libraries: [mine] })).toBe(false)
		expect(source.can('update-libraries', { libraries: [mine] })).toBe(false)
		expect(source.can('delete-libraries', { libraries: [kit] })).toBe(true)
		expect(source.can('update-libraries', { libraries: [kit] })).toBe(true)
		expect(source.can('delete-libraries', { libraries: [kit, mine] })).toBe(false)
		await expect(source.deleteLibrary(mine.id)).rejects.toThrow(LibraryPermissionError)
		await expect(source.renameLibrary(mine.id, 'Everything')).rejects.toThrow(
			LibraryPermissionError
		)
		expect(source.getLibraries().map((c) => c.name)).toEqual(['My stash', 'Kit'])
	})

	it('lists the default library as "My stash", whatever its row is named', async () => {
		const { backend, source } = setUp()
		await backend.app.z.mutate.library.ensureDefault({ id: 'old-default', name: 'My stuff' }).client
		expect(source.getLibraries().map((c) => c.name)).toEqual(['My stash'])
	})

	it("lists the default library in the user's language, following a switch, and can't rename it", async () => {
		const { backend, source } = setUp()
		backend.translations.set('fr', { 'My stash': 'Ma réserve' })
		source.ensureDefaultLibrary()
		await source.createLibrary('Kit')
		const names = computed('names', () => source.getLibraries().map((c) => c.name))
		expect(names.get()).toEqual(['My stash', 'Kit'])
		backend.locale$.set('fr')
		expect(names.get()).toEqual(['Ma réserve', 'Kit'])
		expect(backend.rows.get().find((row) => row.isDefault)?.name).toBe('My stash')
		const [mine] = source.getLibraries()
		expect(source.can('update-libraries', { libraries: [mine] })).toBe(false)
		await expect(source.renameLibrary(mine.id, 'Stuff')).rejects.toThrow(LibraryPermissionError)
	})

	it('gives a default library even when the home workspace has others', async () => {
		const { backend, source } = setUp()
		await source.createLibrary('Kit')
		source.ensureDefaultLibrary()
		expect(backend.rows.get().map((row) => [row.name, row.isDefault])).toEqual([
			['Kit', false],
			['My stash', true],
		])
	})

	it("refuses to create in a workspace the user isn't in", async () => {
		const { source } = setUp()
		expect(source.can('create-libraries')).toBe(true)
		expect(source.can('create-libraries', { libraries: [{ ownerId: 'acme' }] })).toBe(true)
		expect(source.can('create-libraries', { libraries: [{ ownerId: 'elsewhere' }] })).toBe(false)
		expect(
			source.can('create-libraries', { libraries: [{ ownerId: 'acme' }, { ownerId: 'elsewhere' }] })
		).toBe(false)
		await expect(source.createLibrary('Kit', { ownerId: 'elsewhere' })).rejects.toThrow()
	})

	describe('at a limit', () => {
		const atLimit = (code: ZErrorCode) => {
			const result = Promise.resolve({ type: 'error', error: { type: 'app', message: code } })
			return { client: result, server: result } as any
		}
		const watchToasts = (app: object) =>
			((app as { showMutationRejectionToast: unknown }).showMutationRejectionToast = vi.fn())

		it('explains a library the workspace has no room for, as not allowed', async () => {
			const { backend, source } = setUp()
			const toast = watchToasts(backend.app)
			vi.spyOn(backend.app.z.mutate.library, 'create').mockReturnValue(
				atLimit(ZErrorCode.max_libraries_reached)
			)
			await expect(source.createLibrary('Kit')).rejects.toBeInstanceOf(LibraryPermissionError)
			expect(toast).toHaveBeenCalledWith(
				expect.objectContaining({ message: ZErrorCode.max_libraries_reached })
			)
		})

		it('explains an item the worker refuses for a full library, as not allowed', async () => {
			const { backend, source } = setUp()
			const toast = watchToasts(backend.app)
			const kit = await source.createLibrary('Kit')
			backend.fetch.mockResolvedValueOnce(
				Response.json({ error: ZErrorCode.max_library_items_reached }, { status: 409 })
			)
			const item = await source.addItem(kit.id, { content })
			await expect(whenItemsStored([item.id])).rejects.toBeInstanceOf(LibraryPermissionError)
			expect(toast).toHaveBeenCalledWith(
				expect.objectContaining({ message: ZErrorCode.max_library_items_reached })
			)
			expect(backend.toasts.addToast).not.toHaveBeenCalled()
			expect(source.getItems(kit.id)).toEqual([])
		})

		it('leaves other rejections as failures, without a toast', async () => {
			const { backend, source } = setUp()
			const toast = watchToasts(backend.app)
			const kit = await source.createLibrary('Kit')
			vi.spyOn(backend.app.z.mutate.library, 'rename').mockReturnValue(
				atLimit('forbidden' as ZErrorCode)
			)
			await expect(source.renameLibrary(kit.id, 'Renamed')).rejects.not.toBeInstanceOf(
				LibraryPermissionError
			)
			expect(toast).not.toHaveBeenCalled()
		})
	})

	it("adds an item through the worker, with the user's token, and loads its content back", async () => {
		const { backend, source } = setUp()
		const kit = await source.createLibrary('Kit')
		const item = await added(
			source.addItem(kit.id, {
				name: 'Star',
				content,
				thumbnail: new Blob(['png'], { type: 'image/png' }),
			})
		)
		const [, init] = backend.fetch.mock.calls[0]
		expect(new Headers(init!.headers).get('Authorization')).toBe('Bearer token')
		expect(source.getItems(kit.id)).toMatchObject([
			{ id: item.id, name: 'Star', thumbnail: item.thumbnail },
		])
		expect(item.thumbnail).toBe('blob:local-1')
		expect(backend.rows.get()[0].items[0].thumbnail).toBe('https://content.test/thumbnail-1-png')
		expect(await source.getItemContent(item.id)).toEqual(content)
	})

	it("sends an item's meta to the worker, and lists it while pending and from its row", async () => {
		const { backend, source } = setUp()
		const kit = await source.createLibrary('Kit')
		const meta = { category: 'Actions', tags: ['button'] }
		const item = await source.addItem(kit.id, { content, meta })
		expect(item.meta).toEqual(meta)
		await added(Promise.resolve(item))
		const plain = await added(source.addItem(kit.id, { content }))
		const [, init] = backend.fetch.mock.calls[0]
		expect((init!.body as FormData).get(`meta:${rowId(item.id)}`)).toBe(JSON.stringify(meta))
		expect(backend.rows.get()[0].items.map((i) => i.meta)).toEqual([meta, {}])
		const second = new TldrawAppLibrariesSource(backend.app, backend.getToken)
		second.loadItems(kit.id)
		expect(second.getItems(kit.id).map((i) => i.meta)).toEqual([meta, {}])
		expect(plain.meta).toEqual({})
	})

	it("lists an item's thumbnail from its row, with no request", async () => {
		const { backend, source } = setUp()
		const kit = await source.createLibrary('Kit')
		await added(
			source.addItem(kit.id, { content, thumbnail: new Blob(['png'], { type: 'image/png' }) })
		)
		const requests = backend.fetch.mock.calls.length
		// another client of the same account, which sees the row arrive through Zero
		const second = new TldrawAppLibrariesSource(backend.app, backend.getToken)
		second.loadItems(kit.id)
		expect(second.getItems(kit.id)[0]?.thumbnail).toBe('https://content.test/thumbnail-1-png')
		expect(backend.fetch.mock.calls.length).toBe(requests)
	})

	it('stores a light and a dark thumbnail, and lists both', async () => {
		const { backend, source } = setUp()
		const kit = await source.createLibrary('Kit')
		const item = await added(
			source.addItem(kit.id, {
				content,
				thumbnail: {
					light: new Blob(['light'], { type: 'image/png' }),
					dark: new Blob(['dark'], { type: 'image/png' }),
				},
			})
		)
		const pair = {
			light: 'https://content.test/thumbnail-1-png',
			dark: 'https://content.test/thumbnail-2-png',
		}
		expect(item.thumbnail).toEqual({ light: 'blob:local-1', dark: 'blob:local-2' })
		const second = new TldrawAppLibrariesSource(backend.app, backend.getToken)
		second.loadItems(kit.id)
		expect(second.getItems(kit.id)[0]?.thumbnail).toEqual(pair)
	})

	it('copies a library in the worker rather than item by item', async () => {
		const { backend, source } = setUp()
		const kit = await source.createLibrary('Kit')
		await added(source.addItem(kit.id, { name: 'Star', content }))
		const copy = await copyLibrary(source, kit.id, 'acme')
		expect(copy).toMatchObject({ name: 'Kit', ownerId: 'acme' })
		expect(source.getItems(copy.id).map((i) => i.name)).toEqual(['Star'])
		const urls = backend.fetch.mock.calls.map(([url]) => String(url))
		expect(urls.filter((url) => url.endsWith('/content'))).toEqual([])
	})

	it('names the copy with getName, and sends the name to the worker', async () => {
		const { backend, source } = setUp()
		const kit = await source.createLibrary('Kit')
		await source.addItem(kit.id, { name: 'Star', content })
		const copy = await source.copyLibrary(kit.id, 'acme', { getName: (name) => `${name} (Copy)` })
		expect(copy.name).toBe('Kit (Copy)')
		const [, init] = backend.fetch.mock.calls.at(-1)!
		expect(JSON.parse(init!.body as string)).toMatchObject({ name: 'Kit (Copy)' })
		expect(source.getLibraries().find((c) => c.id === copy.id)?.name).toBe('Kit (Copy)')
		expect(source.getItems(copy.id).map((i) => i.name)).toEqual(['Star'])
	})

	it('shortens a long name so that the copy keeps the whole of what getName adds', () => {
		const getName = (name: string) => `${name} (Copy)`
		const name = getCopyName('x'.repeat(MAX_LIBRARY_NAME_LENGTH), { getName })
		expect(name).toHaveLength(MAX_LIBRARY_NAME_LENGTH)
		expect(name.endsWith(' (Copy)')).toBe(true)
		expect(getCopyName('Kit', {})).toBe('Kit')
	})

	it('creates and copies a library at the top level when asked to put it inside another', async () => {
		const { source } = setUp()
		const kit = await source.createLibrary('Kit')
		expect(source.can('create-libraries', { libraries: [{ parentId: kit.id }] })).toBe(false)
		const icons = await source.createLibrary('Icons', { parentId: kit.id })
		const copy = await source.copyLibrary(kit.id, 'acme', { parentId: kit.id })
		expect(icons.parentId).toBeUndefined()
		expect(copy.parentId).toBeUndefined()
		expect(source.getLibraries().map((library) => [library.name, library.parentId])).toEqual([
			['Kit', undefined],
			['Icons', undefined],
			['Kit', undefined],
		])
	})

	it('updates, moves and deletes items through the mutators', async () => {
		const { source } = setUp()
		const kit = await source.createLibrary('Kit')
		const other = await source.createLibrary('Other', { ownerId: 'acme' })
		const item = await added(source.addItem(kit.id, { content, meta: { category: 'Shapes' } }))
		await source.updateItem(item.id, { name: 'Star' })
		expect(source.getItems(kit.id)).toMatchObject([{ name: 'Star', meta: { category: 'Shapes' } }])
		await source.updateItem(item.id, { meta: { starred: true } })
		expect(source.getItems(kit.id)).toMatchObject([
			{ name: 'Star', meta: { category: 'Shapes', starred: true } },
		])
		await source.moveItem(item.id, other.id)
		source.loadItems(other.id)
		expect(source.getItems(other.id).map((i) => i.name)).toEqual(['Star'])
		await source.deleteItem(item.id)
		expect(source.getItems(other.id)).toEqual([])
	})

	it('reorders items through the mutator, and lists them in their new order', async () => {
		const { source } = setUp()
		const kit = await source.createLibrary('Kit')
		const [star, moon] = await added(
			source.addItems(kit.id, [
				{ name: 'Star', content },
				{ name: 'Moon', content },
			])
		)
		await source.reorderItem(moon.id, getIndexBelow(star.index))
		expect(source.getItems(kit.id).map((i) => i.name)).toEqual(['Moon', 'Star'])
	})

	describe("a library's items", () => {
		async function withStoredItems(count: number) {
			const setup = setUp()
			const kit = await setup.source.createLibrary('Kit')
			await added(
				setup.source.addItems(
					kit.id,
					Array.from({ length: count }, (_, i) => ({ name: `Item ${i}`, content }))
				)
			)
			// another client of the same account, which hasn't asked for the items
			const second = new TldrawAppLibrariesSource(setup.backend.app, setup.backend.getToken)
			return { ...setup, kit, second }
		}

		it("syncs no library's items until they're asked for, and then all of them", async () => {
			const { backend, kit, second } = await withStoredItems(8)
			const watches = backend.watchLibraryItems.mock.calls.length
			expect(second.getItems(kit.id)).toEqual([])
			expect(second.isLoadingItems(kit.id)).toBe(true)
			expect(backend.watchLibraryItems.mock.calls.length).toBe(watches)

			second.loadItems(kit.id)
			second.loadItems(kit.id)
			expect(backend.watchLibraryItems.mock.calls.length).toBe(watches + 1)
			expect(second.isLoadingItems(kit.id)).toBe(false)
			expect(second.getItems(kit.id)).toHaveLength(8)
		})

		it('counts and previews a library from its row, without its items', async () => {
			const stored = LIBRARY_PREVIEW_ITEM_COUNT + 2
			const { kit, second } = await withStoredItems(stored)
			expect(second.getItemCount(kit.id)).toBe(stored)
			expect(second.getPreviewItems(kit.id, 4).map((i) => i.name)).toEqual([
				'Item 0',
				'Item 1',
				'Item 2',
				'Item 3',
			])
			expect(second.getPreviewItems(kit.id, stored)).toHaveLength(LIBRARY_PREVIEW_ITEM_COUNT)
			expect(second.getItems(kit.id)).toEqual([])
		})

		it("isn't loading a library with no items", async () => {
			const { source } = setUp()
			const kit = await source.createLibrary('Kit')
			const second = new TldrawAppLibrariesSource(setUp().backend.app, async () => 'token')
			expect(second.isLoadingItems(kit.id)).toBe(false)
			expect(source.getItemCount(kit.id)).toBe(0)
		})

		it('says the items are loading until they have synced', async () => {
			const { backend, kit, second } = await withStoredItems(2)
			const hold = backend.holdLibraryItems()
			second.loadItems(kit.id)
			expect(second.isLoadingItems(kit.id)).toBe(true)
			expect(second.getItemCount(kit.id)).toBe(2)
			hold.release()
			await vi.waitFor(() => expect(second.getItems(kit.id)).toHaveLength(2))
			expect(second.isLoadingItems(kit.id)).toBe(false)
		})

		it('adds to a library whose items it had not asked for, and counts the new item', async () => {
			const { kit, second } = await withStoredItems(2)
			const item = await added(second.addItem(kit.id, { name: 'New', content }))
			expect(second.getItems(kit.id).map((i) => i.id)).toContain(item.id)
			expect(second.getItemCount(kit.id)).toBe(3)
		})

		it('lists an item being added after the stored ones, before the items have synced and after', async () => {
			const { backend, kit, second } = await withStoredItems(2)
			backend.holdRequests()
			const hold = backend.holdLibraryItems()
			second.addItem(kit.id, { name: 'New', content })
			expect(second.getPreviewItems(kit.id, 4).map((i) => i.name)).toEqual([
				'Item 0',
				'Item 1',
				'New',
			])
			hold.release()
			await vi.waitFor(() => expect(second.getItems(kit.id)).toHaveLength(3))
			expect(second.getItems(kit.id).map((i) => i.name)).toEqual(['Item 0', 'Item 1', 'New'])
		})

		it('copies a library whose items it had not asked for, with all of them', async () => {
			const { kit, second } = await withStoredItems(8)
			const copy = await second.copyLibrary(kit.id, 'acme')
			expect(second.getItems(copy.id)).toHaveLength(8)
		})

		it('stops syncing the items it asked for when thrown away', async () => {
			const { backend, kit, second } = await withStoredItems(1)
			second.loadItems(kit.id)
			const watch = backend.watchLibraryItems.mock.results.at(-1)!.value
			second.dispose()
			expect(watch.stop).toHaveBeenCalled()
		})
	})

	describe('before the server answers', () => {
		it('lists a new library once Zero has applied it locally', async () => {
			const { backend, source } = setUp()
			backend.holdServer()
			const kit = await source.createLibrary('Kit')
			expect(source.getLibraries()).toMatchObject([{ id: kit.id, name: 'Kit' }])
		})

		it('drops a new library the server rejects, and shows the mutation error', async () => {
			const { backend, source } = setUp()
			const server = backend.holdServer()
			await source.createLibrary('Kit')
			server.fail()
			await vi.waitFor(() => expect(source.getLibraries()).toEqual([]))
			expect(backend.showMutationRejectionToast).toHaveBeenCalledWith({
				type: 'app',
				message: 'forbidden',
			})
		})

		it('adds items to a new library only once the server has it', async () => {
			const { backend, source } = setUp()
			const server = backend.holdServer()
			const kit = await source.createLibrary('Kit')
			const item = await source.addItem(kit.id, { name: 'Star', content })
			await Promise.resolve()
			expect(backend.fetch).not.toHaveBeenCalled()
			expect(source.getItems(kit.id)).toMatchObject([{ name: 'Star' }])
			server.release()
			await whenItemsStored([item.id])
			expect(backend.fetch).toHaveBeenCalledOnce()
		})

		it('rejects adding to a new library the server rejects', async () => {
			const { backend, source } = setUp()
			const server = backend.holdServer()
			const kit = await source.createLibrary('Kit')
			const item = await source.addItem(kit.id, { content })
			server.fail()
			await expect(whenItemsStored([item.id])).rejects.toThrow()
			expect(backend.fetch).not.toHaveBeenCalled()
		})

		it('lists an item being added at once, with its own thumbnail and content', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			backend.holdRequests()
			source.addItem(kit.id, {
				name: 'Star',
				content,
				thumbnail: { light: png('light'), dark: png('dark') },
			})
			const [pending] = source.getItems(kit.id)
			expect(pending).toMatchObject({
				name: 'Star',
				thumbnail: { light: 'blob:local-1', dark: 'blob:local-2' },
			})
			expect(await source.getItemContent(pending.id)).toEqual(content)
		})

		it('keeps the id an item being added is listed under through to its row', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			const requests = backend.holdRequests()
			const rows = backend.holdWorkerRows()
			const item = await source.addItem(kit.id, {
				name: 'Star',
				content,
				thumbnail: png(),
			})
			const [pending] = source.getItems(kit.id)
			expect(item).toEqual(pending)
			requests.release()
			await whenItemsStored([item.id])
			expect(item.id).toBe(pending.id)
			const [, init] = backend.fetch.mock.calls[0]
			const [{ id }] = JSON.parse((init!.body as FormData).get('items') as string)
			expect(LibraryItemRecordType.createId(id)).toBe(pending.id)
			// answered, but the row hasn't arrived through Zero yet
			expect(source.getItems(kit.id)).toMatchObject([
				{ id: item.id, name: 'Star', thumbnail: item.thumbnail },
			])
			rows.release()
			await vi.waitFor(() => expect(backend.rows.get()[0].items).toHaveLength(1))
			expect(LibraryItemRecordType.createId(backend.rows.get()[0].items[0].id)).toBe(pending.id)
			expect(source.getItems(kit.id)).toMatchObject([
				{ id: pending.id, name: 'Star', thumbnail: 'blob:local-1' },
			])
			expect(URL.revokeObjectURL).not.toHaveBeenCalled()
		})

		it('drops an item the worker fails to store, and rejects', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			const requests = backend.holdRequests()
			const item = await source.addItem(kit.id, { content, thumbnail: png() })
			expect(source.getItems(kit.id)).toHaveLength(1)
			const [pending] = source.getItems(kit.id)
			const renaming = source.updateItem(pending.id, { name: 'Moon' })
			requests.fail()
			await expect(whenItemsStored([item.id])).rejects.toThrow("Couldn't add the items: 500")
			expect(backend.toasts.addToast).toHaveBeenCalledWith(
				expect.objectContaining({ title: "Couldn't save to library", severity: 'error' })
			)
			expect(source.getItems(kit.id)).toEqual([])
			expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-1')
			await expect(renaming).rejects.toThrow(LibraryNotFoundError)
		})

		it('lists several items being added at once, sends them in one request, and keeps their ids', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			const requests = backend.holdRequests()
			const rows = backend.holdWorkerRows()
			const items = await source.addItems(kit.id, [
				{ name: 'Star', content, thumbnail: png() },
				{ name: 'Moon', content },
				{ name: 'Sun', content, thumbnail: { light: png(), dark: png() } },
			])
			const pending = source.getItems(kit.id)
			expect(pending.map((item) => [item.name, item.thumbnail])).toEqual([
				['Star', 'blob:local-1'],
				['Moon', undefined],
				['Sun', { light: 'blob:local-2', dark: 'blob:local-3' }],
			])
			expect(items).toEqual(pending)
			requests.release()
			await whenItemsStored(items.map((item) => item.id))
			expect(backend.fetch).toHaveBeenCalledTimes(1)
			const [, init] = backend.fetch.mock.calls[0]
			const form = init!.body as FormData
			const listed: { id: string; name?: string }[] = JSON.parse(form.get('items') as string)
			expect(listed.map(({ id }) => LibraryItemRecordType.createId(id))).toEqual(
				pending.map((item) => item.id)
			)
			expect(listed.map(({ name }) => name)).toEqual(['Star', 'Moon', 'Sun'])
			expect(form.get(`darkThumbnail:${listed[2].id}`)).toBeInstanceOf(Blob)
			expect(items.map((item) => item.id)).toEqual(pending.map((item) => item.id))
			// answered, but the rows haven't arrived through Zero yet
			expect(source.getItems(kit.id).map((item) => [item.id, item.name, item.thumbnail])).toEqual(
				items.map((item) => [item.id, item.name, item.thumbnail])
			)

			rows.release()
			await vi.waitFor(() => expect(backend.rows.get()[0].items).toHaveLength(3))
			expect(source.getItems(kit.id).map((item) => [item.id, item.name, item.thumbnail])).toEqual([
				[pending[0].id, 'Star', 'blob:local-1'],
				[pending[1].id, 'Moon', undefined],
				[pending[2].id, 'Sun', { light: 'blob:local-2', dark: 'blob:local-3' }],
			])
			expect(URL.revokeObjectURL).not.toHaveBeenCalled()
		})

		it('lists the items of a request as stored, and then as arrived, in one change each', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			const requests = backend.holdRequests()
			const rows = backend.holdWorkerRows()
			const items = await source.addItems(kit.id, [
				{ content, thumbnail: png() },
				{ content, thumbnail: png() },
				{ content, thumbnail: png() },
			])
			let changes = 0
			const stop = react('count item changes', () => {
				source.getItems(kit.id)
				changes++
			})
			changes = 0
			requests.release()
			await whenItemsStored(items.map((item) => item.id))
			expect(changes).toBe(1)
			changes = 0
			rows.release()
			await vi.waitFor(() => expect(backend.rows.get()[0].items).toHaveLength(3))
			await vi.waitFor(() => expect(changes).toBe(2))
			stop()
		})

		it('drops every item being added together when the worker fails to store them', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			const requests = backend.holdRequests()
			const items = await source.addItems(kit.id, [
				{ content, thumbnail: png() },
				{ content, thumbnail: png() },
			])
			const pending = source.getItems(kit.id)
			expect(pending).toHaveLength(2)
			const loading = source.getItemContent(pending[1].id)
			const renaming = source.updateItem(pending[0].id, { name: 'Moon' })
			requests.fail()
			await expect(whenItemsStored(items.map((item) => item.id))).rejects.toThrow(
				"Couldn't add the items: 500"
			)
			expect(source.getItems(kit.id)).toEqual([])
			expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-1')
			expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-2')
			expect(await loading).toEqual(content)
			await expect(renaming).rejects.toThrow(LibraryNotFoundError)
		})

		it('sends more items than one request may add in several, one after another', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			const requests = backend.holdRequests()
			const newItems = Array.from({ length: MAX_LIBRARY_ITEMS_PER_REQUEST + 1 }, (_, i) => ({
				name: `Item ${i}`,
				content,
			}))
			const items = await source.addItems(kit.id, newItems)
			expect(source.getItems(kit.id)).toHaveLength(newItems.length)
			await vi.waitFor(() => expect(backend.fetch).toHaveBeenCalledOnce())
			requests.release()
			await whenItemsStored(items.map((item) => item.id))
			expect(items.map((item) => item.name)).toEqual(newItems.map((item) => item.name))
			const sizes = backend.fetch.mock.calls.map(
				([, init]) => JSON.parse((init!.body as FormData).get('items') as string).length
			)
			expect(sizes).toEqual([MAX_LIBRARY_ITEMS_PER_REQUEST, 1])
		})

		it('drops a stored item whose library is deleted before its row arrives', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			backend.holdWorkerRows()
			const item = await added(source.addItem(kit.id, { content, thumbnail: png() }))
			// a collaborator deletes the library
			backend.rows.update((all) => all.filter((row) => row.id !== rowId(kit.id)))
			await expect(source.updateItem(item.id, { name: 'Moon' })).rejects.toThrow(
				LibraryNotFoundError
			)
			expect(source.getItems(kit.id)).toEqual([])
			expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-1')
		})

		it('keeps waiting for a stored item when deleting its library here is rejected', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			const rows = backend.holdWorkerRows()
			const item = await added(source.addItem(kit.id, { content }))
			const server = backend.holdServer()
			const renaming = source.updateItem(item.id, { name: 'Moon' })
			await source.deleteLibrary(kit.id)
			await Promise.resolve()
			expect(source.getItems(kit.id)).toMatchObject([{ id: item.id }])
			server.fail()
			await vi.waitFor(() => expect(backend.rows.get()).toHaveLength(1))
			backend.holdServer().release()
			rows.release()
			await renaming
			expect(source.getItems(kit.id)).toMatchObject([{ id: item.id, name: 'Moon' }])
		})

		it('drops a stored item once the server confirms deleting its library here', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			backend.holdWorkerRows()
			const item = await added(source.addItem(kit.id, { content, thumbnail: png() }))
			const server = backend.holdServer()
			const renaming = source.updateItem(item.id, { name: 'Moon' })
			await source.deleteLibrary(kit.id)
			server.release()
			await expect(renaming).rejects.toThrow(LibraryNotFoundError)
			expect(source.getItems(kit.id)).toEqual([])
		})

		describe('when a stored item’s row doesn’t arrive', () => {
			afterEach(() => {
				vi.useRealTimers()
			})

			it('drops the item after a minute, as a collaborator may have deleted it', async () => {
				vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
				const { backend, source } = setUp()
				const kit = await source.createLibrary('Kit')
				backend.holdWorkerRows()
				const item = await added(source.addItem(kit.id, { content, thumbnail: png() }))
				const renaming = expect(source.updateItem(item.id, { name: 'Moon' })).rejects.toThrow(
					LibraryNotFoundError
				)
				const copying = copyLibrary(source, kit.id, 'acme')
				await vi.advanceTimersByTimeAsync(59_999)
				expect(source.getItems(kit.id)).toMatchObject([{ id: item.id }])
				await vi.advanceTimersByTimeAsync(1)
				expect(source.getItems(kit.id)).toEqual([])
				expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-1')
				await renaming
				await copying
				expect(backend.fetch.mock.calls.at(-1)![0]).toBe(`/api/app/libraries/${rowId(kit.id)}/copy`)
			})

			it("drops a copy whose row hasn't arrived after a minute, and what waits on it", async () => {
				const { backend, source } = setUp()
				const kit = await source.createLibrary('Kit')
				await added(source.addItem(kit.id, { name: 'Star', content }))
				vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
				backend.holdWorkerRows()
				const copy = await source.copyLibrary(kit.id, 'acme')
				const arriving = source.waitForLibraryRow(copy.id)
				await vi.advanceTimersByTimeAsync(59_999)
				expect(source.getLibraries().map((library) => library.id)).toContain(copy.id)
				await vi.advanceTimersByTimeAsync(1)
				expect(source.getLibraries().map((library) => library.id)).toEqual([kit.id])
				expect(source.getItems(copy.id)).toEqual([])
				expect(await arriving).toBe(false)
			})

			it('stops waiting for rows when thrown away', async () => {
				vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
				const { backend, source } = setUp()
				const kit = await source.createLibrary('Kit')
				const other = await source.createLibrary('Other')
				backend.holdWorkerRows()
				await added(source.addItem(kit.id, { content, thumbnail: png() }))
				await source.copyLibrary(other.id, 'acme')
				await vi.advanceTimersByTimeAsync(0)
				expect(vi.getTimerCount()).toBe(2)
				source.dispose()
				expect(vi.getTimerCount()).toBe(0)
			})

			it('starts no wait for a copy whose request finishes after it was thrown away', async () => {
				vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
				const { backend, source } = setUp()
				const kit = await source.createLibrary('Kit')
				backend.holdWorkerRows()
				const copying = source.copyLibrary(kit.id, 'acme')
				source.dispose()
				await copying
				await vi.advanceTimersByTimeAsync(0)
				expect(vi.getTimerCount()).toBe(0)
			})

			it('keeps an item whose row arrives in time', async () => {
				vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
				const { backend, source } = setUp()
				const kit = await source.createLibrary('Kit')
				const rows = backend.holdWorkerRows()
				const item = await added(source.addItem(kit.id, { content, thumbnail: png() }))
				rows.release()
				await vi.advanceTimersByTimeAsync(0)
				expect(backend.rows.get()[0].items).toHaveLength(1)
				expect(vi.getTimerCount()).toBe(0)
				await vi.advanceTimersByTimeAsync(60_000)
				expect(source.getItems(kit.id)).toMatchObject([{ id: item.id, thumbnail: 'blob:local-1' }])
				expect(URL.revokeObjectURL).not.toHaveBeenCalled()
			})
		})

		it('renames an item being added once its row has arrived', async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			const requests = backend.holdRequests()
			source.addItem(kit.id, { name: 'Star', content })
			const [pending] = source.getItems(kit.id)
			const renaming = source.updateItem(pending.id, { name: 'Moon' })
			requests.release()
			await renaming
			expect(source.getItems(kit.id)).toMatchObject([{ name: 'Moon' }])
		})
	})

	describe('copying a library', () => {
		async function withKit() {
			const setup = setUp()
			const kit = await setup.source.createLibrary('Kit')
			const star = await added(
				setup.source.addItem(kit.id, { name: 'Star', content, thumbnail: png() })
			)
			const moon = await added(setup.source.addItem(kit.id, { name: 'Moon', content }))
			return { ...setup, kit, star, moon }
		}

		it('lists the copy and its items at once, with the source items’ names and thumbnails', async () => {
			const { backend, source, kit, star } = await withKit()
			backend.holdRequests()
			source.copyLibrary(kit.id, 'acme')
			const copy = source.getLibraries().find((c) => c.id !== kit.id)!
			expect(copy).toMatchObject({ name: 'Kit', ownerId: 'acme' })
			expect(source.getItems(copy.id)).toMatchObject([
				{ name: 'Star', thumbnail: star.thumbnail, libraryId: copy.id },
				{ name: 'Moon', libraryId: copy.id },
			])
			expect(source.can('update-libraries', { libraries: [copy] })).toBe(true)
		})

		it('names the copy with getName, listed at once and sent to the server', async () => {
			const { backend, source, kit } = await withKit()
			const requests = backend.holdRequests()
			const copying = source.copyLibrary(kit.id, 'acme', { getName: (name) => `${name} (Copy)` })
			const pending = source.getLibraries().find((c) => c.id !== kit.id)!
			expect(pending.name).toBe('Kit (Copy)')
			expect(source.getItems(pending.id).map((i) => i.name)).toEqual(['Star', 'Moon'])
			requests.release()
			const copy = await copying
			const [, init] = backend.fetch.mock.calls.at(-1)!
			expect(JSON.parse(init!.body as string)).toMatchObject({ name: 'Kit (Copy)' })
			await vi.waitFor(() =>
				expect(backend.rows.get().find((row) => row.id === rowId(copy.id))?.name).toBe('Kit (Copy)')
			)
		})

		it("keeps each item's meta on its copy, while it's copied and from its row", async () => {
			const { backend, source } = setUp()
			const kit = await source.createLibrary('Kit')
			await added(source.addItem(kit.id, { name: 'Star', content, meta: { category: 'Sky' } }))
			const requests = backend.holdRequests()
			const copying = source.copyLibrary(kit.id, 'acme')
			const pending = source.getLibraries().find((c) => c.id !== kit.id)!
			expect(source.getItems(pending.id).map((i) => i.meta)).toEqual([{ category: 'Sky' }])
			requests.release()
			const copy = await copying
			await vi.waitFor(() =>
				expect(backend.rows.get().find((row) => row.id === rowId(copy.id))?.items).toHaveLength(1)
			)
			const second = new TldrawAppLibrariesSource(backend.app, backend.getToken)
			second.loadItems(copy.id)
			expect(second.getItems(copy.id).map((i) => i.meta)).toEqual([{ category: 'Sky' }])
		})

		it("copies the library's meta without the starter pack's packId", async () => {
			const { backend, source } = setUp()
			const pack = await source.createLibrary('Icons', {
				meta: { packId: 'icons', packVersion: 1 },
			})
			const requests = backend.holdRequests()
			const copying = source.copyLibrary(pack.id, 'acme')
			const pending = source.getLibraries().find((c) => c.id !== pack.id)!
			expect(pending.meta).toEqual({ packVersion: 1 })
			requests.release()
			const copy = await copying
			await vi.waitFor(() =>
				expect(backend.rows.get().find((row) => row.id === rowId(copy.id))?.meta).toEqual({
					packVersion: 1,
				})
			)
		})

		it('places an item being copied from its source item’s content', async () => {
			const { backend, source, kit } = await withKit()
			const requests = backend.holdRequests()
			source.copyLibrary(kit.id, 'acme')
			const copy = source.getLibraries().find((c) => c.id !== kit.id)!
			const [pending] = source.getItems(copy.id)
			const loading = source.getItemContent(pending.id)
			requests.release()
			expect(await loading).toEqual(content)
		})

		it('sends the ids it listed the copy under, and keeps them once the rows arrive', async () => {
			const { backend, source, kit, star, moon } = await withKit()
			const rows = backend.holdWorkerRows()
			const copying = source.copyLibrary(kit.id, 'acme')
			const listed = source.getLibraries().find((c) => c.id !== kit.id)!
			const listedItems = source.getItems(listed.id)
			const copy = await copying
			expect(copy.id).toBe(listed.id)
			const [, init] = backend.fetch.mock.calls.at(-1)!
			const body = JSON.parse(init!.body as string)
			expect(body.id).toBe(rowId(listed.id))
			expect(body.itemIds).toEqual({
				[rowId(star.id)]: rowId(listedItems[0].id),
				[rowId(moon.id)]: rowId(listedItems[1].id),
			})
			// answered, but the rows haven't arrived through Zero yet
			expect(source.getItems(copy.id)).toEqual(listedItems)
			rows.release()
			await vi.waitFor(() => expect(backend.rows.get()).toHaveLength(2))
			expect(source.getLibraries().map((c) => c.id)).toEqual([kit.id, listed.id])
			expect(source.getItems(copy.id).map((i) => [i.id, i.name])).toEqual(
				listedItems.map((i) => [i.id, i.name])
			)
			expect(source.getItems(copy.id)[0].thumbnail).toMatch(/^https:\/\/content\.test\//)
		})

		it('drops the copy when the worker fails, and rejects', async () => {
			const { backend, source, kit } = await withKit()
			const requests = backend.holdRequests()
			const copying = source.copyLibrary(kit.id, 'acme')
			const copy = source.getLibraries().find((c) => c.id !== kit.id)!
			const renaming = source.renameLibrary(copy.id, 'Copied kit')
			requests.fail()
			await expect(copying).rejects.toThrow("Couldn't copy the library: 500")
			expect(source.getLibraries().map((c) => c.id)).toEqual([kit.id])
			expect(source.getItems(copy.id)).toEqual([])
			await expect(renaming).rejects.toThrow(LibraryNotFoundError)
		})

		it('renames a copy once its row has arrived', async () => {
			const { backend, source, kit } = await withKit()
			const rows = backend.holdWorkerRows()
			source.copyLibrary(kit.id, 'acme')
			const copy = source.getLibraries().find((c) => c.id !== kit.id)!
			const renaming = source.renameLibrary(copy.id, 'Copied kit')
			rows.release()
			await renaming
			expect(source.getLibraries().find((c) => c.id === copy.id)?.name).toBe('Copied kit')
		})

		it('keeps an item added to the copy while it was being copied', async () => {
			const { backend, source, kit } = await withKit()
			const rows = backend.holdWorkerRows()
			const copy = await source.copyLibrary(kit.id, 'acme')
			source.addItem(copy.id, { name: 'Sun', content })
			backend.holdRequests()
			rows.release()
			await vi.waitFor(() => expect(backend.rows.get()).toHaveLength(2))
			await vi.waitFor(() => expect(backend.fetch).toHaveBeenCalledTimes(4))
			expect(source.getItems(copy.id).map((i) => i.name)).toEqual(['Star', 'Moon', 'Sun'])
		})

		it('moves an item into a copy once its row has arrived', async () => {
			const { backend, source, kit, star } = await withKit()
			const rows = backend.holdWorkerRows()
			source.copyLibrary(kit.id, 'acme')
			const copy = source.getLibraries().find((c) => c.id !== kit.id)!
			const moving = source.moveItem(star.id, copy.id)
			rows.release()
			await moving
			const copyRow = backend.rows.get().find((row) => row.id === rowId(copy.id))!
			expect(copyRow.items.map((item) => item.id)).toContain(rowId(star.id))
		})

		it('copies a new library only once the server has it', async () => {
			const { backend, source } = setUp()
			const server = backend.holdServer()
			const kit = await source.createLibrary('Kit')
			const copying = source.copyLibrary(kit.id, 'acme')
			await Promise.resolve()
			expect(source.getLibraries()).toHaveLength(2)
			expect(backend.fetch).not.toHaveBeenCalled()
			server.release()
			await copying
			expect(backend.fetch).toHaveBeenCalledOnce()
		})
	})

	describe('changes before the server confirms them', () => {
		const mutations = {
			renameLibrary: async (source: TldrawAppLibrariesSource, kit: TLLibrary) =>
				source.renameLibrary(kit.id, 'Renamed'),
			deleteLibrary: async (source: TldrawAppLibrariesSource, kit: TLLibrary) =>
				source.deleteLibrary(kit.id),
			updateItem: async (source: TldrawAppLibrariesSource, kit: TLLibrary) =>
				source.updateItem(source.getItems(kit.id)[0].id, {
					name: 'Renamed',
					meta: { starred: true },
				}),
			moveItem: async (source: TldrawAppLibrariesSource, kit: TLLibrary, other: TLLibrary) =>
				source.moveItem(source.getItems(kit.id)[0].id, other.id),
			deleteItem: async (source: TldrawAppLibrariesSource, kit: TLLibrary) =>
				source.deleteItem(source.getItems(kit.id)[0].id),
		}

		it.each(Object.entries(mutations))(
			'%s resolves once applied locally, and is rolled back with a toast if the server rejects it',
			async (_, mutate) => {
				const { backend, source } = setUp()
				const kit = await source.createLibrary('Kit')
				const other = await source.createLibrary('Other')
				await added(source.addItem(kit.id, { name: 'Star', content }))
				const before = backend.rows.get()
				const server = backend.holdServer()

				await mutate(source, kit, other)
				expect(backend.rows.get()).not.toEqual(before)
				expect(backend.showMutationRejectionToast).not.toHaveBeenCalled()

				server.fail()
				await vi.waitFor(() => expect(backend.rows.get()).toEqual(before))
				expect(backend.showMutationRejectionToast).toHaveBeenCalledWith({
					type: 'app',
					message: 'forbidden',
				})
			}
		)
	})

	it('releases the thumbnails it made when deleting an item, and when disposed', async () => {
		const { source } = setUp()
		const kit = await source.createLibrary('Kit')
		const first = await added(source.addItem(kit.id, { content, thumbnail: png() }))
		await added(source.addItem(kit.id, { content, thumbnail: png() }))
		await source.deleteItem(first.id)
		expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-1')
		source.dispose()
		expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-2')
	})

	it('releases the thumbnails it made for the items of a library it deletes', async () => {
		const { source } = setUp()
		const kit = await source.createLibrary('Kit')
		const other = await source.createLibrary('Other')
		await added(source.addItem(kit.id, { content, thumbnail: png() }))
		await added(source.addItem(other.id, { content, thumbnail: png() }))
		await source.deleteLibrary(kit.id)
		expect(vi.mocked(URL.revokeObjectURL).mock.calls).toEqual([['blob:local-1']])
	})

	describe('resolveThumbnail', () => {
		const uploads = 'https://tldrawusercontent.com'
		const context = (
			overrides: Partial<TLLibraryThumbnailContext> = {}
		): TLLibraryThumbnailContext => ({
			colorMode: 'light',
			width: 128,
			dpr: 2,
			networkEffectiveType: '4g',
			...overrides,
		})
		const itemWith = (thumbnail?: string | { light: string; dark: string }) =>
			LibraryItemRecordType.create({
				libraryId: LibraryRecordType.createId('kit'),
				index: 'a1' as IndexKey,
				...(thumbnail ? { thumbnail } : {}),
			})

		it('resizes a stored thumbnail to the tile at the screen density', () => {
			const { source } = setUp()
			const item = itemWith(`${uploads}/abc-png`)
			expect(source.resolveThumbnail(item, context())).toBe(
				`${uploads}/cdn-cgi/image/w=256,format=auto/abc-png`
			)
			expect(source.resolveThumbnail(item, context({ networkEffectiveType: '3g' }))).toBe(
				`${uploads}/cdn-cgi/image/w=128,format=auto/abc-png`
			)
		})

		it("picks the colour mode's thumbnail", () => {
			const { source } = setUp()
			const item = itemWith({ light: `${uploads}/light-png`, dark: `${uploads}/dark-png` })
			expect(source.resolveThumbnail(item, context({ colorMode: 'dark' }))).toBe(
				`${uploads}/cdn-cgi/image/w=256,format=auto/dark-png`
			)
			expect(source.resolveThumbnail(item, context({ colorMode: 'light' }))).toBe(
				`${uploads}/cdn-cgi/image/w=256,format=auto/light-png`
			)
		})

		it('passes object URLs, data URIs and SVG thumbnails through unchanged', () => {
			const { source } = setUp()
			for (const src of [
				'blob:http://localhost:3000/1234',
				'data:image/png;base64,AAAA',
				`${uploads}/abc-svg`,
			]) {
				expect(source.resolveThumbnail(itemWith(src), context())).toBe(src)
			}
		})

		it('has no URL for an item without a thumbnail', () => {
			const { source } = setUp()
			expect(source.resolveThumbnail(itemWith(), context())).toBeNull()
		})
	})
})
