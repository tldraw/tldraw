import type { QueryResultType } from '@rocicorp/zero'
import type { queries } from '@tldraw/dotcom-shared'
import {
	LibraryNotFoundError,
	LibraryPermissionError,
	LibraryRecordType,
	type LibrarySource,
	type TLCopyLibraryOptions,
	type TLLibrary,
	type TLLibraryAction,
	type TLLibraryId,
	type TLLibraryItem,
	type TLLibraryItemId,
	type TLLibraryItemPartial,
	type TLLibraryPlacement,
	type TLLibraryTarget,
	type TLNewLibraryItem,
	type TLNewLibraryOptions,
} from '@tldraw/libraries'
import { atom, computed } from 'tldraw'
import type { TldrawApp } from '../../app/TldrawApp'
import { rowId, toLibrary, toLibraryItem, type TldrawAppLibrariesSource } from './librariesSource'

/**
 * The workspace libraries one file shows: those added to it, and the user's default library,
 * shown on every file. The rest of the libraries of the file's workspace and the user's home
 * workspace are available to add, and new libraries are offered in those two.
 *
 * A view over the app's {@link TldrawAppLibrariesSource}, which keeps what every file shares:
 * items being added, libraries being copied, loaded content and thumbnail URLs. This adds the
 * file's own query, and adding libraries to the file and removing them.
 *
 * Everyone who can open the file sees the libraries added to it, but only those who can edit the
 * file add or remove them, and only members of a library's workspace change it. A library created
 * or copied here is added to the file.
 */
type FileLibraryRow = QueryResultType<typeof queries.fileLibraries>[number]

export class TldrawAppFileLibrariesSource implements LibrarySource {
	readonly id: string
	private readonly watch: ReturnType<TldrawApp['watchFileLibraries']>
	// Listed as added from when adding starts until the server answers, so a library being copied
	// shows before its row has arrived.
	private readonly adding = atom<ReadonlySet<TLLibraryId>>('libraries being added', new Set())

	private readonly workspaceLibraries$ = computed(
		'workspace libraries by id',
		() => new Map(this.libraries.getLibraries().map((library) => [library.id, library]))
	)

	// As the file orders them: those someone has reordered, then the rest as the query lists them.
	private readonly orderedRows$ = computed('file library rows in order', () => {
		const rank = (row: FileLibraryRow) => row.fileLibraries[0]?.sortIndex ?? Infinity
		return this.watch.rows
			.get()
			.map((row) => ({ row, rank: rank(row) }))
			.sort((a, b) => (a.rank === b.rank ? 0 : a.rank - b.rank))
			.map(({ row }) => row)
	})

	// The libraries added to the file, in order, and whether each moves among the others here: the
	// user's own default doesn't, as it is listed first for them however the file orders it.
	private readonly addedRows$ = computed('rows of libraries added to the file', () => {
		const shown = this.shown$.get()
		return this.orderedRows$
			.get()
			.filter((row) => row.fileLibraries.length > 0)
			.map((row) => {
				const id = LibraryRecordType.createId(row.id)
				return { id, movable: shown.get(id)?.placement === 'added' }
			})
	})

	private readonly shown$ = computed('file libraries', () => {
		const workspaceLibraries = this.workspaceLibraries$.get()
		const homeId = this.app.getHomeWorkspaceId()
		const shown = new Map<TLLibraryId, { library: TLLibrary; placement: TLLibraryPlacement }>()
		for (const row of this.orderedRows$.get()) {
			const id = LibraryRecordType.createId(row.id)
			shown.set(id, {
				library:
					workspaceLibraries.get(id) ?? toLibrary(row, this.libraries.getDefaultLibraryName()),
				placement: row.isDefault && row.owningGroupId === homeId ? 'default' : 'added',
			})
		}
		for (const id of this.adding.get()) {
			const library = workspaceLibraries.get(id)
			if (library && !shown.has(id)) shown.set(id, { library, placement: 'added' })
		}
		return shown
	})

	// The file's workspace: where its new libraries go, and the only one whose libraries it offers.
	private readonly offeredOwnerIds$ = computed('file library owners', () => [
		this.app.getFile(this.fileId)?.owningGroupId ?? this.app.getHomeWorkspaceId(),
	])

	// The user's default first, wherever the file's order has it.
	private readonly libraries$ = computed('file libraries list', () => {
		const shown = [...this.shown$.get().values()]
		return [
			...shown.filter(({ placement }) => placement === 'default'),
			...shown.filter(({ placement }) => placement !== 'default'),
		].map(({ library }) => library)
	})

	// The rows of libraries added to the file from workspaces the user isn't a member of, which
	// only the file's query has: their item counts and first items.
	private readonly otherRows$ = computed('rows of libraries from other workspaces', () => {
		const workspaceLibraries = this.workspaceLibraries$.get()
		const rows = new Map<TLLibraryId, QueryResultType<typeof queries.fileLibraries>[number]>()
		for (const row of this.watch.rows.get()) {
			const id = LibraryRecordType.createId(row.id)
			if (!workspaceLibraries.has(id)) rows.set(id, row)
		}
		return rows
	})

