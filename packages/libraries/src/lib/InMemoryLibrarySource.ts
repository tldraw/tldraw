import { atom, computed, type Atom, type Computed } from '@tldraw/state'
import { Store, StoreSchema } from '@tldraw/store'
import {
	LibraryRecordType,
	type TLLibrary,
	type TLLibraryId,
	type TLLibraryItemId,
} from '@tldraw/tlschema'
import { getIndicesAbove, structuredClone, type IndexKey } from '@tldraw/utils'
import {
	LibraryNotFoundError,
	LibraryPermissionError,
	type LibrarySource,
	type TLLibraryCheck,
	type TLLibraryOwner,
	type TLLibraryPermission,
	type TLLibraryPermissions,
	type TLLibraryPlacement,
	type TLLibraryItemPartial,
	type TLNewLibraryItem,
	type TLNewLibraryOptions,
} from './LibrarySource'
import { getLibraryDescendants, getRootLibraryIds, resolveLibraryParent } from './libraryTree'
import {
	applyLibraryItemPartial,
	compareLibraryItems,
	LibraryItemRecordType,
	libraryItemValidator,
	mapThumbnail,
	parseLibraryItemContent,
	type TLLibraryItem,
	type TLLibraryItemContent,
} from './schema'

export interface InMemoryLibrarySourceOptions {
	id?: string
	/** Starting data, e.g. sample libraries while a real backend doesn't exist yet. */
	initial?: {
		libraries: TLLibrary[]
		items: TLLibraryItem[]
		contents: Record<TLLibraryItemId, TLLibraryItemContent>
	}
	/**
	 * Who libraries can belong to. Leave out for a source without owners, whose libraries can't
	 * be copied to another owner, or for a subclass that lists its own by overriding `getLibraryOwners`. When
	 * given, the starting data and default owner are checked against them.
	 */
	owners?: TLLibraryOwner[]
	/** Who new libraries belong to unless they name an owner. Defaults to the first owner. */
	defaultOwnerId?: string
	/**
	 * The libraries the document shows, and why. Give it for a source where libraries are added to
	 * a document: the starting libraries left out of it are available to add, and new libraries
	 * are added. Name only libraries at the top level: the libraries inside one are shown with it. Leave it out and every library is shown, and the source has no
	 * `getAvailableLibraries`, `getLibraryPlacement`, `addLibraryToDocument`,
	 * `removeLibraryFromDocument` or `moveLibraryInDocument`.
	 */
	shownInDocument?: { libraryId: TLLibraryId; placement: TLLibraryPlacement }[]
	/**
	 * Decides what the user may do, answering `can` for the source. Leave it out to allow
	 * everything. Asked once for each record a check names, with the library it is about: the
	 * library itself, the one an item is in, or the one a new library goes inside. A library
	 * inside another is asked about as the library at the top of its tree, whose permissions it
	 * has. A new library at the top level is asked about with the owner it will belong to, when
	 * there is one, and a check without records with no target. A library or owner that doesn't
	 * exist is refused before this is asked. Listing items and loading their content aren't
	 * changes, so they work even when this refuses everything.
	 *
	 * @example
	 * ```ts
	 * // A read-only source, like a prefab pack
	 * new InMemoryLibrarySource({ can: () => false })
	 * // One read-only library in an otherwise writable source
	 * new InMemoryLibrarySource({ can: (_, target) => target !== packId })
	 * // No new libraries for one owner
	 * new InMemoryLibrarySource({
	 * 	owners,
	 * 	can: (_, target) => typeof target !== 'object' || target.ownerId !== 'acme',
	 * })
	 * ```
	 */
	can?(permission: TLLibraryPermission, target?: TLLibraryId | { ownerId: string }): boolean
}

type ListedRecord = TLLibrary | TLLibraryItem

const schema = StoreSchema.create<ListedRecord>({
	library: LibraryRecordType,
	'library-item': LibraryItemRecordType,
})

/**
 * A source that keeps everything in memory. Used for tests, for building UI before a backend
 * exists, and as the reference for how a source should behave.
 *
 * Libraries and items live in a tldraw `Store`, which validates them and freezes them in
 * development. Item content and thumbnails stay outside it: content can be large, and thumbnails
 * are object URLs that have to be released.
 */
