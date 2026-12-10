import type { Editor } from 'tldraw'
import { expect, it } from 'vitest'
import { InMemoryLibrarySource } from '../lib/InMemoryLibrarySource'
import type { LibrarySource } from '../lib/LibrarySource'
import { canCreateNewLibrary, createNewLibrary, getNewLibraryOwners } from './new-library'

// What the editor answers once the libraries UI has registered the source with it.
const editorFor = (source: LibrarySource) =>
	({ can: (permission: any, data: any) => source.can(permission, data) }) as unknown as Editor

const owners = [
	{ id: 'pack', name: 'Pack' },
	{ id: 'me', name: 'Personal' },
]

const sourceDefaultingTo = (defaultOwnerId: string) =>
	new InMemoryLibrarySource({
		owners,
		defaultOwnerId,
		can: (_, target) => typeof target !== 'object' || target.ownerId === 'me',
	})

it('asks about the default owner when the source has one', () => {
	expect(canCreateNewLibrary(editorFor(sourceDefaultingTo('me')), sourceDefaultingTo('me'))).toBe(
		true
	)
	expect(
		canCreateNewLibrary(editorFor(sourceDefaultingTo('pack')), sourceDefaultingTo('pack'))
	).toBe(false)
})

it('asks about the source as a whole when it has no default owner', () => {
	const open = new InMemoryLibrarySource()
	const closed = new InMemoryLibrarySource({ can: () => false })
	expect(canCreateNewLibrary(editorFor(open), open)).toBe(true)
	expect(canCreateNewLibrary(editorFor(closed), closed)).toBe(false)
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
		can: (_, target) => typeof target !== 'object' || target.ownerId !== 'pack',
	})
	expect(getNewLibraryOwners(editorFor(source), source).map((o) => o.id)).toEqual(['me', 'team'])
	const offering = Object.assign(source, { getNewLibraryOwnerIds: () => ['team', 'pack', 'gone'] })
	expect(getNewLibraryOwners(editorFor(offering), offering).map((o) => o.id)).toEqual(['team'])
	const empty = new InMemoryLibrarySource()
	expect(getNewLibraryOwners(editorFor(empty), empty)).toEqual([])
})
