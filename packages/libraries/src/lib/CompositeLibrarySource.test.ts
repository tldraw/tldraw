import { react } from '@tldraw/state'
import {
	LibraryRecordType,
	createShapeId,
	createTLSchema,
	type TLLibraryId,
	type TLLibraryItemId,
} from '@tldraw/tlschema'
import { getIndexBelow, type IndexKey } from '@tldraw/utils'
import { describe, expect, it, vi } from 'vitest'
import { CompositeLibrarySource } from './CompositeLibrarySource'
import { copyLibrary } from './copyLibrary'
import { InMemoryLibrarySource } from './InMemoryLibrarySource'
import {
	LibraryNotFoundError,
	LibraryPermissionError,
	type LibrarySource,
	type TLLibraryThumbnailContext,
	type TLNewLibraryItem,
} from './LibrarySource'
import { LibraryItemRecordType, type TLLibraryItem, type TLLibraryItemContent } from './schema'
import { trackItemsStoring, whenItemsStored } from './whenItemsStored'

// An add, once its items are stored as well as listed.
async function added<T extends TLLibraryItem | TLLibraryItem[]>(adding: Promise<T>) {
	const result = await adding
	await whenItemsStored((Array.isArray(result) ? result : [result]).map((item) => item.id))
	return result
}

function content(name: string): TLLibraryItemContent {
	const id = createShapeId(name)
	return {
		formatVersion: 1,
		content: {
			shapes: [{ id, type: 'geo', x: 0, y: 0, props: {} }] as any,
			bindings: [],
			rootShapeIds: [id],
			assets: [],
			schema: createTLSchema().serialize(),
		},
	}
}

// The source as one written without addItems would be.
const withoutAddItems = (source: LibrarySource): LibrarySource =>
	new Proxy(source, {
		get: (target, key) => {
			if (key === 'addItems') return undefined
			const value = Reflect.get(target, key)
			return typeof value === 'function' ? value.bind(target) : value
		},
	})

const tldraw = { id: 'tldraw', name: 'tldraw' }
const personal = { id: 'home', name: 'Personal' }
const acme = { id: 'acme', name: 'Acme workspace' }

const wireframing = LibraryRecordType.createId('wireframing')

// Sources answer for a library by its id, so the rest of the record doesn't matter here.
const libraries = (...ids: TLLibraryId[]) => ({
	libraries: ids.map((id) => LibraryRecordType.create({ id, name: 'Library' })),
})
const forOwner = (ownerId: string) => ({ libraries: [{ ownerId }] })

// A read-only part, as a host's shared kits might be.
const shared = () => {
	const button = LibraryItemRecordType.create({
		libraryId: wireframing,
		index: 'a1' as IndexKey,
		name: 'Button',
	})
	const card = LibraryItemRecordType.create({
		libraryId: wireframing,
		index: 'a2' as IndexKey,
		name: 'Card',
	})
	return new InMemoryLibrarySource({
		can: () => false,
		initial: {
			libraries: [LibraryRecordType.create({ id: wireframing, name: 'Wireframing' })],
			items: [button, card],
			contents: { [button.id]: content('button'), [card.id]: content('card') },
		},
	})
}

function setUp() {
	const mine = new InMemoryLibrarySource({ id: 'mine' })
	const team = new InMemoryLibrarySource({ id: 'team' })
	const kits = shared()
	const source = new CompositeLibrarySource({
		parts: [
			{ owner: personal, source: mine },
			{ owner: acme, source: team },
			{ owner: tldraw, source: kits },
		],
	})
	return { source, mine, team, kits }
}