export class InMemoryLibrarySource implements LibrarySource {
	readonly id: string
	readonly getLibraryPlacement?: (libraryId: TLLibraryId) => TLLibraryPlacement | undefined
	readonly getAvailableLibraries?: () => TLLibrary[]
	readonly addLibraryToDocument?: (libraryId: TLLibraryId) => Promise<void>
	readonly removeLibraryFromDocument?: (libraryId: TLLibraryId) => Promise<void>
	readonly moveLibraryInDocument?: (
		libraryId: TLLibraryId,
		direction: 'up' | 'down'
	) => Promise<void>
	readonly canMoveLibraryInDocument?: (libraryId: TLLibraryId, direction: 'up' | 'down') => boolean
	private readonly owners: TLLibraryOwner[]
	private readonly defaultOwnerId: string | undefined
	private readonly allows: NonNullable<InMemoryLibrarySourceOptions['can']>
	private readonly store = new Store<ListedRecord>({ schema, props: {} })
	private readonly libraries = this.store.query.records('library')
	private readonly placements: Atom<ReadonlyMap<TLLibraryId, TLLibraryPlacement>> | undefined
	private readonly rootIds = computed('in-memory library roots', () =>
		getRootLibraryIds(this.libraries.get())
	)
	// The top-level libraries moved in the document, in their order. Until one moves, and for any
	// library not in it, the order is the store's.
	private readonly documentOrder = atom<readonly TLLibraryId[]>('in-memory library order', [])
	private readonly shownLibraries = computed('in-memory shown libraries', () => {
		const placements = this.placements?.get()
		const all = this.libraries.get()
		if (!placements) return all
		const roots = this.rootIds.get()
		const shown = all.filter((library) => placements.has(roots.get(library.id) ?? library.id))
		const order = this.documentOrder.get()
		// The default, then the document's own, then the rest: `documentOrder` only holds the rest,
		// so without this a move would list them after every library moved.
		const rank = (library: TLLibrary) => {
			const rootId = roots.get(library.id) ?? library.id
			const placement = placements.get(rootId)
			if (placement === 'default') return -2
			if (placement === 'document') return -1
			const index = order.indexOf(rootId)
			return index === -1 ? order.length : index
		}
		return shown
			.map((library) => ({ library, rank: rank(library) }))
			.sort((a, b) => a.rank - b.rank)
			.map(({ library }) => library)
	})
	// The top-level libraries that move among each other: the default and the document's own stay first.
	private readonly movableIds = computed('in-memory movable libraries', () => {
		const placements = this.placements?.get()
		if (!placements) return []
		return this.shownLibraries
			.get()
			.filter((library) => {
				const placement = placements.get(library.id)
				return placement === 'added' || placement === 'housed'
			})
			.map((library) => library.id)
	})
	private readonly itemsByLibrary = new Map<TLLibraryId, Computed<TLLibraryItem[]>>()
	private readonly contents = new Map<TLLibraryItemId, TLLibraryItemContent>()
	private readonly thumbnailUrls = new Map<TLLibraryItemId, string[]>()

