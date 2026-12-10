import { LibraryPermissionError, LibraryRecordType, type TLLibrary } from '@tldraw/libraries'
import { getIndexAbove, getIndices, type IndexKey } from '@tldraw/utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeLibrariesBackend } from './fakeLibrariesBackend'
import { TldrawAppFileLibrariesSource } from './fileLibrariesSource'
import { TldrawAppLibrariesSource } from './librariesSource'

const rowId = (library: TLLibrary) => library.id.slice('library:'.length)

const names = (libraries: TLLibrary[]) => libraries.map((library) => library.name)

const asked = (...libraries: TLLibrary[]) => ({ libraries })

function addStoredItem(backend: ReturnType<typeof createFakeLibrariesBackend>, library: TLLibrary) {
	backend.rows.update((all) =>
		all.map((row) =>
			row.id === rowId(library)
				? {
						...row,
						items: [
							...row.items,
							{
								id: `item-${row.items.length}`,
								libraryId: row.id,
								index: getIndexAbove(row.items.at(-1)?.index as IndexKey | undefined),
								name: 'Star',
								thumbnail: null,
								createdBy: 'user_me',
								createdAt: 0,
								updatedAt: 0,
								meta: {},
							},
						],
					}
				: row
		)
	)
}

function setUp({ workspaces = ['acme'] }: { workspaces?: string[] } = {}) {
	const backend = createFakeLibrariesBackend({
		workspaces: workspaces.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) })),
	})
	vi.stubGlobal('fetch', backend.fetch)
	const libraries = new TldrawAppLibrariesSource(backend.app, backend.getToken)
	const source = new TldrawAppFileLibrariesSource(backend.app, libraries, 'file-a')
	return { backend, libraries, source }
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