describe('CompositeLibrarySource', () => {
	it('lists one owner per part', () => {
		const { source } = setUp()
		expect(source.getLibraryOwners()).toEqual([personal, acme, tldraw])
	})

	it("lists every part's libraries, each owned by its part, without changing the parts'", async () => {
		const { source, mine } = setUp()
		const kit = await mine.createLibrary('Kit')
		expect(source.getLibraries().map((c) => [c.name, c.ownerId])).toEqual([
			['Kit', 'home'],
			['Wireframing', 'tldraw'],
		])
		expect(mine.getLibraries()).toEqual([kit])
		expect(kit).not.toHaveProperty('ownerId')
	})

	it("answers an item's details from its part, and none from a part without them", async () => {
		const mine = Object.assign(new InMemoryLibrarySource({ id: 'mine' }), {
			getItemDetails: () => ({ creatorName: 'Ada' }),
		})
		const kits = shared()
		const source = new CompositeLibrarySource({
			parts: [
				{ owner: personal, source: mine },
				{ owner: tldraw, source: kits },
			],
		})
		const kit = await mine.createLibrary('Kit')
		const star = await added(mine.addItem(kit.id, { name: 'Star', content: content('star') }))
		expect(source.getItemDetails!(star)).toEqual({ creatorName: 'Ada' })
		expect(source.getItemDetails!(kits.getItems(wireframing)[0])).toEqual({})
	})

	it("counts and previews each library from its part's summary, or else its listed items", async () => {
		const counted = new InMemoryLibrarySource({ id: 'counted' })
		const listed = new InMemoryLibrarySource({ id: 'listed' })
		const big = await counted.createLibrary('Big')
		const small = await listed.createLibrary('Small')
		await added(listed.addItem(small.id, { name: 'One', content: content('one') }))
		const preview = LibraryItemRecordType.create({
			libraryId: big.id,
			index: 'a1' as IndexKey,
			name: 'First',
		})
		Object.assign(counted, {
			getItemCount: () => 40,
			getPreviewItems: () => [preview],
		})
		const composite = new CompositeLibrarySource({
			parts: [
				{ owner: { id: 'a', name: 'A' }, source: counted },
				{ owner: { id: 'b', name: 'B' }, source: listed },
			],
		})
		expect(composite.getItemCount!(big.id)).toBe(40)
		expect(composite.getPreviewItems!(big.id, 4)).toEqual([preview])
		expect(composite.getItemCount!(small.id)).toBe(1)
		expect(composite.getPreviewItems!(small.id, 4).map((i) => i.name)).toEqual(['One'])
	})

	it('updates its listing when a part changes', async () => {
		const { source, team } = setUp()
		const seen: string[][] = []
		const stop = react('names', () => {
			seen.push(source.getLibraries().map((c) => c.name))
		})
		await team.createLibrary('Team kit')
		stop()
		expect(seen.at(-1)).toEqual(['Team kit', 'Wireframing'])
	})

	it('routes reads and writes to the part holding the library or item', async () => {
		const { source, team } = setUp()
		const kit = await source.createLibrary('Kit', { ownerId: 'acme' })
		expect(team.getLibraries().map((c) => c.id)).toEqual([kit.id])
		const item = await added(source.addItem(kit.id, { name: 'Star', content: content('star') }))
		expect(source.getItems(kit.id)).toEqual(team.getItems(kit.id))
		expect(await source.getItemContent(item.id)).toEqual(content('star'))
		await source.updateItem(item.id, { name: 'Heart', meta: { starred: true } })
		expect(team.getItems(kit.id)[0]).toMatchObject({ name: 'Heart', meta: { starred: true } })
		await source.renameLibrary(kit.id, 'Icons')
		expect(team.getLibraries()[0].name).toBe('Icons')
		await source.deleteItem(item.id)
		await source.deleteLibrary(kit.id)
		expect(team.getLibraries()).toEqual([])

		const [button] = source.getItems(wireframing)
		expect(await source.getItemContent(button.id)).toEqual(content('button'))
	})

	it('adds several items through the part holding the library, together where it can', async () => {
		const { source, team } = setUp()
		const kit = await source.createLibrary('Kit', { ownerId: 'acme' })
		const addItems = vi.spyOn(team, 'addItems')
		const items = await added(
			source.addItems(kit.id, [
				{ name: 'Star', content: content('star') },
				{ name: 'Heart', content: content('heart') },
			])
		)
		expect(addItems).toHaveBeenCalledTimes(1)
		expect(items.map((item) => item.name)).toEqual(['Star', 'Heart'])
		expect(team.getItems(kit.id)).toEqual(expect.arrayContaining(items))
	})

	it('adds several items one at a time to a part without addItems', async () => {
		const mine = new InMemoryLibrarySource({ id: 'mine' })
		const addItem = vi.spyOn(mine, 'addItem')
		const source = new CompositeLibrarySource({
			parts: [{ owner: personal, source: withoutAddItems(mine) }],
		})
		const kit = await source.createLibrary('Kit')
		const items = await added(
			source.addItems(kit.id, [
				{ name: 'Star', content: content('star') },
				{ name: 'Heart', content: content('heart') },
			])
		)
		expect(addItem).toHaveBeenCalledTimes(2)
		expect(items.map((item) => item.name)).toEqual(['Star', 'Heart'])
	})

	it('delegates permissions to the part', () => {
		const { source } = setUp()
		expect(source.can('create-libraries')).toBe(true)
		expect(source.can('update-libraries', libraries(wireframing))).toBe(false)
		expect(source.can('create-library-items', { items: [{ libraryId: wireframing }] })).toBe(false)
	})

	it('answers for an owner from its part', () => {
		const { source } = setUp()
		expect(source.can('create-libraries', forOwner('acme'))).toBe(true)
		expect(source.can('create-libraries', forOwner('tldraw'))).toBe(false)
		expect(source.can('create-libraries', forOwner('nobody'))).toBe(false)
	})

	it('asks each part about the records it holds, refusing if any part refuses', async () => {
		const { source, mine, team } = setUp()
		const ask = vi.spyOn(team, 'can')
		const kit = await source.createLibrary('Kit')
		const icons = await source.createLibrary('Icons', { ownerId: 'acme' })
		const items = await added(
			source.addItems(icons.id, [
				{ name: 'Star', content: content('star') },
				{ name: 'Moon', content: content('moon') },
			])
		)
		expect(mine.getLibraries().map((c) => c.id)).toEqual([kit.id])
		ask.mockClear()
		expect(source.can('update-libraries', libraries(kit.id, icons.id))).toBe(true)
		expect(ask).toHaveBeenCalledTimes(1)
		expect(source.can('delete-library-items', { items })).toBe(true)
		expect(ask).toHaveBeenLastCalledWith('delete-library-items', { items })
		expect(source.can('update-libraries', libraries(kit.id, wireframing))).toBe(false)
		expect(
			source.can('create-library-items', {
				items: [{ libraryId: kit.id }, { libraryId: wireframing }],
			})
		).toBe(false)
		expect(
			source.can('delete-libraries', libraries(kit.id, LibraryRecordType.createId('nope')))
		).toBe(false)
	})

	it('routes new libraries by parent, by owner, or to the default part', async () => {
		const { source } = setUp()
		const kit = await source.createLibrary('Kit', { ownerId: 'acme' })
		expect(source.can('create-libraries', { libraries: [{ parentId: kit.id }, {}] })).toBe(true)
		expect(
			source.can('create-libraries', { libraries: [{ parentId: kit.id }, { ownerId: 'tldraw' }] })
		).toBe(false)
		expect(source.can('create-libraries', { libraries: [{ parentId: wireframing }] })).toBe(false)
	})

	it('passes the owner to a part that lists its own owners', () => {
		const can = vi.fn(() => true)
		const workspaces = new InMemoryLibrarySource({ owners: [personal, acme], can })
		const source = new CompositeLibrarySource({
			parts: [{ source: workspaces }, { owner: tldraw, source: shared() }],
		})
		expect(source.can('create-libraries', forOwner('acme'))).toBe(true)
		expect(can).toHaveBeenCalledWith('create-libraries', { ownerId: 'acme' })
	})

	it('creates libraries in the default part, or the part of the owner they name', async () => {
		const { source, mine, team } = setUp()
		expect(source.getDefaultOwnerId()).toBe('home')
		const kit = await source.createLibrary('Kit')
		expect(kit.ownerId).toBe('home')
		expect(mine.getLibraries()).toHaveLength(1)
		await source.createLibrary('Team kit', { ownerId: 'acme' })
		expect(team.getLibraries()).toHaveLength(1)
		await expect(source.createLibrary('Nope', { ownerId: 'nobody' })).rejects.toThrow(
			LibraryNotFoundError
		)
		await expect(source.createLibrary('Nope', { ownerId: 'tldraw' })).rejects.toThrow(
			LibraryPermissionError
		)
	})

	it('keeps the meta it is given, in parts with or without their own owners', async () => {
		const { source } = setUp()
		const kit = await source.createLibrary('Kit', { meta: { packId: 'p' } })
		expect(source.getLibraries().find((c) => c.id === kit.id)?.meta).toEqual({ packId: 'p' })
		const teamKit = await source.createLibrary('Team kit', {
			ownerId: 'acme',
			meta: { packId: 'q' },
		})
		expect(source.getLibraries().find((c) => c.id === teamKit.id)?.meta).toEqual({ packId: 'q' })
	})

	it('takes a default owner from the options', async () => {
		const mine = new InMemoryLibrarySource()
		const team = new InMemoryLibrarySource()
		const source = new CompositeLibrarySource({
			parts: [
				{ owner: personal, source: mine },
				{ owner: acme, source: team },
			],
			defaultOwnerId: 'acme',
		})
		expect((await source.createLibrary('Kit')).ownerId).toBe('acme')
		expect(team.getLibraries()).toHaveLength(1)
	})

	it("copies a read-only part's library into a writable part, leaving the original", async () => {
		const { source, mine, kits } = setUp()
		await copyLibrary(source, wireframing, 'home')
		const [copy] = mine.getLibraries()
		expect(copy.name).toBe('Wireframing')
		expect(mine.getItems(copy.id).map((item) => item.name)).toEqual(['Button', 'Card'])
		const [button] = mine.getItems(copy.id)
		expect(await mine.getItemContent(button.id)).toEqual(content('button'))
		expect(kits.getLibraries()).toHaveLength(1)
		expect(kits.getItems(wireframing)).toHaveLength(2)
		expect(source.getLibraries().map((c) => [c.name, c.ownerId])).toEqual([
			['Wireframing', 'home'],
			['Wireframing', 'tldraw'],
		])
	})

	it('moves an item between parts by copying it and deleting the original', async () => {
		const { source, mine, team } = setUp()
		const from = await source.createLibrary('Kit', { ownerId: 'home' })
		const to = await source.createLibrary('Team kit', { ownerId: 'acme' })
		const item = await added(source.addItem(from.id, { name: 'Star', content: content('star') }))
		await source.moveItem!(item.id, to.id)
		expect(team.getItems(to.id).map((i) => i.name)).toEqual(['Star'])
		const [moved] = team.getItems(to.id)
		expect(moved.id).not.toBe(item.id)
		expect(await team.getItemContent(moved.id)).toEqual(content('star'))
		await vi.waitFor(() => expect(mine.getItems(from.id)).toEqual([]))
	})

	it('puts an item moved between parts after the items of the library it joins', async () => {
		const { source, mine, team } = setUp()
		const from = await source.createLibrary('Kit', { ownerId: 'home' })
		const to = await source.createLibrary('Team kit', { ownerId: 'acme' })
		const item = await added(source.addItem(from.id, { name: 'Star', content: content('star') }))
		await added(
			source.addItems!(to.id, [
				{ name: 'Moon', content: content('moon') },
				{ name: 'Sun', content: content('sun') },
			])
		)
		await source.moveItem!(item.id, to.id)
		const listed = team.getItems(to.id)
		expect(listed.map((i) => i.name)).toEqual(['Moon', 'Sun', 'Star'])
		const indices = listed.map((i) => i.index)
		expect(new Set(indices).size).toBe(3)
		await vi.waitFor(() => expect(mine.getItems(from.id)).toEqual([]))
	})

	it("reorders an item in its own part's library", async () => {
		const { source, team } = setUp()
		const kit = await source.createLibrary('Team kit', { ownerId: 'acme' })
		const [star, moon] = await added(
			source.addItems!(kit.id, [
				{ name: 'Star', content: content('star') },
				{ name: 'Moon', content: content('moon') },
			])
		)
		await source.reorderItem!(moon.id, getIndexBelow(star.index))
		expect(team.getItems(kit.id).map((i) => i.name)).toEqual(['Moon', 'Star'])
	})

	it("refuses to reorder an item of a part that can't, leaving it where it is", async () => {
		const fixed = new InMemoryLibrarySource({ id: 'fixed' })
		const withoutReorderItem: LibrarySource = new Proxy(fixed, {
			get: (target, key) => {
				if (key === 'reorderItem') return undefined
				const value = Reflect.get(target, key)
				return typeof value === 'function' ? value.bind(target) : value
			},
		})
		const source = new CompositeLibrarySource({
			parts: [
				{ owner: personal, source: new InMemoryLibrarySource({ id: 'mine' }) },
				{ owner: acme, source: withoutReorderItem },
			],
		})
		const kit = await source.createLibrary('Team kit', { ownerId: 'acme' })
		const [star, moon] = await added(
			source.addItems(kit.id, [
				{ name: 'Star', content: content('star') },
				{ name: 'Moon', content: content('moon') },
			])
		)
		await expect(source.reorderItem!(moon.id, getIndexBelow(star.index))).rejects.toThrow(
			LibraryPermissionError
		)
		expect(source.getItems(kit.id).map((i) => i.name)).toEqual(['Star', 'Moon'])
	})

	it("keeps an item's meta when moving it between parts", async () => {
		const { source, team } = setUp()
		const from = await source.createLibrary('Kit', { ownerId: 'home' })
		const to = await source.createLibrary('Team kit', { ownerId: 'acme' })
		const item = await added(
			source.addItem(from.id, { content: content('star'), meta: { category: 'Shapes' } })
		)
		await source.moveItem!(item.id, to.id)
		expect(team.getItems(to.id).map((i) => i.meta)).toEqual([{ category: 'Shapes' }])
	})

	describe('a part that stores added items after listing them', () => {
		// Lists added items at once, then fails to store them and removes them again.
		function failingToStore(source: InMemoryLibrarySource): LibrarySource {
			const failToStore = (itemIds: TLLibraryItemId[]) => {
				const stored = (async () => {
					await new Promise((resolve) => setTimeout(resolve, 1))
					for (const itemId of itemIds) await source.deleteItem(itemId)
					throw new Error('storing failed')
				})()
				trackItemsStoring(itemIds, stored)
			}
			return new Proxy(source, {
				get: (target, key) => {
					if (key === 'addItem') {
						return async (libraryId: TLLibraryId, newItem: TLNewLibraryItem) => {
							const item = await target.addItem(libraryId, newItem)
							failToStore([item.id])
							return item
						}
					}
					if (key === 'addItems') {
						return async (libraryId: TLLibraryId, newItems: TLNewLibraryItem[]) => {
							const items = await target.addItems(libraryId, newItems)
							failToStore(items.map((item) => item.id))
							return items
						}
					}
					const value = Reflect.get(target, key)
					return typeof value === 'function' ? value.bind(target) : value
				},
			})
		}

		function setUpFailing() {
			const mine = new InMemoryLibrarySource({ id: 'mine' })
			const team = new InMemoryLibrarySource({ id: 'team' })
			const source = new CompositeLibrarySource({
				parts: [
					{ owner: personal, source: mine },
					{ owner: acme, source: failingToStore(team) },
				],
			})
			return { source, mine, team }
		}

		it('resolves an add to the part once listed, while the part goes on storing it', async () => {
			const { source, team } = setUpFailing()
			const kit = await source.createLibrary('Team kit', { ownerId: 'acme' })
			const item = await source.addItem(kit.id, { content: content('star') })
			expect(team.getItems(kit.id)).toEqual([item])
			await expect(whenItemsStored([item.id])).rejects.toThrow('storing failed')
			expect(team.getItems(kit.id)).toEqual([])
		})

		it('resolves a move once the copy is listed, and keeps the original if saving fails', async () => {
			const { source, mine, team } = setUpFailing()
			const from = await source.createLibrary('Kit', { ownerId: 'home' })
			const to = await source.createLibrary('Team kit', { ownerId: 'acme' })
			const item = await added(source.addItem(from.id, { name: 'Star', content: content('star') }))
			await source.moveItem!(item.id, to.id)
			expect(team.getItems(to.id).map((i) => i.name)).toEqual(['Star'])

			await vi.waitFor(() => expect(team.getItems(to.id)).toEqual([]))
			await new Promise((resolve) => setTimeout(resolve, 5))
			expect(mine.getItems(from.id).map((i) => i.name)).toEqual(['Star'])
		})

		it('resolves a copy once listed, deleting the copy and keeping the original if saving fails', async () => {
			const { source, mine, team } = setUpFailing()
			const kit = await source.createLibrary('Kit', { ownerId: 'home' })
			await added(source.addItem(kit.id, { name: 'Star', content: content('star') }))
			const copy = await copyLibrary(source, kit.id, 'acme')
			expect(team.getItems(copy.id).map((i) => i.name)).toEqual(['Star'])
			await vi.waitFor(() => expect(team.getLibraries()).toEqual([]))
			expect(mine.getItems(kit.id).map((i) => i.name)).toEqual(['Star'])
		})
	})

	describe('a part that lists its own owners', () => {
		function setUpOwned() {
			const mine = new InMemoryLibrarySource({
				owners: [personal, acme],
				defaultOwnerId: 'acme',
			})
			const source = new CompositeLibrarySource({
				parts: [{ source: mine }, { owner: tldraw, source: shared() }],
			})
			return { source, mine }
		}

		it("lists the part's owners and keeps its libraries' owners", async () => {
			const { source, mine } = setUpOwned()
			await mine.createLibrary('Kit', { ownerId: 'home' })
			expect(source.getLibraryOwners().map((owner) => owner.id)).toEqual(['home', 'acme', 'tldraw'])
			expect(source.getLibraries().map((c) => c.ownerId)).toEqual(['home', 'tldraw'])
		})

		it("uses the part's default owner and routes its owners to it", async () => {
			const { source, mine } = setUpOwned()
			expect(source.getDefaultOwnerId()).toBe('acme')
			const kit = await source.createLibrary('Kit')
			expect(kit.ownerId).toBe('acme')
			const home = await source.createLibrary('Home kit', { ownerId: 'home' })
			expect(mine.getLibraries()).toMatchObject([
				{ id: kit.id, ownerId: 'acme' },
				{ id: home.id, ownerId: 'home' },
			])
		})

		it("copies a read-only part's library to one of its owners", async () => {
			const { source, mine } = setUpOwned()
			await copyLibrary(source, wireframing, 'home')
			expect(mine.getLibraries()).toMatchObject([{ name: 'Wireframing', ownerId: 'home' }])
		})
	})

	describe('parts naming the same owner', () => {
		// A writable part, then a read-only part listed beside it under the same owner.
		function setUpShared() {
			const team = new InMemoryLibrarySource({ id: 'team' })
			const generated = new InMemoryLibrarySource({
				owners: [personal, { ...acme, name: 'Generated' }],
				can: () => false,
				initial: {
					libraries: [
						LibraryRecordType.create({ id: wireframing, name: 'Wireframing', ownerId: 'acme' }),
					],
					items: [],
					contents: {},
				},
			})
			const source = new CompositeLibrarySource({
				parts: [{ owner: acme, source: team }, { source: generated }],
			})
			return { source, team, generated }
		}

		it('lists the owner once, as the first part gives it, with the libraries of both parts', async () => {
			const { source } = setUpShared()
			const kit = await source.createLibrary('Kit', { ownerId: 'acme' })
			expect(source.getLibraryOwners()).toEqual([acme, personal])
			expect(source.getLibraries().map((c) => [c.id, c.ownerId])).toEqual([
				[kit.id, 'acme'],
				[wireframing, 'acme'],
			])
		})

		it('sends writes for the owner to the first part, and keeps the later part read-only', async () => {
			const { source, team, generated } = setUpShared()
			expect(source.can('create-libraries', forOwner('acme'))).toBe(true)
			expect(source.can('delete-libraries', libraries(wireframing))).toBe(false)
			const kit = await source.createLibrary('Kit', { ownerId: 'acme' })
			expect(team.getLibraries().map((c) => c.id)).toEqual([kit.id])
			const copy = await copyLibrary(source, wireframing, 'acme')
			expect(team.getLibraries().map((c) => c.id)).toEqual([kit.id, copy.id])
			expect(generated.getLibraries()).toHaveLength(1)
		})
	})

	it('offers moving items only when a part can', () => {
		const withMoving = setUp().source
		expect(withMoving.moveItem).toBeDefined()
		const unmovable = Object.assign(shared(), { moveItem: undefined })
		const withoutMoving = new CompositeLibrarySource({
			parts: [{ owner: tldraw, source: unmovable }],
		})
		expect(withoutMoving.moveItem).toBeUndefined()
	})

	it("refuses to move an item within a part that can't move items", async () => {
		const unmovable = Object.assign(new InMemoryLibrarySource({ id: 'unmovable' }), {
			moveItem: undefined,
		})
		const source = new CompositeLibrarySource({
			parts: [
				{ owner: personal, source: unmovable },
				{ owner: acme, source: new InMemoryLibrarySource({ id: 'team' }) },
			],
		})
		const from = await source.createLibrary('Kit', { ownerId: 'home' })
		const to = await source.createLibrary('Other kit', { ownerId: 'home' })
		const item = await added(source.addItem(from.id, { name: 'Star', content: content('star') }))
		await expect(source.moveItem!(item.id, to.id)).rejects.toThrow(LibraryPermissionError)
	})

	describe('resolveThumbnail', () => {
		const icons = LibraryRecordType.createId('icons')
		const star = LibraryItemRecordType.create({
			libraryId: icons,
			index: 'a1' as IndexKey,
			name: 'Star',
			thumbnail: { light: 'https://x/star-light.png', dark: 'https://x/star-dark.png' },
		})
		const context = (colorMode: 'light' | 'dark'): TLLibraryThumbnailContext => ({
			colorMode,
			width: 128,
			dpr: 2,
			networkEffectiveType: '4g',
		})

		function setUpThumbnails() {
			const plain = new InMemoryLibrarySource({
				id: 'plain',
				initial: {
					libraries: [LibraryRecordType.create({ id: icons, name: 'Icons' })],
					items: [star],
					contents: { [star.id]: content('star') },
				},
			})
			const sized = Object.assign(shared(), {
				resolveThumbnail: vi.fn(() => 'https://x/sized.png'),
			})
			const source = new CompositeLibrarySource({
				parts: [
					{ owner: personal, source: plain },
					{ owner: tldraw, source: sized },
				],
			})
			return { source, sized }
		}

		it("asks the item's part when it resolves thumbnails", () => {
			const { source, sized } = setUpThumbnails()
			const button = sized.getItems(wireframing)[0]
			expect(source.resolveThumbnail(button, context('light'))).toBe('https://x/sized.png')
			expect(sized.resolveThumbnail).toHaveBeenCalledWith(button, context('light'))
		})

		it("gives the item's own thumbnail for a part that doesn't, in the colour mode", () => {
			const { source, sized } = setUpThumbnails()
			expect(source.resolveThumbnail(star, context('light'))).toBe('https://x/star-light.png')
			expect(source.resolveThumbnail(star, context('dark'))).toBe('https://x/star-dark.png')
			expect(sized.resolveThumbnail).not.toHaveBeenCalled()
		})

		it('gives null for an item without a thumbnail in a part that does not resolve them', () => {
			const { source } = setUpThumbnails()
			const { thumbnail: _thumbnail, ...bare } = star
			expect(source.resolveThumbnail(bare, context('light'))).toBeNull()
		})
	})
})