	constructor(options: InMemoryLibrarySourceOptions = {}) {
		this.id = options.id ?? 'in-memory'
		this.owners = options.owners ?? []
		this.defaultOwnerId = options.defaultOwnerId
		// Checked against the option, not getLibraryOwners: a subclass's owners may not be ready yet.
		const isOwner = (ownerId: string) =>
			!options.owners || options.owners.some((owner) => owner.id === ownerId)
		if (this.defaultOwnerId !== undefined && !isOwner(this.defaultOwnerId)) {
			throw new Error(`Default owner ${this.defaultOwnerId} is not one of the owners`)
		}
		this.allows = options.can ?? (() => true)
		if (options.initial) {
			const { libraries, items, contents } = options.initial
			// Bad starting data would only fail later, in the UI, so it is checked as a whole up front.
			// Content without a listed item is refused too: it could be loaded by id without being
			// listed, which breaks "a library someone may not use is simply not listed".
			const ids = [...libraries, ...items].map((r) => r.id)
			if (new Set(ids).size !== ids.length) throw new Error('Duplicate ids in starting data')
			for (const library of libraries) {
				if (library.ownerId !== undefined && !isOwner(library.ownerId)) {
					throw new Error(`Library ${library.id} belongs to missing owner ${library.ownerId}`)
				}
				if (library.parentId === undefined) continue
				const parent = libraries.find((c) => c.id === library.parentId)
				if (!parent) throw new Error(`Library ${library.id} is inside missing ${library.parentId}`)
				if (parent.ownerId !== library.ownerId) {
					throw new Error(`Library ${library.id} belongs to another owner than its parent`)
				}
				const above = new Set([library.id])
				for (
					let id: TLLibraryId | undefined = library.parentId;
					id !== undefined;
					id = libraries.find((c) => c.id === id)?.parentId
				) {
					if (above.has(id)) throw new Error(`Library ${library.id} is in a loop of parents`)
					above.add(id)
				}
			}
			for (const item of items) {
				if (!libraries.some((c) => c.id === item.libraryId)) {
					throw new Error(`Item ${item.id} belongs to missing library ${item.libraryId}`)
				}
				if (!(item.id in contents)) throw new Error(`Item ${item.id} has no content`)
			}
			for (const itemId of Object.keys(contents)) {
				if (!items.some((i) => i.id === itemId)) throw new Error(`Content ${itemId} has no item`)
			}
			this.store.put([...libraries, ...items])
			for (const [itemId, content] of Object.entries(contents)) {
				this.contents.set(itemId as TLLibraryItemId, parseLibraryItemContent(content))
			}
		}
		if (options.shownInDocument) {
			for (const { libraryId } of options.shownInDocument) {
				const library = this.store.get(libraryId)
				if (!library) throw new Error(`Shown library ${libraryId} is missing`)
				if (library.parentId !== undefined) {
					throw new Error(`Shown library ${libraryId} is inside another, which is shown instead`)
				}
			}
			const placements = atom(
				'in-memory library placements',
				new Map(options.shownInDocument.map((shown) => [shown.libraryId, shown.placement]))
			)
			this.placements = placements
			this.getLibraryPlacement = (libraryId) =>
				placements.get().get(this.rootIds.get().get(libraryId) ?? libraryId)
			this.getAvailableLibraries = () => {
				const roots = this.rootIds.get()
				return this.libraries
					.get()
					.filter((library) => !placements.get().has(roots.get(library.id) ?? library.id))
			}
			this.addLibraryToDocument = async (libraryId) => {
				const library = this.getLibrary(libraryId)
				if (placements.get().has(libraryId)) return
				this.assertCan('update-document-libraries', { libraries: [library] }, libraryId)
				placements.update((all) => new Map(all).set(libraryId, 'added'))
			}
			this.removeLibraryFromDocument = async (libraryId) => {
				const library = this.getLibrary(libraryId)
				this.assertCan('update-document-libraries', { libraries: [library] }, libraryId)
				// The user's default and the document's own library are always shown, and one housed in
				// the document is deleted instead.
				if (placements.get().get(libraryId) !== 'added') {
					throw new LibraryPermissionError('update-document-libraries', libraryId)
				}
				placements.update((all) => {
					const rest = new Map(all)
					rest.delete(libraryId)
					return rest
				})
				// Forgotten, so that added again it is listed last rather than where it was.
				this.documentOrder.update((order) => order.filter((id) => id !== libraryId))
			}
			this.canMoveLibraryInDocument = (libraryId, direction) => {
				const movable = this.movableIds.get()
				const index = movable.indexOf(libraryId)
				if (index === -1) return false
				return direction === 'up' ? index > 0 : index < movable.length - 1
			}
			this.moveLibraryInDocument = async (libraryId, direction) => {
				const library = this.getLibrary(libraryId)
				this.assertCan('update-document-libraries', { libraries: [library] }, libraryId)
				if (!this.canMoveLibraryInDocument?.(libraryId, direction)) return
				const order = [...this.movableIds.get()]
				const from = order.indexOf(libraryId)
				const to = direction === 'up' ? from - 1 : from + 1
				order[from] = order[to]
				order[to] = libraryId
				this.documentOrder.set(order)
			}
		}
	}

	getLibraries() {
		return this.shownLibraries.get()
	}

	// One query per library, kept so its result stays the same array until that library's
	// items change: a change in one library doesn't re-render every open listing.
	getItems(libraryId: TLLibraryId) {
		let items = this.itemsByLibrary.get(libraryId)
		if (!items) {
			const records = this.store.query.records('library-item', () => ({
				libraryId: { eq: libraryId },
			}))
			items = computed(`in-memory library items ${libraryId}`, () =>
				[...records.get()].sort(compareLibraryItems)
			)
			this.itemsByLibrary.set(libraryId, items)
		}
		return items.get()
	}

