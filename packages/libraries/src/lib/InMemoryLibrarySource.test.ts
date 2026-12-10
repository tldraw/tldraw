import { react } from '@tldraw/state'
import {
	LibraryRecordType,
	createShapeId,
	createTLSchema,
	type TLLibraryId,
} from '@tldraw/tlschema'
import { getIndexBelow, type IndexKey } from '@tldraw/utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryLibrarySource } from './InMemoryLibrarySource'
import {
	LibraryNotFoundError,
	LibraryPermissionError,
	type TLLibraryPermission,
} from './LibrarySource'
import { LibraryItemRecordType, type TLLibraryItem, type TLLibraryItemContent } from './schema'
import { whenItemsStored } from './whenItemsStored'

// An add, once its items are stored as well as listed.
async function added<T extends TLLibraryItem | TLLibraryItem[]>(adding: Promise<T>) {
	const result = await adding
	await whenItemsStored((Array.isArray(result) ? result : [result]).map((item) => item.id))
	return result
}

const shapeId = createShapeId('box')
const pack = LibraryRecordType.createId('pack')
const card = LibraryItemRecordType.createId('card')
const missingLibrary = LibraryRecordType.createId('nope')
const missingItem = LibraryItemRecordType.createId('nope')

const prefabs = () => LibraryRecordType.create({ id: pack, name: 'Prefabs' })
const cardItem = () =>
	LibraryItemRecordType.create({ id: card, libraryId: pack, index: 'a1' as IndexKey, name: 'Card' })

const png = () => new Blob(['png'], { type: 'image/png' })

// Sources answer for a library by its id, so the rest of the record doesn't matter here.
const libraries = (...ids: TLLibraryId[]) => ({
	libraries: ids.map((id) => LibraryRecordType.create({ id, name: 'Library' })),
})
const newItemsIn = (libraryId: TLLibraryId) => ({ items: [{ libraryId }] })

function content(): TLLibraryItemContent {
	return {
		formatVersion: 1,
		content: {
			shapes: [{ id: shapeId, type: 'geo', x: 0, y: 0, props: {} }] as any,
			bindings: [],
			rootShapeIds: [shapeId],
			assets: [],
			schema: createTLSchema().serialize(),
		},
	}
}