	constructor(
		private readonly app: Pick<
			TldrawApp,
			| 'z'
			| 'getHomeWorkspaceId'
			| 'getFile'
			| 'canUpdateFile'
			| 'watchFileLibraries'
			| 'areLibrariesLoaded'
		>,
		private readonly libraries: TldrawAppLibrariesSource,
		private readonly fileId: string
	) {
		this.id = `${libraries.id}:${fileId}`
		this.watch = app.watchFileLibraries(fileId)
	}

	getLibraries() {
		return this.libraries$.get()
	}

	getLibraryPlacement(libraryId: TLLibraryId) {
		return this.shown$.get().get(libraryId)?.placement
	}

	getAvailableLibraries() {
		const shown = this.shown$.get()
		const ownerIds = this.offeredOwnerIds$.get()
		return this.libraries
			.getLibraries()
			.filter(
				(library) =>
					!shown.has(library.id) &&
					library.ownerId !== undefined &&
					ownerIds.includes(library.ownerId)
			)
	}

	getNewLibraryOwnerIds() {
		return this.offeredOwnerIds$.get()
	}

	getItems(libraryId: TLLibraryId) {
		return this.libraries.getItems(libraryId)
	}

	loadItems(libraryId: TLLibraryId) {
		this.libraries.loadItems(libraryId)
	}

	isLoadingItems(libraryId: TLLibraryId) {
		const other = this.otherRows$.get().get(libraryId)
		if (!other) return this.libraries.isLoadingItems(libraryId)
		return !this.libraries.areItemsLoaded(libraryId) && other.itemCount > 0
	}

	getItemCount(libraryId: TLLibraryId) {
		const other = this.otherRows$.get().get(libraryId)
		if (!other || this.libraries.areItemsLoaded(libraryId)) {
			return this.libraries.getItemCount(libraryId)
		}
		return other.itemCount
	}

	getPreviewItems(libraryId: TLLibraryId, count: number) {
		const other = this.otherRows$.get().get(libraryId)
		if (!other || this.libraries.areItemsLoaded(libraryId)) {
			return this.libraries.getPreviewItems(libraryId, count)
		}
		return other.items.slice(0, count).map((item) => toLibraryItem(item))
	}

	getItemContent(itemId: TLLibraryItemId) {
		return this.libraries.getItemContent(itemId)
	}

	getItemDetails(item: TLLibraryItem) {
		return this.libraries.getItemDetails(item)
	}

	can(action: TLLibraryAction, target?: TLLibraryTarget) {
		switch (action) {
			case 'addLibraryToDocument':
				return (
					typeof target === 'string' &&
					this.app.canUpdateFile(this.fileId) &&
					this.getAvailableLibraries().some((library) => library.id === target)
				)
			case 'removeLibraryFromDocument':
				return (
					typeof target === 'string' &&
					this.app.canUpdateFile(this.fileId) &&
					this.getLibraryPlacement(target) === 'added'
				)
			case 'moveLibraryUp':
			case 'moveLibraryDown':
				return (
					typeof target === 'string' &&
					this.app.canUpdateFile(this.fileId) &&
					this.getMovedOrder(target, action === 'moveLibraryUp' ? 'up' : 'down') !== undefined
				)
			case 'createLibrary':
				return this.app.canUpdateFile(this.fileId) && this.libraries.can(action, target)
			default:
				return this.libraries.can(action, target)
		}
	}

	getLibraryOwners() {
		return this.libraries.getLibraryOwners()
	}

	getDefaultOwnerId() {
		return this.offeredOwnerIds$.get()[0]
	}

	async addLibraryToDocument(libraryId: TLLibraryId) {
		if (this.shown$.get().has(libraryId)) return
		if (!this.can('addLibraryToDocument', libraryId)) {
			throw new LibraryPermissionError('addLibraryToDocument', libraryId)
		}
		await this.add(libraryId)
	}

	/**
	 * Whether removing the library from the file asks to delete it too, as deleting it loses
	 * nothing: it looks empty, or it's a starter pack's copy nobody has changed that no other file
	 * shows. Only when the user may delete it, so never their default, and only once the libraries
	 * have synced, since until then a library's row may not have arrived. The server checks again,
	 * and keeps the library if it has changed since.
	 */
	deletesOnRemove(libraryId: TLLibraryId) {
		if (!this.app.areLibrariesLoaded() || !this.can('deleteLibrary', libraryId)) return false
		if (this.getItemCount(libraryId) === 0) return true
		const row = this.watch.rows.get().find((r) => r.id === rowId(libraryId))
		return !!row && row.meta.packId !== undefined && row.fileCount <= 1
	}