	// Copied in and out, as a server would: mutating what a caller passed or got back can't
	// change what is stored.
	async getItemContent(itemId: TLLibraryItemId) {
		const content = this.contents.get(itemId)
		if (!content) throw new LibraryNotFoundError(itemId)
		return structuredClone(content)
	}

	can<P extends TLLibraryPermission>(permission: P, data?: TLLibraryPermissions[P]) {
		const check = { permission, data } as TLLibraryCheck
		if (!check.data) {
			if (check.permission === 'update-document-libraries' && !this.placements) return false
			return this.allows(permission)
		}
		switch (check.permission) {
			case 'create-libraries':
				return check.data.libraries.every(({ ownerId, parentId }) => {
					if (parentId !== undefined) return this.allowsIn(permission, parentId)
					if (ownerId === undefined) return this.allows(permission)
					if (this.getLibraryOwners().length > 0 && !this.hasOwner(ownerId)) return false
					return this.allows(permission, { ownerId })
				})
			case 'update-libraries':
			case 'delete-libraries':
				return check.data.libraries.every(({ id }) => {
					// The user's default and the document's own library are always there, under the
					// same name.
					const placement = this.placements?.get().get(id)
					if (placement === 'default' || placement === 'document') return false
					return this.allowsIn(permission, id)
				})
			case 'create-library-items':
			case 'update-library-items':
			case 'delete-library-items':
				return check.data.items.every(({ libraryId }) => this.allowsIn(permission, libraryId))
			// Only a library at the top level is shown in the document by itself: the libraries inside
			// it come and go with it.
			case 'update-document-libraries':
				return (
					!!this.placements &&
					check.data.libraries.every(
						({ id }) => this.store.get(id)?.parentId === undefined && this.allowsIn(permission, id)
					)
				)
		}
	}

	getLibraryOwners() {
		return this.owners
	}

	getDefaultOwnerId() {
		return this.defaultOwnerId
	}

	async createLibrary(name: string, options: TLNewLibraryOptions = {}) {
		const { parentId } = options
		const parent =
			parentId === undefined
				? undefined
				: resolveLibraryParent(this.libraries.get(), parentId, options.ownerId)
		const ownerId = parent
			? parent.ownerId
			: (options.ownerId ?? this.getDefaultOwnerId() ?? this.getLibraryOwners()[0]?.id)
		if (ownerId !== undefined && !this.hasOwner(ownerId)) throw new LibraryNotFoundError(ownerId)
		this.assertCan(
			'create-libraries',
			{ libraries: [parent ? { parentId: parent.id } : ownerId === undefined ? {} : { ownerId }] },
			parent?.id
		)
		const library = LibraryRecordType.create({
			name,
			...(ownerId === undefined ? {} : { ownerId }),
			...(parent ? { parentId: parent.id } : {}),
			...(options.meta === undefined ? {} : { meta: options.meta }),
		})
		this.store.put([library])
		if (!parent) this.placements?.update((all) => new Map(all).set(library.id, 'added'))
		return library
	}

	async renameLibrary(libraryId: TLLibraryId, name: string) {
		const library = this.getLibrary(libraryId)
		this.assertCan('update-libraries', { libraries: [library] }, libraryId)
		this.store.put([{ ...library, name }])
	}

	async deleteLibrary(libraryId: TLLibraryId) {
		const library = this.getLibrary(libraryId)
		this.assertCan('delete-libraries', { libraries: [library] }, libraryId)
		const libraryIds = [
			libraryId,
			...getLibraryDescendants(this.libraries.get(), libraryId).map((library) => library.id),
		]
		const items = libraryIds.flatMap((id) => this.getItems(id))
		for (const item of items) this.forgetItem(item.id)
		this.store.remove([...libraryIds, ...items.map((item) => item.id)])
		for (const id of libraryIds) this.itemsByLibrary.delete(id)
		this.placements?.update((all) => {
			const rest = new Map(all)
			rest.delete(libraryId)
			return rest
		})
	}

	async addItem(libraryId: TLLibraryId, newItem: TLNewLibraryItem) {
		const [item] = await this.addItems(libraryId, [newItem])
		return item
	}