describe('InMemoryLibrarySource', () => {
	it('creates and renames libraries', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		expect(source.getLibraries()).toEqual([library])

		await source.renameLibrary(library.id, 'Icons')
		expect(source.getLibraries()).toEqual([{ ...library, name: 'Icons' }])
	})

	it('rejects blank library names', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		await expect(source.renameLibrary(library.id, ' ')).rejects.toThrow()
		await expect(source.createLibrary('')).rejects.toThrow()
		expect(source.getLibraries()).toEqual([library])
	})

	it('adds items and serves their content separately from the listing', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const item = await added(
			source.addItem(library.id, {
				name: 'Card',
				content: content(),
			})
		)

		expect(item).toMatchObject({ libraryId: library.id, name: 'Card', version: 1 })
		expect(item).not.toHaveProperty('content')
		const listed = source.getItems(library.id)
		expect(listed).toEqual([item])
		expect(listed[0]).not.toHaveProperty('content')
		expect(await source.getItemContent(item.id)).toEqual(content())
	})

	it('stores the meta an item is given, as its own copy', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const meta = { category: 'Actions', tags: ['button'] }
		const item = await added(source.addItem(library.id, { content: content(), meta }))
		const plain = await added(source.addItem(library.id, { content: content() }))
		meta.tags.push('changed')
		expect(item.meta).toEqual({ category: 'Actions', tags: ['button'] })
		expect(plain.meta).toEqual({})
	})

	it('adds an item without a name', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const item = await added(source.addItem(library.id, { content: content() }))
		expect(item.libraryId).toBe(library.id)
		expect(item).not.toHaveProperty('name')
	})

	it('gives each image of a light and dark pair its own url', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const item = await added(
			source.addItem(library.id, {
				name: 'Card',
				content: content(),
				thumbnail: { light: png(), dark: png() },
			})
		)
		expect(item.thumbnail).toEqual({
			light: expect.stringMatching(/^blob:/),
			dark: expect.stringMatching(/^blob:/),
		})
		const { light, dark } = item.thumbnail as { light: string; dark: string }
		expect(dark).not.toBe(light)
	})

	it('keeps a single thumbnail a single url', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const item = await added(source.addItem(library.id, { content: content(), thumbnail: png() }))
		expect(item.thumbnail).toMatch(/^blob:/)
	})

	it('renames items and rejects blank names', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const item = await added(source.addItem(library.id, { name: 'Card', content: content() }))

		await source.updateItem(item.id, { name: 'Header' })
		expect(source.getItems(library.id)).toEqual([{ ...item, name: 'Header' }])
		await expect(source.updateItem(item.id, { name: '  ' })).rejects.toThrow()
		expect(source.getItems(library.id)).toEqual([{ ...item, name: 'Header' }])
	})

	it('merges meta into an item’s meta key by key, leaving its name', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const item = await added(
			source.addItem(library.id, {
				name: 'Card',
				content: content(),
				meta: { category: 'Cards', tags: ['a'] },
			})
		)

		await source.updateItem(item.id, { meta: { tags: ['b'], starred: true } })
		expect(source.getItems(library.id)).toEqual([
			{ ...item, meta: { category: 'Cards', tags: ['b'], starred: true } },
		])
		await source.updateItem(item.id, { name: 'Header', meta: { category: null } })
		expect(source.getItems(library.id)).toEqual([
			{ ...item, name: 'Header', meta: { category: null, tags: ['b'], starred: true } },
		])
	})

	it('reports a missing item as not found, not as forbidden', async () => {
		const source = new InMemoryLibrarySource({ can: () => false })
		await expect(source.updateItem(missingItem, { name: 'Name' })).rejects.toThrow(
			LibraryNotFoundError
		)
		await expect(source.deleteItem(missingItem)).rejects.toThrow(LibraryNotFoundError)
	})

	it('adds several items together, in the order given', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const listings: string[][] = []
		const stop = react('listing', () => {
			listings.push(source.getItems(library.id).map((item) => item.name ?? ''))
		})

		const items = await added(
			source.addItems(library.id, [
				{ name: 'Panel', content: content() },
				{ name: 'Card', content: content(), thumbnail: png() },
				{ name: 'Input', content: content() },
			])
		)
		stop()

		expect(items.map((item) => item.name)).toEqual(['Panel', 'Card', 'Input'])
		expect(source.getItems(library.id)).toEqual(items)
		expect(listings).toEqual([[], ['Panel', 'Card', 'Input']])
		expect(items[0].createdAt).toBeLessThan(items[1].createdAt!)
		expect(items[1].createdAt).toBeLessThan(items[2].createdAt!)
		expect(items[1].thumbnail).toMatch(/^blob:/)
		expect(await source.getItemContent(items[2].id)).toEqual(content())
	})

	it("indexes added items after the library's others, and lists items by index", async () => {
		const later = LibraryItemRecordType.create({ libraryId: pack, index: 'a5' as IndexKey })
		const earlier = LibraryItemRecordType.create({ libraryId: pack, index: 'a2' as IndexKey })
		const source = new InMemoryLibrarySource({
			initial: {
				libraries: [prefabs()],
				items: [later, earlier],
				contents: { [later.id]: content(), [earlier.id]: content() },
			},
		})
		expect(source.getItems(pack).map((item) => item.index)).toEqual(['a2', 'a5'])

		const items = await added(
			source.addItems(pack, [
				{ name: 'One', content: content() },
				{ name: 'Two', content: content() },
			])
		)
		expect(items.map((item) => item.index)).toEqual(['a6', 'a7'])
		expect(source.getItems(pack).map((item) => item.index)).toEqual(['a2', 'a5', 'a6', 'a7'])
	})

	it('reorders an item within its library', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const [button, card] = await added(
			source.addItems(library.id, [
				{ name: 'Button', content: content() },
				{ name: 'Card', content: content() },
			])
		)
		await source.reorderItem(card.id, getIndexBelow(button.index))
		expect(source.getItems(library.id).map((item) => item.name)).toEqual(['Card', 'Button'])
		await expect(source.reorderItem(card.id, 'nope' as IndexKey)).rejects.toThrow()
		await expect(source.reorderItem(missingItem, 'a1' as IndexKey)).rejects.toThrow(
			LibraryNotFoundError
		)
	})

	it("refuses to reorder an item in a library the user can't change", async () => {
		const source = new InMemoryLibrarySource({
			initial: { libraries: [prefabs()], items: [cardItem()], contents: { [card]: content() } },
			can: (permission) => permission !== 'update-library-items',
		})
		await expect(source.reorderItem(card, 'a5' as IndexKey)).rejects.toThrow(LibraryPermissionError)
		expect(source.getItems(pack)[0].index).toBe('a1')
	})

	it('adds none of the items when one is refused', async () => {
		const create = vi.spyOn(URL, 'createObjectURL')
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		await expect(
			source.addItems(library.id, [
				{ name: 'Button', content: content(), thumbnail: png() },
				{ name: ' ', content: content() },
			])
		).rejects.toThrow()
		expect(source.getItems(library.id)).toEqual([])
		expect(create).not.toHaveBeenCalled()
		create.mockRestore()
	})

	describe('thumbnail urls', () => {
		afterEach(() => vi.restoreAllMocks())

		it('releases the urls when their item is deleted', async () => {
			const revoke = vi.spyOn(URL, 'revokeObjectURL')
			const source = new InMemoryLibrarySource()
			const library = await source.createLibrary('Wireframes')
			const item = await added(
				source.addItem(library.id, {
					content: content(),
					thumbnail: { light: png(), dark: png() },
				})
			)
			await source.deleteItem(item.id)
			const { light, dark } = item.thumbnail as { light: string; dark: string }
			expect(revoke).toHaveBeenCalledWith(light)
			expect(revoke).toHaveBeenCalledWith(dark)
		})

		it('creates no url for an item that fails validation', async () => {
			const create = vi.spyOn(URL, 'createObjectURL')
			const source = new InMemoryLibrarySource()
			const library = await source.createLibrary('Wireframes')
			await expect(
				source.addItem(library.id, {
					name: ' ',
					content: content(),
					thumbnail: { light: png(), dark: png() },
				})
			).rejects.toThrow()
			expect(create).not.toHaveBeenCalled()
		})
	})

	it('deletes items and their content', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const item = await added(
			source.addItem(library.id, {
				name: 'Card',
				content: content(),
			})
		)

		await source.deleteItem(item.id)
		expect(source.getItems(library.id)).toEqual([])
		await expect(source.getItemContent(item.id)).rejects.toThrow(LibraryNotFoundError)
	})

	it('moves an item to the end of another library, keeping its id and content', async () => {
		const source = new InMemoryLibrarySource()
		const from = await source.createLibrary('Wireframes')
		const to = await source.createLibrary('Icons')
		const item = await added(source.addItem(from.id, { name: 'Card', content: content() }))
		const there = await added(source.addItem(to.id, { name: 'Icon', content: content() }))
		await source.moveItem(item.id, to.id)
		expect(source.getItems(from.id)).toEqual([])
		expect(source.getItems(to.id).map((i) => i.id)).toEqual([there.id, item.id])
		expect(source.getItems(to.id)[1].index > there.index).toBe(true)
		expect(await source.getItemContent(item.id)).toEqual(content())
	})

	it('refuses to move an item out of or into a read-only library', async () => {
		const source = new InMemoryLibrarySource({
			initial: { libraries: [prefabs()], items: [], contents: {} },
			can: (_, libraryId) => libraryId !== pack,
		})
		const writable = await source.createLibrary('Mine')
		const item = await added(source.addItem(writable.id, { content: content() }))
		await expect(source.moveItem(item.id, pack)).rejects.toThrow(LibraryPermissionError)
		await expect(source.moveItem(item.id, missingLibrary)).rejects.toThrow(LibraryNotFoundError)
	})

	describe('owners', () => {
		const owners = [
			{ id: 'home', name: 'Personal' },
			{ id: 'acme', name: 'Acme workspace' },
		]

		it('gives new libraries to the first owner', async () => {
			const source = new InMemoryLibrarySource({ owners })
			expect(source.getLibraryOwners()).toEqual(owners)
			const library = await source.createLibrary('Wireframes')
			expect(library.ownerId).toBe('home')
		})

		it('gives new libraries to the default owner, unless they name one', async () => {
			const source = new InMemoryLibrarySource({ owners, defaultOwnerId: 'acme' })
			expect(source.getDefaultOwnerId()).toBe('acme')
			expect((await source.createLibrary('Wireframes')).ownerId).toBe('acme')
			expect((await source.createLibrary('Icons', { ownerId: 'home' })).ownerId).toBe('home')
		})

		it('refuses a new library for a missing owner', async () => {
			const source = new InMemoryLibrarySource({ owners })
			await expect(source.createLibrary('Wireframes', { ownerId: 'nobody' })).rejects.toThrow(
				LibraryNotFoundError
			)
			expect(source.getLibraries()).toEqual([])
		})

		it('lets a subclass list its own owners, checking starting data only against given ones', async () => {
			class WorkspaceSource extends InMemoryLibrarySource {
				override getLibraryOwners() {
					return owners
				}
			}
			const source = new WorkspaceSource({
				initial: { libraries: [{ ...prefabs(), ownerId: 'acme' }], items: [], contents: {} },
			})
			expect((await source.createLibrary('Mine')).ownerId).toBe('home')
			await expect(source.createLibrary('Theirs', { ownerId: 'nobody' })).rejects.toThrow(
				LibraryNotFoundError
			)
		})

		it('refuses a default owner that is not an owner', () => {
			expect(() => new InMemoryLibrarySource({ owners, defaultOwnerId: 'nobody' })).toThrow(
				'not one of the owners'
			)
		})

		it('leaves the owner out without owners', async () => {
			const source = new InMemoryLibrarySource()
			expect(source.getLibraryOwners()).toEqual([])
			expect(source.getDefaultOwnerId()).toBeUndefined()
			const library = await source.createLibrary('Wireframes')
			expect(library.ownerId).toBeUndefined()
		})

		it('refuses starting data owned by a missing owner', () => {
			expect(
				() =>
					new InMemoryLibrarySource({
						owners,
						initial: {
							libraries: [{ ...prefabs(), ownerId: 'nobody' }],
							items: [],
							contents: {},
						},
					})
			).toThrow('missing owner')
		})
	})

	it('deleting a library deletes its items', async () => {
		const source = new InMemoryLibrarySource()
		const keep = await source.createLibrary('Keep')
		const drop = await source.createLibrary('Drop')
		const kept = await added(source.addItem(keep.id, { name: 'A', content: content() }))
		const dropped = await added(
			source.addItem(drop.id, {
				name: 'B',
				content: content(),
			})
		)

		await source.deleteLibrary(drop.id)
		expect(source.getLibraries()).toEqual([keep])
		expect(source.getItems(keep.id)).toEqual([kept])
		await expect(source.getItemContent(dropped.id)).rejects.toThrow(LibraryNotFoundError)
	})

	it('reports a missing library as not found, not as forbidden', async () => {
		const source = new InMemoryLibrarySource({ can: () => false })
		await expect(source.renameLibrary(missingLibrary, 'Name')).rejects.toThrow(LibraryNotFoundError)
		await expect(source.addItem(missingLibrary, { name: 'A', content: content() })).rejects.toThrow(
			LibraryNotFoundError
		)
	})

	it('allows creating and deleting libraries and adding items by default', () => {
		const source = new InMemoryLibrarySource({
			initial: { libraries: [prefabs()], items: [], contents: {} },
		})
		expect(source.can('create-libraries')).toBe(true)
		expect(source.can('create-library-items', newItemsIn(pack))).toBe(true)
		expect(source.can('delete-libraries', libraries(pack))).toBe(true)
	})

	it('answers no for a library that does not exist, without asking the rule', () => {
		const can = vi.fn(() => true)
		const source = new InMemoryLibrarySource({ can })
		expect(source.can('create-library-items', newItemsIn(missingLibrary))).toBe(false)
		expect(can).not.toHaveBeenCalled()
	})

	it('answers no for an owner it does not list, without asking the rule', () => {
		const can = vi.fn(() => true)
		const source = new InMemoryLibrarySource({ owners: [{ id: 'home', name: 'Home' }], can })
		expect(source.can('create-libraries', { libraries: [{ ownerId: 'nobody' }] })).toBe(false)
		expect(can).not.toHaveBeenCalled()
	})

	it('asks the rule about new libraries for an owner', async () => {
		const can = vi.fn(
			(_: TLLibraryPermission, target?: TLLibraryId | { ownerId: string }) =>
				typeof target !== 'object' || target.ownerId !== 'acme'
		)
		const source = new InMemoryLibrarySource({
			owners: [
				{ id: 'home', name: 'Home' },
				{ id: 'acme', name: 'Acme' },
			],
			can,
		})
		expect(source.can('create-libraries', { libraries: [{ ownerId: 'home' }] })).toBe(true)
		expect(source.can('create-libraries', { libraries: [{ ownerId: 'acme' }] })).toBe(false)
		expect(can).toHaveBeenCalledWith('create-libraries', { ownerId: 'acme' })
		expect((await source.createLibrary('Mine')).ownerId).toBe('home')
		await expect(source.createLibrary('Theirs', { ownerId: 'acme' })).rejects.toThrow(
			LibraryPermissionError
		)
	})

	it('refuses creation, updates and deletion while keeping read-only content accessible', async () => {
		const source = new InMemoryLibrarySource({
			can: () => false,
			initial: {
				libraries: [prefabs()],
				items: [cardItem()],
				contents: { [card]: content() },
			},
		})
		expect(source.can('create-libraries')).toBe(false)
		expect(source.can('create-library-items', newItemsIn(pack))).toBe(false)
		await expect(source.createLibrary('New')).rejects.toThrow(LibraryPermissionError)
		await expect(source.deleteItem(card)).rejects.toThrow(LibraryPermissionError)
		await expect(source.updateItem(card, { meta: { x: 1 } })).rejects.toThrow(
			LibraryPermissionError
		)
		await expect(source.deleteLibrary(pack)).rejects.toThrow(LibraryPermissionError)
		expect(await source.getItemContent(card)).toEqual(content())
	})

	it('refuses writes to a read-only library in a writable source', async () => {
		const source = new InMemoryLibrarySource({
			initial: {
				libraries: [prefabs()],
				items: [],
				contents: {},
			},
			can: (_, libraryId) => libraryId !== pack,
		})
		expect(source.can('create-libraries')).toBe(true)
		expect(source.can('create-library-items', newItemsIn(pack))).toBe(false)
		await expect(source.addItem(pack, { name: 'A', content: content() })).rejects.toThrow(
			LibraryPermissionError
		)
	})

	it('rejects starting data with items that have no library or no content', () => {
		const item = cardItem()
		expect(
			() =>
				new InMemoryLibrarySource({
					initial: { libraries: [], items: [item], contents: { [card]: content() } },
				})
		).toThrow(/missing library/)
		expect(
			() =>
				new InMemoryLibrarySource({
					initial: { libraries: [prefabs()], items: [item], contents: {} },
				})
		).toThrow(/no content/)
	})

	it('rejects an empty initial library name', () => {
		expect(
			() =>
				new InMemoryLibrarySource({
					initial: {
						libraries: [{ ...prefabs(), name: '' }],
						items: [],
						contents: {},
					},
				})
		).toThrow('Expected a non-empty string')
	})

	it('updates reactive readers when libraries change', async () => {
		const source = new InMemoryLibrarySource()
		const seen: string[][] = []
		const stop = react('names', () => {
			seen.push(source.getLibraries().map((c) => c.name))
		})

		const library = await source.createLibrary('Wireframes')
		await source.renameLibrary(library.id, 'Icons')
		stop()

		expect(seen).toEqual([[], ['Wireframes'], ['Icons']])
	})
	it('only re-runs a listing when its own library changes', async () => {
		const source = new InMemoryLibrarySource()
		const a = await source.createLibrary('A')
		const b = await source.createLibrary('B')
		let runs = 0
		const stop = react('listing a', () => {
			source.getItems(a.id)
			runs++
		})

		await added(source.addItem(b.id, { name: 'In B', content: content() }))
		expect(runs).toBe(1)
		await added(source.addItem(a.id, { name: 'In A', content: content() }))
		expect(runs).toBe(2)
		stop()
	})

	it('rejects starting data with content no item lists, or duplicate ids', () => {
		const library = prefabs()
		const item = cardItem()
		const orphan = LibraryItemRecordType.createId('orphan')
		expect(
			() =>
				new InMemoryLibrarySource({
					initial: {
						libraries: [library],
						items: [item],
						contents: { [card]: content(), [orphan]: content() },
					},
				})
		).toThrow(/orphan has no item/)
		expect(
			() =>
				new InMemoryLibrarySource({
					initial: { libraries: [library, library], items: [], contents: {} },
				})
		).toThrow(/Duplicate ids/)
		expect(
			() =>
				new InMemoryLibrarySource({
					initial: {
						libraries: [library],
						items: [item, item],
						contents: { [card]: content() },
					},
				})
		).toThrow(/Duplicate ids/)
	})

	it('keeps its own copy of item content', async () => {
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const passed = content()
		const item = await added(source.addItem(library.id, { content: passed }))

		passed.content.rootShapeIds.length = 0
		const loaded = await source.getItemContent(item.id)
		loaded.content.shapes.length = 0

		expect(await source.getItemContent(item.id)).toEqual(content())
	})

	it('answers for every record it is asked about, asking the rule about each', async () => {
		const can = vi.fn((_: TLLibraryPermission, target?: TLLibraryId | { ownerId: string }) => {
			return target !== pack
		})
		const source = new InMemoryLibrarySource({
			initial: { libraries: [prefabs()], items: [cardItem()], contents: { [card]: content() } },
			can,
		})
		const mine = await source.createLibrary('Mine')
		can.mockClear()
		expect(source.can('update-libraries', libraries(mine.id))).toBe(true)
		expect(source.can('update-libraries', libraries(mine.id, pack))).toBe(false)
		expect(can).toHaveBeenCalledWith('update-libraries', mine.id)
		expect(can).toHaveBeenCalledWith('update-libraries', pack)
		expect(source.can('delete-library-items', { items: source.getItems(pack) })).toBe(false)
		expect(
			source.can('create-libraries', { libraries: [{ parentId: mine.id }, { parentId: pack }] })
		).toBe(false)
		expect(source.can('create-libraries', { libraries: [{ parentId: mine.id }, {}] })).toBe(true)
	})

	it('releases every thumbnail url on dispose', async () => {
		const revoke = vi.spyOn(URL, 'revokeObjectURL')
		const source = new InMemoryLibrarySource()
		const library = await source.createLibrary('Wireframes')
		const item = await added(
			source.addItem(library.id, {
				content: content(),
				thumbnail: { light: png(), dark: png() },
			})
		)
		source.dispose()
		const { light, dark } = item.thumbnail as { light: string; dark: string }
		expect(revoke).toHaveBeenCalledWith(light)
		expect(revoke).toHaveBeenCalledWith(dark)
		revoke.mockRestore()
	})
})

