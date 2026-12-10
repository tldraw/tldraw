import {
	type InMemoryLibrarySource,
	LibraryNotFoundError,
	LibraryPermissionError,
	type LibrarySource,
	type TLLibraryCheck,
	type TLLibraryId,
	type TLLibraryItemId,
	type TLLibraryItemPartial,
	type TLLibraryPermission,
	type TLLibraryPermissions,
	type TLNewLibraryItem,
	type TLNewLibraryOptions,
} from '@tldraw/libraries'
import { atom, type Atom, computed, type IndexKey } from 'tldraw'

/**
 * One document's view of libraries kept elsewhere, such as in workspaces: the libraries added to
 * it, and the user's default library, shown in every document. The rest are available to add.
 * Libraries and items are read and changed in the shared source, so every document sees the same
 * ones.
 */
export class DocumentLibrariesSource implements LibrarySource {
	// In the document's order: a library moves among the added ones.
	private readonly added: Atom<ReadonlySet<TLLibraryId>>

	private readonly shown = computed('document libraries', () => {
		const libraries = this.libraries.getLibraries()
		const added = this.getAddedIds().flatMap((id) => libraries.find((l) => l.id === id) ?? [])
		return [...libraries.filter((library) => library.id === this.defaultLibraryId), ...added]
	})

	constructor(
		readonly id: string,
		private readonly libraries: InMemoryLibrarySource,
		private readonly defaultLibraryId: TLLibraryId,
		added: TLLibraryId[] = []
	) {
		this.added = atom(`${id} added libraries`, new Set(added))
	}

	getLibraries() {
		return this.shown.get()
	}

	getLibraryPlacement(libraryId: TLLibraryId) {
		if (libraryId === this.defaultLibraryId) return 'default'
		return this.getAddedIds().includes(libraryId) ? 'added' : undefined
	}

	getAvailableLibraries() {
		return this.libraries.getLibraries().filter((library) => !this.getLibraryPlacement(library.id))
	}

	async addLibraryToDocument(libraryId: TLLibraryId) {
		if (this.getLibraryPlacement(libraryId)) return
		const library = this.getAvailableLibraries().find((l) => l.id === libraryId)
		if (!library) throw new LibraryPermissionError('update-document-libraries', libraryId)
		this.assertCan('update-document-libraries', { libraries: [library] }, libraryId)
		this.added.update((added) => new Set(added).add(libraryId))
	}

	async removeLibraryFromDocument(libraryId: TLLibraryId) {
		// The default library is shown in every document.
		if (this.getLibraryPlacement(libraryId) !== 'added') {
			throw new LibraryPermissionError('update-document-libraries', libraryId)
		}
		this.assertCan(
			'update-document-libraries',
			{ libraries: this.findLibraries(libraryId) },
			libraryId
		)
		this.added.update((added) => {
			const rest = new Set(added)
			rest.delete(libraryId)
			return rest
		})
	}

	canMoveLibraryInDocument(libraryId: TLLibraryId, direction: 'up' | 'down') {
		const added = this.getAddedIds()
		const index = added.indexOf(libraryId)
		if (index === -1) return false
		return direction === 'up' ? index > 0 : index < added.length - 1
	}

	async moveLibraryInDocument(libraryId: TLLibraryId, direction: 'up' | 'down') {
		this.assertCan(
			'update-document-libraries',
			{ libraries: this.findLibraries(libraryId) },
			libraryId
		)
		if (!this.canMoveLibraryInDocument(libraryId, direction)) return
		this.added.update((added) => {
			const order = this.getAddedIds()
			const from = order.indexOf(libraryId)
			const to = direction === 'up' ? from - 1 : from + 1
			order[from] = order[to]
			order[to] = libraryId
			return new Set(added.has(this.defaultLibraryId) ? [this.defaultLibraryId, ...order] : order)
		})
	}

	can<P extends TLLibraryPermission>(permission: P, data?: TLLibraryPermissions[P]) {
		const check = { permission, data } as TLLibraryCheck
		switch (check.permission) {
			// Anyone who opens the document may choose its libraries. Whether one is there to add,
			// added or has room to move is the document's state, read from its placement.
			case 'update-document-libraries':
				return true
			case 'update-libraries':
			case 'delete-libraries':
				return (
					!check.data?.libraries.some((library) => library.id === this.defaultLibraryId) &&
					this.libraries.can(permission, data)
				)
			default:
				return this.libraries.can(permission, data)
		}
	}

	async createLibrary(name: string, options?: TLNewLibraryOptions) {
		const library = await this.libraries.createLibrary(name, options)
		this.added.update((added) => new Set(added).add(library.id))
		return library
	}

	getItems(libraryId: TLLibraryId) {
		return this.libraries.getItems(libraryId)
	}

	getItemContent(itemId: TLLibraryItemId) {
		return this.libraries.getItemContent(itemId)
	}

	getLibraryOwners() {
		return this.libraries.getLibraryOwners()
	}

	getDefaultOwnerId() {
		return this.libraries.getDefaultOwnerId()
	}

	async renameLibrary(libraryId: TLLibraryId, name: string) {
		this.assertCan('update-libraries', { libraries: this.findLibraries(libraryId) }, libraryId)
		return this.libraries.renameLibrary(libraryId, name)
	}

	async deleteLibrary(libraryId: TLLibraryId) {
		this.assertCan('delete-libraries', { libraries: this.findLibraries(libraryId) }, libraryId)
		await this.libraries.deleteLibrary(libraryId)
		this.added.update((added) => {
			const rest = new Set(added)
			rest.delete(libraryId)
			return rest
		})
	}

	addItem(libraryId: TLLibraryId, item: TLNewLibraryItem) {
		return this.libraries.addItem(libraryId, item)
	}

	updateItem(itemId: TLLibraryItemId, partial: TLLibraryItemPartial) {
		return this.libraries.updateItem(itemId, partial)
	}

	deleteItem(itemId: TLLibraryItemId) {
		return this.libraries.deleteItem(itemId)
	}

	moveItem(itemId: TLLibraryItemId, toLibraryId: TLLibraryId) {
		return this.libraries.moveItem(itemId, toLibraryId)
	}

	reorderItem(itemId: TLLibraryItemId, index: IndexKey) {
		return this.libraries.reorderItem(itemId, index)
	}

	// Only those that still exist: another document may have deleted one from the shared source.
	private getAddedIds() {
		const existing = new Set(this.libraries.getLibraries().map((library) => library.id))
		return [...this.added.get()].filter((id) => id !== this.defaultLibraryId && existing.has(id))
	}

	private findLibraries(libraryId: TLLibraryId) {
		const library = this.libraries.getLibraries().find((l) => l.id === libraryId)
		if (!library) throw new LibraryNotFoundError(libraryId)
		return [library]
	}

	private assertCan<P extends TLLibraryPermission>(
		permission: P,
		data: TLLibraryPermissions[P],
		libraryId: TLLibraryId
	) {
		if (!this.can(permission, data)) throw new LibraryPermissionError(permission, libraryId)
	}
}
