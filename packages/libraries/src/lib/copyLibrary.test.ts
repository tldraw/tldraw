import { atom } from '@tldraw/state'
import {
	LibraryRecordType,
	createShapeId,
	createTLSchema,
	type TLLibraryId,
} from '@tldraw/tlschema'
import type { IndexKey } from '@tldraw/utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyItem, copyLibrary } from './copyLibrary'
import { InMemoryLibrarySource } from './InMemoryLibrarySource'
import { LibraryNotFoundError, type LibrarySource } from './LibrarySource'
import {
	LibraryItemContentTooNewError,
	LibraryItemRecordType,
	type TLLibraryItem,
	type TLLibraryItemContent,
} from './schema'
import { whenItemsStored } from './whenItemsStored'

// An add, once its items are stored as well as listed.
async function added<T extends TLLibraryItem | TLLibraryItem[]>(adding: Promise<T>) {
	const result = await adding
	await whenItemsStored((Array.isArray(result) ? result : [result]).map((item) => item.id))
	return result
}

const shapeId = createShapeId('box')
const owners = [
	{ id: 'home', name: 'Personal' },
	{ id: 'acme', name: 'Acme workspace' },
]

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

// The source as one written without addItems would be.
const withoutAddItems = (source: LibrarySource): LibrarySource =>
	new Proxy(source, {
		get: (target, key) => {
			if (key === 'addItems') return undefined
			const value = Reflect.get(target, key)
			return typeof value === 'function' ? value.bind(target) : value
		},
	})