describe('InMemoryLibrarySource shown in a document', () => {
	const kit = LibraryRecordType.createId('kit')
	const mine = LibraryRecordType.createId('mine')
	const board = LibraryRecordType.createId('board')

	function setUp(can?: (permission: TLLibraryPermission) => boolean) {
		return new InMemoryLibrarySource({
			initial: {
				libraries: [
					prefabs(),
					LibraryRecordType.create({ id: kit, name: 'Kit' }),
					LibraryRecordType.create({ id: mine, name: 'My stash' }),
					LibraryRecordType.create({ id: board, name: 'Board' }),
				],
				items: [cardItem()],
				contents: { [card]: content() },
			},
			shownInDocument: [
				{ libraryId: board, placement: 'housed' },
				{ libraryId: mine, placement: 'default' },
			],
			...(can ? { can } : {}),
		})
	}

	const names = (libraries: { name: string }[]) => libraries.map((library) => library.name)

	it('shows only the libraries in the document, and offers the rest', () => {
		const source = setUp()
		expect(names(source.getLibraries())).toEqual(['My stash', 'Board'])
		expect(names(source.getAvailableLibraries!())).toEqual(['Prefabs', 'Kit'])
		expect(source.getLibraryPlacement!(board)).toBe('housed')
		expect(source.getLibraryPlacement!(mine)).toBe('default')
		expect(source.getLibraryPlacement!(pack)).toBeUndefined()
		expect(source.getItems(pack).map((item) => item.name)).toEqual(['Card'])
	})

	it('adds an available library, and removes it again', async () => {
		const source = setUp()
		expect(source.can('update-document-libraries', libraries(pack))).toBe(true)
		await source.addLibraryToDocument!(pack)
		expect(names(source.getLibraries())).toEqual(['My stash', 'Prefabs', 'Board'])
		expect(names(source.getAvailableLibraries!())).toEqual(['Kit'])
		expect(source.getLibraryPlacement!(pack)).toBe('added')

		await source.addLibraryToDocument!(pack)
		expect(source.getLibraryPlacement!(pack)).toBe('added')

		await source.removeLibraryFromDocument!(pack)
		expect(names(source.getLibraries())).toEqual(['My stash', 'Board'])
		expect(source.getItems(pack).map((item) => item.name)).toEqual(['Card'])
	})

	it('moves a library up and down among those in the document, never past the default', async () => {
		const source = setUp()
		await source.addLibraryToDocument!(pack)
		await source.addLibraryToDocument!(kit)
		expect(names(source.getLibraries())).toEqual(['My stash', 'Prefabs', 'Kit', 'Board'])
		expect(source.canMoveLibraryInDocument!(pack, 'up')).toBe(false)
		expect(source.canMoveLibraryInDocument!(pack, 'down')).toBe(true)
		expect(source.canMoveLibraryInDocument!(board, 'down')).toBe(false)
		expect(source.canMoveLibraryInDocument!(mine, 'up')).toBe(false)
		expect(source.canMoveLibraryInDocument!(mine, 'down')).toBe(false)
		// Nowhere to go is nothing to do.
		await source.moveLibraryInDocument!(pack, 'up')
		await source.moveLibraryInDocument!(mine, 'down')
		expect(names(source.getLibraries())).toEqual(['My stash', 'Prefabs', 'Kit', 'Board'])

		await source.moveLibraryInDocument!(board, 'up')
		expect(names(source.getLibraries()).filter((name) => name !== 'My stash')).toEqual([
			'Prefabs',
			'Board',
			'Kit',
		])
		await source.moveLibraryInDocument!(pack, 'down')
		expect(names(source.getLibraries()).filter((name) => name !== 'My stash')).toEqual([
			'Board',
			'Prefabs',
			'Kit',
		])
		expect(source.canMoveLibraryInDocument!(board, 'up')).toBe(false)
		expect(source.canMoveLibraryInDocument!(kit, 'down')).toBe(false)
	})

	it('removes only added libraries', async () => {
		const source = setUp()
		expect(source.getLibraryPlacement!(board)).toBe('housed')
		expect(source.getLibraryPlacement!(mine)).toBe('default')
		await expect(source.removeLibraryFromDocument!(board)).rejects.toThrow(LibraryPermissionError)
		await expect(source.removeLibraryFromDocument!(mine)).rejects.toThrow(LibraryPermissionError)
		await expect(source.addLibraryToDocument!(missingLibrary)).rejects.toThrow(LibraryNotFoundError)
	})

	it("never renames or deletes the user's default library", async () => {
		const source = setUp()
		expect(source.can('update-libraries', libraries(mine))).toBe(false)
		expect(source.can('delete-libraries', libraries(mine))).toBe(false)
		expect(source.can('update-libraries', libraries(board))).toBe(true)
		expect(source.can('delete-libraries', libraries(board))).toBe(true)
		await expect(source.renameLibrary(mine, 'Everything')).rejects.toThrow(LibraryPermissionError)
		await expect(source.deleteLibrary(mine)).rejects.toThrow(LibraryPermissionError)
		expect(names(source.getLibraries())).toContain('My stash')
	})

	it("never renames or deletes the document's own library", async () => {
		const own = LibraryRecordType.createId('own')
		const source = new InMemoryLibrarySource({
			initial: {
				libraries: [LibraryRecordType.create({ id: own, name: 'This file' })],
				items: [],
				contents: {},
			},
			shownInDocument: [{ libraryId: own, placement: 'document' }],
		})
		expect(source.can('update-libraries', libraries(own))).toBe(false)
		expect(source.can('delete-libraries', libraries(own))).toBe(false)
		expect(source.can('create-library-items', newItemsIn(own))).toBe(true)
		await expect(source.renameLibrary(own, 'That file')).rejects.toThrow(LibraryPermissionError)
		await expect(source.deleteLibrary(own)).rejects.toThrow(LibraryPermissionError)
		expect(names(source.getLibraries())).toEqual(['This file'])
	})

	it('lists a library removed and added again last, not where it was moved to', async () => {
		const source = setUp()
		await source.addLibraryToDocument!(pack)
		await source.addLibraryToDocument!(kit)
		await source.moveLibraryInDocument!(board, 'up')
		expect(names(source.getLibraries())).toEqual(['My stash', 'Prefabs', 'Board', 'Kit'])
		await source.removeLibraryFromDocument!(pack)
		await source.addLibraryToDocument!(pack)
		expect(names(source.getLibraries())).toEqual(['My stash', 'Board', 'Kit', 'Prefabs'])
	})

	it('asks can before adding or removing', async () => {
		const source = setUp((permission) => permission !== 'update-document-libraries')
		expect(source.can('update-document-libraries', libraries(pack))).toBe(false)
		await expect(source.addLibraryToDocument!(pack)).rejects.toThrow(LibraryPermissionError)
		expect(source.getLibraryPlacement!(pack)).toBeUndefined()

		let locked = false
		const pinned = setUp((permission) => !locked || permission !== 'update-document-libraries')
		await pinned.addLibraryToDocument!(pack)
		expect(pinned.getLibraryPlacement!(pack)).toBe('added')
		locked = true
		expect(pinned.can('update-document-libraries', libraries(pack))).toBe(false)
		await expect(pinned.removeLibraryFromDocument!(pack)).rejects.toThrow(LibraryPermissionError)
		await expect(pinned.moveLibraryInDocument!(pack, 'down')).rejects.toThrow(
			LibraryPermissionError
		)
		expect(pinned.getLibraryPlacement!(pack)).toBe('added')
	})

	it('adds new libraries to the document, and forgets deleted ones', async () => {
		const source = setUp()
		const created = await source.createLibrary('New')
		expect(source.getLibraryPlacement!(created.id)).toBe('added')
		expect(names(source.getLibraries())).toContain('New')
		await source.deleteLibrary(created.id)
		expect(source.getLibraryPlacement!(created.id)).toBeUndefined()
		expect(names(source.getAvailableLibraries!())).not.toContain('New')
	})

	it('updates reactive readers when a library is added', async () => {
		const source = setUp()
		const seen: string[][] = []
		const stop = react('shown', () => seen.push(names(source.getLibraries())))
		await source.addLibraryToDocument!(kit)
		stop()
		expect(seen).toEqual([
			['My stash', 'Board'],
			['My stash', 'Kit', 'Board'],
		])
	})

	it('rejects a shown library missing from the starting data', () => {
		expect(
			() =>
				new InMemoryLibrarySource({
					shownInDocument: [{ libraryId: missingLibrary, placement: 'added' }],
				})
		).toThrow(`Shown library ${missingLibrary} is missing`)
	})

	it('has none of the document members without shownInDocument', () => {
		const source = new InMemoryLibrarySource()
		expect(source.getAvailableLibraries).toBeUndefined()
		expect(source.getLibraryPlacement).toBeUndefined()
		expect(source.addLibraryToDocument).toBeUndefined()
		expect(source.removeLibraryFromDocument).toBeUndefined()
		expect(source.moveLibraryInDocument).toBeUndefined()
		expect(source.canMoveLibraryInDocument).toBeUndefined()
		expect(source.can('update-document-libraries', libraries(pack))).toBe(false)
	})
})