describe('TldrawAppFileLibrariesSource', () => {
	it("shows the user's default and the libraries added to the file, and offers the rest", async () => {
		const { backend, libraries, source } = setUp()
		libraries.ensureDefaultLibrary()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		const other = await libraries.createLibrary('Other', { ownerId: 'acme' })
		backend.fileLibraries.set([
			{ fileId: 'file-a', libraryId: rowId(kit), addedBy: 'x', addedAt: 0, sortIndex: null },
		])
		expect(names(source.getLibraries())).toEqual(['My stash', 'Kit'])
		const [mine] = source.getLibraries()
		expect(source.getLibraryPlacement(mine.id)).toBe('default')
		expect(source.getLibraryPlacement(kit.id)).toBe('added')
		expect(source.getLibraryPlacement(other.id)).toBeUndefined()
		expect(names(source.getAvailableLibraries())).toEqual(['Other'])
	})

	it('moves a library up and down among those added to the file', async () => {
		const { backend, libraries, source } = setUp()
		libraries.ensureDefaultLibrary()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		const icons = await libraries.createLibrary('Icons', { ownerId: 'acme' })
		const notes = await libraries.createLibrary('Notes', { ownerId: 'acme' })
		for (const library of [kit, icons, notes]) await source.addLibraryToDocument(library.id)
		const added = () => names(source.getLibraries()).filter((name) => name !== 'My stash')
		expect(added()).toEqual(['Kit', 'Icons', 'Notes'])
		expect(source.can('update-document-libraries', asked(kit, notes))).toBe(true)
		expect(source.canMoveLibraryInDocument(kit.id, 'up')).toBe(false)
		expect(source.canMoveLibraryInDocument(kit.id, 'down')).toBe(true)
		expect(source.canMoveLibraryInDocument(notes.id, 'down')).toBe(false)
		// Nowhere to go is nothing to do.
		await source.moveLibraryInDocument(kit.id, 'up')
		expect(added()).toEqual(['Kit', 'Icons', 'Notes'])

		await source.moveLibraryInDocument(notes.id, 'up')
		expect(added()).toEqual(['Kit', 'Notes', 'Icons'])
		await source.moveLibraryInDocument(kit.id, 'down')
		expect(added()).toEqual(['Notes', 'Kit', 'Icons'])
		expect(source.canMoveLibraryInDocument(notes.id, 'up')).toBe(false)

		// One added since goes after the ordered ones.
		const late = await libraries.createLibrary('Late', { ownerId: 'acme' })
		await source.addLibraryToDocument(late.id)
		expect(added()).toEqual(['Notes', 'Kit', 'Icons', 'Late'])
		await source.moveLibraryInDocument(late.id, 'up')
		expect(added()).toEqual(['Notes', 'Kit', 'Late', 'Icons'])

		backend.readOnlyFiles.add('file-a')
		expect(source.can('update-document-libraries', asked(kit))).toBe(false)
		await expect(source.moveLibraryInDocument(kit.id, 'down')).rejects.toThrow(
			LibraryPermissionError
		)
	})

	it("never moves the user's default, even once it's added to the file", async () => {
		const { backend, libraries, source } = setUp()
		libraries.ensureDefaultLibrary()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		const icons = await libraries.createLibrary('Icons', { ownerId: 'acme' })
		const [mine] = source.getLibraries()
		backend.fileLibraries.set(
			[kit, mine, icons].map((library, i) => ({
				fileId: 'file-a',
				libraryId: rowId(library),
				addedBy: 'x',
				addedAt: 0,
				sortIndex: getIndices(3)[i],
			}))
		)
		expect(source.canMoveLibraryInDocument(mine.id, 'up')).toBe(false)
		expect(source.canMoveLibraryInDocument(mine.id, 'down')).toBe(false)
		await source.moveLibraryInDocument(icons.id, 'up')
		expect(names(source.getLibraries()).filter((name) => name !== 'My stash')).toEqual([
			'Icons',
			'Kit',
		])
		expect(source.canMoveLibraryInDocument(icons.id, 'up')).toBe(false)
	})

	it('offers removing a library as deleting it only while it has no items', async () => {
		const { backend, libraries, source } = setUp()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		await source.addLibraryToDocument(kit.id)
		await vi.waitFor(() => expect(source.removeDeletesLibrary(kit.id)).toBe(true))

		addStoredItem(backend, kit)
		await vi.waitFor(() => expect(source.removeDeletesLibrary(kit.id)).toBe(false))
	})

	it("offers only the file's workspace, for adding libraries and new ones", async () => {
		const { backend, libraries, source } = setUp({ workspaces: ['acme', 'beta'] })
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		const mine = await libraries.createLibrary('Mine')
		const beta = await libraries.createLibrary('Beta kit', { ownerId: 'beta' })
		expect(source.getNewLibraryOwnerIds()).toEqual(['acme'])
		expect(source.getDefaultOwnerId()).toBe('acme')
		expect(names(source.getAvailableLibraries())).toEqual(['Kit'])
		await expect(source.addLibraryToDocument(mine.id)).rejects.toThrow(LibraryPermissionError)
		await expect(source.addLibraryToDocument(beta.id)).rejects.toThrow(LibraryPermissionError)

		backend.fileWorkspaces.set(new Map([['file-a', 'user_me']]))
		expect(source.getNewLibraryOwnerIds()).toEqual(['user_me'])
		expect(names(source.getAvailableLibraries())).toEqual(['Mine'])
		expect(source.can('update-document-libraries', asked(mine))).toBe(true)
		await expect(source.addLibraryToDocument(kit.id)).rejects.toThrow(LibraryPermissionError)
	})

	it('adds libraries to the file and removes them again', async () => {
		const { backend, libraries, source } = setUp()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		addStoredItem(backend, kit)
		expect(source.can('update-document-libraries', asked(kit))).toBe(true)
		expect(source.getLibraryPlacement(kit.id)).toBeUndefined()
		await source.addLibraryToDocument(kit.id)
		expect(names(source.getLibraries())).toEqual(['Kit'])
		expect(source.getLibraryPlacement(kit.id)).toBe('added')
		expect(source.getAvailableLibraries()).toEqual([])
		await source.removeLibraryFromDocument(kit.id)
		expect(source.getLibraries()).toEqual([])
		expect(names(source.getAvailableLibraries())).toEqual(['Kit'])
	})

	it('deletes an empty library instead of removing it from the file', async () => {
		const { backend, libraries, source } = setUp()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		await source.addLibraryToDocument(kit.id)
		expect(source.deletesOnRemove(kit.id)).toBe(true)
		await source.removeLibraryFromDocument(kit.id)
		expect(source.getLibraries()).toEqual([])
		expect(source.getAvailableLibraries()).toEqual([])
		expect(backend.rows.get()).toEqual([])
		expect(backend.fileLibraries.get()).toEqual([])
	})

	it('deletes an unchanged pack copy instead of removing it, once no other file shows it', async () => {
		const { backend, libraries, source } = setUp()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme', meta: { packId: 'math' } })
		addStoredItem(backend, kit)
		await source.addLibraryToDocument(kit.id)
		const elsewhere = {
			fileId: 'file-b',
			libraryId: rowId(kit),
			addedBy: 'user_me',
			addedAt: 0,
			sortIndex: null,
		}
		backend.fileLibraries.update((all) => [...all, elsewhere])
		expect(source.deletesOnRemove(kit.id)).toBe(false)

		backend.fileLibraries.update((all) => all.filter((fl) => fl !== elsewhere))
		expect(source.deletesOnRemove(kit.id)).toBe(true)
		expect(source.removeDeletesLibrary(kit.id)).toBe(false)
		await source.removeLibraryFromDocument(kit.id)
		expect(backend.rows.get()).toEqual([])
	})
	it('removes a changed pack copy from the file and keeps it', async () => {
		const { backend, libraries, source } = setUp()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme', meta: { packId: 'math' } })
		addStoredItem(backend, kit)
		await source.addLibraryToDocument(kit.id)
		await libraries.renameLibrary(kit.id, 'My kit')
		expect(backend.rows.get()[0].meta).toEqual({})
		expect(source.deletesOnRemove(kit.id)).toBe(false)
		await source.removeLibraryFromDocument(kit.id)
		expect(names(source.getAvailableLibraries())).toEqual(['My kit'])
	})

	it("removes an empty library it can't delete, or before the libraries have synced", async () => {
		const { backend, libraries, source } = setUp()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		await source.addLibraryToDocument(kit.id)
		backend.librariesLoaded.set(false)
		expect(source.deletesOnRemove(kit.id)).toBe(false)
		await source.removeLibraryFromDocument(kit.id)
		expect(names(source.getAvailableLibraries())).toEqual(['Kit'])

		backend.librariesLoaded.set(true)
		backend.otherRows.set([
			{
				id: 'theirs',
				name: 'Their kit',
				owningGroupId: 'elsewhere',
				meta: {},
				isDefault: false,
				createdBy: 'someone',
				createdAt: 0,
				updatedAt: 0,
				items: [],
			},
		])
		backend.fileLibraries.set([
			{ fileId: 'file-a', libraryId: 'theirs', addedBy: 'someone', addedAt: 0, sortIndex: null },
		])
		const theirs = LibraryRecordType.createId('theirs')
		expect(source.deletesOnRemove(theirs)).toBe(false)
		await source.removeLibraryFromDocument(theirs)
		expect(backend.fileLibraries.get()).toEqual([])
		expect(backend.otherRows.get()).toHaveLength(1)
	})

	it("doesn't remove the user's default", async () => {
		const { libraries, source } = setUp()
		libraries.ensureDefaultLibrary()
		const [mine] = source.getLibraries()
		expect(source.deletesOnRemove(mine.id)).toBe(false)
		expect(source.getLibraryPlacement(mine.id)).toBe('default')
		await expect(source.removeLibraryFromDocument(mine.id)).rejects.toThrow(LibraryPermissionError)
	})

	it("creates a library in the file's workspace, and adds it to the file", async () => {
		const { backend, source } = setUp()
		const kit = await source.createLibrary('Kit')
		expect(kit.ownerId).toBe('acme')
		expect(source.getLibraries()).toEqual([kit])
		expect(source.getLibraryPlacement(kit.id)).toBe('added')
		expect(backend.fileLibraries.get()).toMatchObject([{ fileId: 'file-a', libraryId: rowId(kit) }])
	})

	it('shows a copy while it is copied, and adds it once its row arrives', async () => {
		const { backend, libraries, source } = setUp()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		const rows = backend.holdWorkerRows()
		const copying = source.copyLibrary(kit.id, 'user_me')
		await vi.waitFor(() => expect(names(source.getLibraries())).toEqual(['Kit']))
		expect(backend.fileLibraries.get()).toEqual([])
		rows.release()
		const copy = await copying
		expect(source.getLibraries()).toMatchObject([{ id: copy.id, ownerId: 'user_me' }])
		expect(backend.fileLibraries.get()).toMatchObject([{ libraryId: rowId(copy) }])
	})

	it("lets someone who can't edit the file use its libraries, but not add, remove or create", async () => {
		const { backend, libraries, source } = setUp()
		const kit = await libraries.createLibrary('Kit', { ownerId: 'acme' })
		const other = await libraries.createLibrary('Other', { ownerId: 'acme' })
		await source.addLibraryToDocument(kit.id)
		backend.readOnlyFiles.add('file-a')
		expect(source.can('create-library-items', { items: [{ libraryId: kit.id }] })).toBe(true)
		expect(source.can('update-document-libraries', asked(kit, other))).toBe(false)
		expect(source.can('create-libraries')).toBe(false)
		await expect(source.removeLibraryFromDocument(kit.id)).rejects.toThrow(LibraryPermissionError)
		await expect(source.addLibraryToDocument(other.id)).rejects.toThrow(LibraryPermissionError)
		await expect(source.createLibrary('New')).rejects.toThrow(LibraryPermissionError)
	})

	it("shows a library from a workspace the user isn't in, with its items, read-only", () => {
		const { backend, source } = setUp()
		backend.otherRows.set([
			{
				id: 'theirs',
				name: 'Their kit',
				owningGroupId: 'elsewhere',
				meta: {},
				isDefault: false,
				createdBy: 'someone',
				createdAt: 0,
				updatedAt: 0,
				items: [
					{
						id: 'star',
						libraryId: 'theirs',
						index: 'a1',
						name: 'Star',
						thumbnail: 'https://content.test/star.png',
						createdBy: 'someone',
						createdAt: 0,
						updatedAt: 0,
						meta: {},
					},
				],
			},
		])
		backend.fileLibraries.set([
			{ fileId: 'file-a', libraryId: 'theirs', addedBy: 'someone', addedAt: 0, sortIndex: null },
		])
		const theirs = LibraryRecordType.createId('theirs')
		expect(source.getLibraries()).toMatchObject([{ id: theirs, ownerId: 'elsewhere' }])
		expect(source.getLibraryPlacement(theirs)).toBe('added')
		expect(source.getItemCount(theirs)).toBe(1)
		expect(source.getPreviewItems(theirs, 4)).toMatchObject([{ name: 'Star' }])
		expect(source.isLoadingItems(theirs)).toBe(true)
		expect(source.getItems(theirs)).toEqual([])
		source.loadItems(theirs)
		expect(source.getItems(theirs)).toMatchObject([
			{ name: 'Star', thumbnail: 'https://content.test/star.png' },
		])
		const [library] = source.getLibraries()
		expect(source.can('create-library-items', { items: [{ libraryId: theirs }] })).toBe(false)
		expect(source.can('update-libraries', asked(library))).toBe(false)
		expect(source.can('delete-libraries', asked(library))).toBe(false)
		expect(source.can('update-document-libraries', asked(library))).toBe(true)
	})
})