describe('CompositeLibrarySource shown in a document', () => {
	const kit = LibraryRecordType.createId('kit')
	const mine = LibraryRecordType.createId('mine')

	function setUp() {
		const workspaces = new InMemoryLibrarySource({
			id: 'workspaces',
			owners: [personal, acme],
			initial: {
				libraries: [
					LibraryRecordType.create({ id: kit, name: 'Kit', ownerId: 'acme' }),
					LibraryRecordType.create({ id: mine, name: 'My stash', ownerId: 'home' }),
				],
				items: [],
				contents: {},
			},
			shownInDocument: [{ libraryId: mine, placement: 'default' }],
		})
		const kits = shared()
		const source = new CompositeLibrarySource({
			parts: [{ source: workspaces }, { owner: tldraw, source: kits }],
		})
		return { source, workspaces, kits }
	}

	it("offers the parts' available libraries, and adds each through its own part", async () => {
		const { source, workspaces } = setUp()
		expect(source.getLibraries().map((c) => c.name)).toEqual(['My stash', 'Wireframing'])
		expect(source.getAvailableLibraries!().map((c) => c.name)).toEqual(['Kit'])
		expect(source.can('update-document-libraries', libraries(kit))).toBe(true)
		expect(source.can('update-document-libraries', libraries(wireframing))).toBe(false)

		await source.addLibraryToDocument!(kit)
		expect(workspaces.getLibraryPlacement!(kit)).toBe('added')
		expect(source.getLibraries().map((c) => c.name)).toEqual(['My stash', 'Kit', 'Wireframing'])
		expect(source.getAvailableLibraries!()).toEqual([])

		await source.removeLibraryFromDocument!(kit)
		expect(source.getAvailableLibraries!().map((c) => c.name)).toEqual(['Kit'])
	})

	it("answers each library's placement from its part, and none from a part without them", () => {
		const { source } = setUp()
		expect(source.getLibraryPlacement!(mine)).toBe('default')
		expect(source.getLibraryPlacement!(wireframing)).toBeUndefined()
	})

	it('lists the items of an available library', async () => {
		const { source, workspaces } = setUp()
		const item = await added(workspaces.addItem(kit, { name: 'Star', content: content('star') }))
		expect(source.getItems(kit)).toEqual([item])
		expect(await source.getItemContent(item.id)).toEqual(content('star'))
	})

	it("refuses to add or remove through a part that doesn't add libraries", async () => {
		const { source } = setUp()
		await expect(source.addLibraryToDocument!(wireframing)).rejects.toThrow(LibraryPermissionError)
		await expect(source.removeLibraryFromDocument!(wireframing)).rejects.toThrow(
			LibraryPermissionError
		)
	})

	it("never offers moving, adding or removing a library through a part that can't", () => {
		const permissive = Object.assign(shared(), { can: () => true })
		const source = new CompositeLibrarySource({ parts: [{ owner: tldraw, source: permissive }] })
		expect(source.can('update-libraries', libraries(wireframing))).toBe(true)
		expect(source.can('update-document-libraries', libraries(wireframing))).toBe(false)
	})

	it("asks the library's part whether it has room to move, and never for a part that can't move", async () => {
		const { source, workspaces } = setUp()
		const other = await workspaces.createLibrary('Other', { ownerId: 'acme' })
		await source.addLibraryToDocument!(kit)
		expect(source.canMoveLibraryInDocument!(kit, 'up')).toBe(false)
		expect(source.canMoveLibraryInDocument!(kit, 'down')).toBe(true)
		expect(source.canMoveLibraryInDocument!(other.id, 'up')).toBe(true)
		expect(source.canMoveLibraryInDocument!(wireframing, 'up')).toBe(false)
	})

	it("lists each part's owners for new libraries, a fixed-owner part as its owner", () => {
		const workspaces = Object.assign(new InMemoryLibrarySource({ owners: [personal, acme] }), {
			getNewLibraryOwnerIds: () => ['acme', 'home'],
		})
		const kits = Object.assign(shared(), { getNewLibraryOwnerIds: () => ['anything'] })
		const source = new CompositeLibrarySource({
			parts: [
				{ source: workspaces },
				{ owner: tldraw, source: kits },
				{ owner: { id: 'board', name: 'Board' }, source: shared() },
			],
		})
		expect(source.getNewLibraryOwnerIds!()).toEqual(['acme', 'home', 'tldraw'])
	})

	it('has none of the document members when no part has them', () => {
		const source = new CompositeLibrarySource({ parts: [{ owner: tldraw, source: shared() }] })
		expect(source.getAvailableLibraries).toBeUndefined()
		expect(source.getLibraryPlacement).toBeUndefined()
		expect(source.addLibraryToDocument).toBeUndefined()
		expect(source.removeLibraryFromDocument).toBeUndefined()
		expect(source.getNewLibraryOwnerIds).toBeUndefined()
		expect(source.getItemDetails).toBeUndefined()
	})
})