	async removeLibraryFromDocument(libraryId: TLLibraryId) {
		if (!this.can('removeLibraryFromDocument', libraryId)) {
			throw new LibraryPermissionError('removeLibraryFromDocument', libraryId)
		}
		const deleteIfDisposable = this.deletesOnRemove(libraryId)
		await this.libraries.apply(
			this.app.z.mutate.file_library.remove({
				fileId: this.fileId,
				libraryId: rowId(libraryId),
				deleteIfDisposable,
			}),
			deleteIfDisposable ? 'delete-library' : 'remove-library-from-file'
		)
	}

	/** Whether removing the library is offered as deleting it: when it has no items to keep. */
	removeDeletesLibrary(libraryId: TLLibraryId) {
		return this.getItemCount(libraryId) === 0 && this.deletesOnRemove(libraryId)
	}

	async moveLibraryInDocument(libraryId: TLLibraryId, direction: 'up' | 'down') {
		const action = direction === 'up' ? 'moveLibraryUp' : 'moveLibraryDown'
		const order = this.can(action, libraryId) ? this.getMovedOrder(libraryId, direction) : undefined
		if (!order) throw new LibraryPermissionError(action, libraryId)
		await this.libraries.apply(
			this.app.z.mutate.file_library.reorder({
				fileId: this.fileId,
				libraryIds: order.map((id) => rowId(id)),
			}),
			'reorder-file-libraries'
		)
	}

	async moveLibraryInDocumentTo(
		libraryId: TLLibraryId,
		{ before }: { before: TLLibraryId | null }
	) {
		const added = this.addedRows$.get()
		const moves = (id: TLLibraryId) => added.some((row) => row.id === id && row.movable)
		const allowed =
			this.app.canUpdateFile(this.fileId) &&
			moves(libraryId) &&
			(before === null || (before !== libraryId && moves(before)))
		if (!allowed) throw new LibraryPermissionError('moveLibraryUp', libraryId)
		const order = added.map((row) => row.id).filter((id) => id !== libraryId)
		// The end is after the last library that moves, which the user's default may follow.
		const to = before === null ? order.findLastIndex((id) => moves(id)) + 1 : order.indexOf(before)
		order.splice(to, 0, libraryId)
		await this.libraries.apply(
			this.app.z.mutate.file_library.reorder({
				fileId: this.fileId,
				libraryIds: order.map((id) => rowId(id)),
			}),
			'reorder-file-libraries'
		)
	}

	/**
	 * The file's libraries in order with one moved past the nearest library that moves here, or
	 * undefined if there's none that way.
	 */
	private getMovedOrder(libraryId: TLLibraryId, direction: 'up' | 'down') {
		const added = this.addedRows$.get()
		const from = added.findIndex((row) => row.id === libraryId)
		if (from === -1 || !added[from].movable) return undefined
		const step = direction === 'up' ? -1 : 1
		let to = from + step
		while (added[to] && !added[to].movable) to += step
		if (!added[to]) return undefined
		const order = added.map((row) => row.id)
		order.splice(from, 1)
		order.splice(to, 0, libraryId)
		return order
	}

	async createLibrary(name: string, options?: TLNewLibraryOptions) {
		if (!this.app.canUpdateFile(this.fileId)) throw new LibraryPermissionError('createLibrary')
		const library = await this.libraries.createLibrary(name, options)
		await this.add(library.id)
		return library
	}

	async copyLibrary(libraryId: TLLibraryId, ownerId: string, options?: TLCopyLibraryOptions) {
		if (!this.app.canUpdateFile(this.fileId)) throw new LibraryPermissionError('createLibrary')
		const copy = await this.libraries.copyLibrary(libraryId, ownerId, options)
		await this.add(copy.id)
		return copy
	}

	renameLibrary(libraryId: TLLibraryId, name: string) {
		return this.libraries.renameLibrary(libraryId, name)
	}

	deleteLibrary(libraryId: TLLibraryId) {
		return this.libraries.deleteLibrary(libraryId)
	}

	addItem(libraryId: TLLibraryId, item: TLNewLibraryItem) {
		return this.libraries.addItem(libraryId, item)
	}

	addItems(libraryId: TLLibraryId, items: TLNewLibraryItem[]) {
		return this.libraries.addItems(libraryId, items)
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

	/** Stops the file's query. */
	dispose() {
		this.watch.stop()
	}

	// The mutator needs the library's row in the local store, which a copy's gets only once the
	// worker has stored it.
	private async add(libraryId: TLLibraryId) {
		const settle = () =>
			this.adding.update((all) => {
				const rest = new Set(all)
				rest.delete(libraryId)
				return rest
			})
		this.adding.update((all) => new Set(all).add(libraryId))
		try {
			if (!(await this.libraries.waitForLibraryRow(libraryId))) {
				throw new LibraryNotFoundError(libraryId)
			}
			const { confirmed } = await this.libraries.apply(
				this.app.z.mutate.file_library.add({ fileId: this.fileId, libraryId: rowId(libraryId) }),
				'add-library-to-file'
			)
			confirmed.finally(settle)
		} catch (error) {
			settle()
			throw error
		}
	}
}