	/** Every item is checked before any is added, so if one is refused, none are. */
	async addItems(libraryId: TLLibraryId, newItems: TLNewLibraryItem[]) {
		this.getLibrary(libraryId)
		this.assertCan('create-library-items', { items: [{ libraryId }] }, libraryId)
		const now = Date.now()
		const indices = getIndicesAbove(this.getHighestItemIndex(libraryId), newItems.length)
		const checked = newItems.map((newItem, index) => ({
			newItem,
			content: parseLibraryItemContent(newItem.content),
			item: libraryItemValidator.validate(
				LibraryItemRecordType.create({
					libraryId,
					index: indices[index],
					...(newItem.name === undefined ? {} : { name: newItem.name }),
					...(newItem.meta === undefined ? {} : { meta: structuredClone(newItem.meta) }),
					createdAt: now + index,
				})
			),
		}))
		// Created only after validation, so a rejected item can't leak its blobs.
		const items = checked.map(({ newItem, content, item }) => {
			this.contents.set(item.id, structuredClone(content))
			if (!newItem.thumbnail) return item
			const urls: string[] = []
			const thumbnail = mapThumbnail(newItem.thumbnail, (blob) => {
				const url = URL.createObjectURL(blob)
				urls.push(url)
				return url
			})
			this.thumbnailUrls.set(item.id, urls)
			return { ...item, thumbnail }
		})
		this.store.put(items)
		return items
	}

	async updateItem(itemId: TLLibraryItemId, partial: TLLibraryItemPartial) {
		const item = this.getItem(itemId)
		this.assertCan('update-library-items', { items: [item] }, item.libraryId)
		this.store.put([structuredClone(applyLibraryItemPartial(item, partial))])
	}

	async deleteItem(itemId: TLLibraryItemId) {
		const item = this.getItem(itemId)
		this.assertCan('delete-library-items', { items: [item] }, item.libraryId)
		this.forgetItem(itemId)
		this.store.remove([itemId])
	}

	async moveItem(itemId: TLLibraryItemId, toLibraryId: TLLibraryId) {
		const item = this.getItem(itemId)
		this.getLibrary(toLibraryId)
		this.assertCan('delete-library-items', { items: [item] }, item.libraryId)
		this.assertCan('create-library-items', { items: [{ libraryId: toLibraryId }] }, toLibraryId)
		if (item.libraryId === toLibraryId) return itemId
		const [index] = getIndicesAbove(this.getHighestItemIndex(toLibraryId), 1)
		this.store.put([{ ...item, libraryId: toLibraryId, index }])
		return itemId
	}

	async reorderItem(itemId: TLLibraryItemId, index: IndexKey) {
		const item = this.getItem(itemId)
		this.assertCan('update-library-items', { items: [item] }, item.libraryId)
		this.store.put([{ ...item, index }])
	}

	/** Releases every thumbnail URL this source created. Call it when throwing the source away. */
	dispose() {
		for (const urls of this.thumbnailUrls.values()) urls.forEach((url) => URL.revokeObjectURL(url))
		this.thumbnailUrls.clear()
	}

	private getLibrary(libraryId: TLLibraryId) {
		const library = this.store.get(libraryId)
		if (!library) throw new LibraryNotFoundError(libraryId)
		return library
	}

	private hasOwner(ownerId: string) {
		return this.getLibraryOwners().some((owner) => owner.id === ownerId)
	}

	private getHighestItemIndex(libraryId: TLLibraryId): IndexKey | undefined {
		return this.getItems(libraryId).at(-1)?.index
	}

	private getItem(itemId: TLLibraryItemId) {
		const item = this.store.get(itemId)
		if (!item) throw new LibraryNotFoundError(itemId)
		return item
	}

	private assertCan<P extends TLLibraryPermission>(
		permission: P,
		data: TLLibraryPermissions[P],
		libraryId?: TLLibraryId
	) {
		if (!this.can(permission, data)) throw new LibraryPermissionError(permission, libraryId)
	}

	// Asked about the library at the top of the tree, whose permissions a library inside it has.
	private allowsIn(permission: TLLibraryPermission, libraryId: TLLibraryId) {
		if (!this.store.has(libraryId)) return false
		return this.allows(permission, this.rootIds.get().get(libraryId) ?? libraryId)
	}

	// Object URLs keep their blob alive until revoked, so a deleted item would otherwise leak it.
	private forgetItem(itemId: TLLibraryItemId) {
		this.contents.delete(itemId)
		this.thumbnailUrls.get(itemId)?.forEach((url) => URL.revokeObjectURL(url))
		this.thumbnailUrls.delete(itemId)
	}
}
