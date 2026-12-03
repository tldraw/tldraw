import {
	compareLibraryItems,
	LibraryItemRecordType,
	LibraryNotFoundError,
	LibraryRecordType,
	type LibrarySource,
	parseLibraryItemContent,
	type TLLibrary,
	type TLLibraryId,
	type TLLibraryItem,
	type TLLibraryItemContent,
	type TLLibraryItemId,
	type TLLibraryItemPartial,
	type TLLibraryThumbnail,
	type TLNewLibraryItem,
	type TLNewLibraryOptions,
} from '@tldraw/libraries'
import { type Atom, atom, FileHelpers, getIndexAbove, getIndicesAbove, type IndexKey } from 'tldraw'

interface Saved {
	libraries: TLLibrary[]
	items: TLLibraryItem[]
	contents: Record<TLLibraryItemId, TLLibraryItemContent>
}

const EMPTY: Saved = { libraries: [], items: [], contents: {} }

const LATENCY_MS = 250

function load(key: string): Saved {
	try {
		const saved = localStorage.getItem(key)
		return saved ? withIndexes(JSON.parse(saved)) : EMPTY
	} catch {
		return EMPTY
	}
}

// Items saved before they had an `index` have none, which `compareLibraryItems` can't order. They
// go after their library's others, in the order they were saved.
function withIndexes(saved: Saved): Saved {
	if (saved.items.every((item) => item.index)) return saved
	const last = new Map<TLLibraryId, IndexKey>()
	for (const { libraryId, index } of saved.items) {
		const highest = last.get(libraryId)
		if (index && (!highest || index > highest)) last.set(libraryId, index)
	}
	const items = saved.items.map((item) => {
		if (item.index) return item
		const index = getIndexAbove(last.get(item.libraryId))
		last.set(item.libraryId, index)
		return { ...item, index }
	})
	return { ...saved, items }
}

/**
 * A source written outside the SDK: libraries saved to localStorage, each write taking a moment
 * as if it went to a server. Reads come from an atom, so the panel updates once a write lands.
 */
export class LocalStorageLibrarySource implements LibrarySource {
	private readonly saved: Atom<Saved>

	constructor(
		readonly id: string,
		private readonly key: string
	) {
		this.saved = atom('saved libraries', load(key))
	}

	getLibraries() {
		return this.saved.get().libraries
	}

	getItems(libraryId: TLLibraryId) {
		return this.saved
			.get()
			.items.filter((item) => item.libraryId === libraryId)
			.sort(compareLibraryItems)
	}

	async getItemContent(itemId: TLLibraryItemId) {
		const content = this.saved.get().contents[itemId]
		if (!content) throw new LibraryNotFoundError(itemId)
		return content
	}

	can() {
		return true
	}

	async createLibrary(name: string, options: TLNewLibraryOptions = {}) {
		const library = LibraryRecordType.create({ name, meta: options.meta ?? {} })
		await this.write((s) => ({ ...s, libraries: [...s.libraries, library] }))
		return library
	}

	async renameLibrary(libraryId: TLLibraryId, name: string) {
		await this.write((s) => ({
			...s,
			libraries: s.libraries.map((c) => (c.id === libraryId ? { ...c, name } : c)),
		}))
	}

	async deleteLibrary(libraryId: TLLibraryId) {
		await this.write((s) => {
			const contents = { ...s.contents }
			for (const item of s.items) {
				if (item.libraryId === libraryId) delete contents[item.id]
			}
			return {
				libraries: s.libraries.filter((c) => c.id !== libraryId),
				items: s.items.filter((item) => item.libraryId !== libraryId),
				contents,
			}
		})
	}

	async addItem(libraryId: TLLibraryId, newItem: TLNewLibraryItem) {
		const [item] = await this.addItems(libraryId, [newItem])
		return item
	}

	async addItems(libraryId: TLLibraryId, newItems: TLNewLibraryItem[]) {
		const now = Date.now()
		const added = await Promise.all(
			newItems.map(async (newItem, index) => {
				const thumbnail = newItem.thumbnail && (await toDataUrls(newItem.thumbnail))
				const item = LibraryItemRecordType.create({
					libraryId,
					// Placeholder: the write below puts the items after the library's others.
					index: 'a1' as IndexKey,
					createdAt: now + index,
					...(newItem.name === undefined ? {} : { name: newItem.name }),
					...(thumbnail ? { thumbnail } : {}),
					...(newItem.meta === undefined ? {} : { meta: newItem.meta }),
				})
				return { item, content: parseLibraryItemContent(newItem.content) }
			})
		)
		let items: TLLibraryItem[] = []
		await this.write((s) => {
			const last = s.items
				.filter((item) => item.libraryId === libraryId)
				.sort(compareLibraryItems)
				.at(-1)
			const indexes = getIndicesAbove(last?.index, added.length)
			items = added.map(({ item }, i) => ({ ...item, index: indexes[i] }))
			return {
				...s,
				items: [...s.items, ...items],
				contents: {
					...s.contents,
					...Object.fromEntries(added.map(({ item, content }) => [item.id, content])),
				},
			}
		})
		return items
	}

	async updateItem(itemId: TLLibraryItemId, { name, meta }: TLLibraryItemPartial) {
		await this.write((s) => ({
			...s,
			items: s.items.map((item) =>
				item.id === itemId
					? {
							...item,
							...(name === undefined ? {} : { name }),
							...(meta === undefined ? {} : { meta: { ...item.meta, ...meta } }),
						}
					: item
			),
		}))
	}

	async deleteItem(itemId: TLLibraryItemId) {
		await this.write((s) => {
			const { [itemId]: _deleted, ...contents } = s.contents
			return { ...s, items: s.items.filter((item) => item.id !== itemId), contents }
		})
	}

	private async write(change: (saved: Saved) => Saved) {
		await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
		const next = change(this.saved.get())
		localStorage.setItem(this.key, JSON.stringify(next))
		this.saved.set(next)
	}
}

async function toDataUrls(thumbnail: TLLibraryThumbnail<Blob>): Promise<TLLibraryThumbnail> {
	if (thumbnail instanceof Blob) return FileHelpers.blobToDataUrl(thumbnail)
	const [light, dark] = await Promise.all([
		FileHelpers.blobToDataUrl(thumbnail.light),
		FileHelpers.blobToDataUrl(thumbnail.dark),
	])
	return { light, dark }
}
