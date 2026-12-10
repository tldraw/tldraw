import type { Editor } from 'tldraw'
import { expect, it } from 'vitest'
import { InMemoryLibrarySource } from '../lib/InMemoryLibrarySource'
import { canCreateNewLibrary, createNewLibrary, getNewLibraryOwners } from './new-library'

// An editor with no permission handlers allows everything.
const editor = { can: () => true } as unknown as Editor

const owners = [
	{ id: 'pack', name: 'Pack' },
	{ id: 'me', name: 'Personal' },
]

// An editor whose host lets the user create libraries only for these owners.
const editorAllowing = (...ownerIds: string[]) =>
	({
		can: (_: string, data?: { libraries: { ownerId?: string }[] }) =>
			!data || data.libraries.every(({ ownerId }) => !!ownerId && ownerIds.includes(ownerId)),
	}) as unknown as Editor

const sourceDefaultingTo = (defaultOwnerId: string) =>
	new InMemoryLibrarySource({ owners, defaultOwnerId })

it('asks about the default owner when the source has one', () => {
	expect(canCreateNewLibrary(editorAllowing('me'), sourceDefaultingTo('me'))).toBe(true)
	expect(canCreateNewLibrary(editorAllowing('me'), sourceDefaultingTo('pack'))).toBe(false)
})

it('asks about the source as a whole when it has no default owner', () => {
	expect(canCreateNewLibrary(editor, new InMemoryLibrarySource())).toBe(true)
	expect(canCreateNewLibrary(editor, new InMemoryLibrarySource({ readOnly: true }))).toBe(false)
})

it('creates for the owner it is given rather than the default owner', async () => {
	const source = new InMemoryLibrarySource({ owners, defaultOwnerId: 'me' })
	expect((await createNewLibrary(source, 'Icons', 'pack')).ownerId).toBe('pack')
	expect((await createNewLibrary(source, 'Shapes')).ownerId).toBe('me')
})

it('offers the owners the user may create in, or only those the source offers', () => {
	const team = { id: 'team', name: 'Team' }
	const source = new InMemoryLibrarySource({
		owners: [...owners, team],
	})
	const host = editorAllowing('me', 'team')
	expect(getNewLibraryOwners(host, source).map((o) => o.id)).toEqual(['me', 'team'])
	const offering = Object.assign(source, { getNewLibraryOwnerIds: () => ['team', 'pack', 'gone'] })
	expect(getNewLibraryOwners(host, offering).map((o) => o.id)).toEqual(['team'])
	expect(getNewLibraryOwners(editor, new InMemoryLibrarySource())).toEqual([])
})