function stubFetch(ok: (url: string) => boolean) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) =>
			ok(url)
				? new Response(new Blob(['png'], { type: 'image/png' }))
				: new Response(null, { status: 404 })
		)
	)
}

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('copyLibrary', () => {
	it('copies a library and its items to another owner, leaving the original', async () => {
		stubFetch(() => true)
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		const named = await added(
			source.addItem(original.id, {
				name: 'Card',
				content: content(),
				thumbnail: new Blob(['png']),
			})
		)
		await added(source.addItem(original.id, { content: content() }))

		const copy = await copyLibrary(source, original.id, 'acme')

		expect(copy).toMatchObject({ name: 'Wireframes', ownerId: 'acme' })
		expect(copy.id).not.toBe(original.id)
		const items = source.getItems(copy.id)
		expect(items).toHaveLength(2)
		const card = items.find((i) => i.name === 'Card')!
		const unnamed = items.find((i) => i.name === undefined)!
		expect(card.id).not.toBe(named.id)
		expect(card.thumbnail).toMatch(/^blob:/)
		expect(unnamed.thumbnail).toBeUndefined()
		expect(await source.getItemContent(card.id)).toEqual(content())
		expect(source.getLibraries().find((c) => c.id === original.id)?.ownerId).toBe('home')
		expect(source.getItems(original.id)).toHaveLength(2)
	})

	it('names the copy with getName, its items keeping their names', async () => {
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		await added(source.addItem(original.id, { name: 'Card', content: content() }))
		const copy = await copyLibrary(source, original.id, 'acme', {
			getName: (name) => `${name} (Copy)`,
		})
		expect(copy.name).toBe('Wireframes (Copy)')
		expect(source.getItems(copy.id).map((item) => item.name)).toEqual(['Card'])
	})

	it("passes the options to a source's own copyLibrary", async () => {
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		const own = vi.fn(async () => original)
		const getName = (name: string) => `${name} (Copy)`
		await copyLibrary(Object.assign(source, { copyLibrary: own }), original.id, 'acme', { getName })
		expect(own).toHaveBeenCalledWith(original.id, 'acme', { getName })
	})

	it("keeps each item's meta on its copy", async () => {
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		await added(source.addItem(original.id, { content: content(), meta: { category: 'Cards' } }))
		const copy = await copyLibrary(source, original.id, 'acme')
		expect(source.getItems(copy.id).map((item) => item.meta)).toEqual([{ category: 'Cards' }])
	})

	it('loads the items a few at a time, then adds the copies together in their order', async () => {
		stubFetch(() => true)
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
		for (const name of names) await added(source.addItem(original.id, { name, content: content() }))
		const load = source.getItemContent.bind(source)
		let loading = 0
		let mostAtOnce = 0
		vi.spyOn(source, 'getItemContent').mockImplementation(async (itemId) => {
			mostAtOnce = Math.max(mostAtOnce, ++loading)
			await new Promise((resolve) => setTimeout(resolve, 5))
			loading--
			return load(itemId)
		})
		const addItems = vi.spyOn(source, 'addItems')
		const addItem = vi.spyOn(source, 'addItem')

		const copy = await copyLibrary(source, original.id, 'acme')

		expect(mostAtOnce).toBeGreaterThan(1)
		expect(mostAtOnce).toBeLessThan(names.length)
		expect(addItems).toHaveBeenCalledTimes(1)
		expect(addItem).not.toHaveBeenCalled()
		const listed = (id: TLLibraryId) => source.getItems(id).map((i) => i.name)
		const byCreation = [...source.getItems(copy.id)]
			.sort((a, b) => a.createdAt! - b.createdAt!)
			.map((i) => i.name)
		expect(byCreation).toEqual(listed(original.id))
		expect(listed(copy.id)).toHaveLength(names.length)
	})

	it('adds the copies one at a time, in order, to a source without addItems', async () => {
		const memory = new InMemoryLibrarySource({ owners })
		const original = await memory.createLibrary('Wireframes')
		for (const name of ['A', 'B', 'C'])
			await added(memory.addItem(original.id, { name, content: content() }))
		const addItem = vi.spyOn(memory, 'addItem')

		const copy = await copyLibrary(withoutAddItems(memory), original.id, 'acme')

		expect(addItem).toHaveBeenCalledTimes(3)
		const byCreation = [...memory.getItems(copy.id)]
			.sort((a, b) => a.createdAt! - b.createdAt!)
			.map((i) => i.name)
		expect(byCreation).toEqual(memory.getItems(original.id).map((i) => i.name))
	})

	it('copies a read-only library', async () => {
		const pack = LibraryRecordType.create({ name: 'Prefabs', ownerId: 'home' })
		const item = LibraryItemRecordType.create({
			libraryId: pack.id,
			index: 'a1' as IndexKey,
			name: 'Card',
		})
		const source = new InMemoryLibrarySource({
			owners,
			can: (_, libraryId) => libraryId !== pack.id,
			initial: { libraries: [pack], items: [item], contents: { [item.id]: content() } },
		})
		const copy = await copyLibrary(source, pack.id, 'acme')
		expect(source.can('addItem', copy.id)).toBe(true)
		expect(source.getItems(copy.id).map((i) => i.name)).toEqual(['Card'])
	})

	it('leaves out a thumbnail that cannot be fetched', async () => {
		stubFetch(() => false)
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		await added(
			source.addItem(original.id, {
				content: content(),
				thumbnail: { light: new Blob(['l']), dark: new Blob(['d']) },
			})
		)
		const copy = await copyLibrary(source, original.id, 'acme')
		expect(source.getItems(copy.id)[0].thumbnail).toBeUndefined()
	})

	it('names the copy with getName, its items keeping their names', async () => {
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		await source.addItem(original.id, { name: 'Card', content: content() })
		const copy = await copyLibrary(source, original.id, 'acme', {
			getName: (name) => `${name} (Copy)`,
		})
		expect(copy.name).toBe('Wireframes (Copy)')
		expect(source.getItems(copy.id).map((item) => item.name)).toEqual(['Card'])
	})

	it("passes the options to a source's own copyLibrary", async () => {
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		const own = vi.fn(async () => original)
		const getName = (name: string) => `${name} (Copy)`
		await copyLibrary(Object.assign(source, { copyLibrary: own }), original.id, 'acme', { getName })
		expect(own).toHaveBeenCalledWith(original.id, 'acme', { getName })
	})

	it('deletes the partial copy when an item cannot be copied', async () => {
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		await added(source.addItem(original.id, { content: content() }))
		vi.spyOn(source, 'getItemContent').mockRejectedValue(new Error('offline'))
		await expect(copyLibrary(source, original.id, 'acme')).rejects.toThrow('offline')
		expect(source.getLibraries().map((c) => c.id)).toEqual([original.id])
	})

	it('deletes the partial copy when an item was made with a newer version of tldraw', async () => {
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		await source.addItem(original.id, { content: content() })
		vi.spyOn(source, 'getItemContent').mockRejectedValue(
			new LibraryItemContentTooNewError({ message: 'newer shapes' })
		)
		await expect(copyLibrary(source, original.id, 'acme')).rejects.toThrow(
			LibraryItemContentTooNewError
		)
		expect(source.getLibraries().map((c) => c.id)).toEqual([original.id])
	})

	it('refuses a missing library or owner', async () => {
		const source = new InMemoryLibrarySource({ owners })
		const original = await source.createLibrary('Wireframes')
		await expect(copyLibrary(source, LibraryRecordType.createId('nope'), 'acme')).rejects.toThrow(
			LibraryNotFoundError
		)
		await expect(copyLibrary(source, original.id, 'nobody')).rejects.toThrow(LibraryNotFoundError)
		expect(source.getLibraries()).toHaveLength(1)
	})
	it('copies a library that is available to add to the document, leaving it available', async () => {
		const source = new InMemoryLibrarySource({ shownInDocument: [] })
		const original = await source.createLibrary('Wireframes')
		await added(source.addItem(original.id, { name: 'Card', content: content() }))
		await source.removeLibraryFromDocument!(original.id)
		expect(source.getLibraries()).toEqual([])

		const copy = await copyLibrary(source, original.id, undefined)

		expect(source.getLibraries()).toEqual([copy])
		expect(source.getItems(copy.id).map((item) => item.name)).toEqual(['Card'])
		expect(source.getAvailableLibraries!()).toEqual([original])
	})

	it('asks a source that lists items once they are fetched for them, and waits', async () => {
		const inner = new InMemoryLibrarySource()
		const original = await inner.createLibrary('Wireframes')
		const inside = await inner.createLibrary('Cards', { parentId: original.id })
		await added(inner.addItem(original.id, { name: 'Page', content: content() }))
		await added(inner.addItem(inside.id, { name: 'Card', content: content() }))
		// Lists a library's items only once they were asked for and have arrived.
		const fetched = atom<TLLibraryId[]>('fetched', [])
		const asked: TLLibraryId[] = []
		const isOriginal = (id: TLLibraryId) => id === original.id || id === inside.id
		const lazy: LibrarySource = new Proxy(inner, {
			get: (target, key) => {
				if (key === 'loadItems') return (id: TLLibraryId) => void asked.push(id)
				if (key === 'isLoadingItems') {
					return (id: TLLibraryId) => isOriginal(id) && !fetched.get().includes(id)
				}
				if (key === 'getItems') {
					return (id: TLLibraryId) =>
						isOriginal(id) && !fetched.get().includes(id) ? [] : target.getItems(id)
				}
				const value = Reflect.get(target, key)
				return typeof value === 'function' ? value.bind(target) : value
			},
		})

		const copying = copyLibrary(lazy, original.id, undefined)
		await new Promise((resolve) => setTimeout(resolve, 5))
		expect(asked).toEqual([original.id, inside.id])
		expect(inner.getLibraries()).toHaveLength(2)
		fetched.set([original.id])
		fetched.set([original.id, inside.id])

		const copy = await copying
		expect(inner.getItems(copy.id).map((item) => item.name)).toEqual(['Page'])
		const insideCopy = inner.getLibraries().find((library) => library.parentId === copy.id)!
		expect(inner.getItems(insideCopy.id).map((item) => item.name)).toEqual(['Card'])
	})
})