describe('copyLibrary', () => {
	// A part listing its own owners, which copies libraries itself, as a server-backed source does.
	function setUpWithCopyingPart() {
		const copies: [string, string][] = []
		class CopyingSource extends InMemoryLibrarySource {
			async copyLibrary(libraryId: TLLibraryId, ownerId: string) {
				copies.push([libraryId, ownerId])
				return this.createLibrary('Server copy', { ownerId })
			}
		}
		const workspaces = new CopyingSource({ id: 'workspaces', owners: [personal, acme] })
		const source = new CompositeLibrarySource({
			parts: [{ source: workspaces }, { owner: tldraw, source: shared() }],
		})
		return { source, workspaces, copies }
	}

	it("lets a part's own copyLibrary copy within that part", async () => {
		const { source, copies } = setUpWithCopyingPart()
		const kit = await source.createLibrary('Kit', { ownerId: 'home' })
		const copy = await copyLibrary(source, kit.id, 'acme')
		expect(copies).toEqual([[kit.id, 'acme']])
		expect(copy.name).toBe('Server copy')
	})

	it('copies the items from another part', async () => {
		const { source, workspaces, copies } = setUpWithCopyingPart()
		const copy = await copyLibrary(source, wireframing, 'home')
		expect(copies).toEqual([])
		expect(workspaces.getItems(copy.id).map((item) => item.name)).toEqual(['Button', 'Card'])
	})
})