describe('copyItem', () => {
	it("names the copy with getName, and leaves an unnamed item's copy unnamed", async () => {
		const source = new InMemoryLibrarySource({ owners })
		const from = await source.createLibrary('Wireframes')
		const to = await source.createLibrary('Sketches')
		const card = await added(source.addItem(from.id, { name: 'Card', content: content() }))
		const unnamed = await added(source.addItem(from.id, { content: content() }))
		const getName = (name: string) => `${name} (Copy)`

		const { copied: cardCopy } = await copyItem(source, card, source, to.id, { getName })
		const { copied: unnamedCopy } = await copyItem(source, unnamed, source, to.id, { getName })

		expect(cardCopy.name).toBe('Card (Copy)')
		expect(unnamedCopy.name).toBeUndefined()
		expect(source.getItems(from.id).map((item) => item.name)).toEqual(['Card', undefined])
	})

	it('keeps the name without getName, as a move between sources does', async () => {
		const source = new InMemoryLibrarySource({ owners })
		const from = await source.createLibrary('Wireframes')
		const to = await source.createLibrary('Sketches')
		const card = await added(source.addItem(from.id, { name: 'Card', content: content() }))
		const { copied } = await copyItem(source, card, source, to.id)
		expect(copied.name).toBe('Card')
	})
})
