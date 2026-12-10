import type { Editor } from 'tldraw'
import { expect, it } from 'vitest'
import { CompositeLibrarySource } from '../lib/CompositeLibrarySource'
import { InMemoryLibrarySource } from '../lib/InMemoryLibrarySource'
import type { LibrarySource } from '../lib/LibrarySource'
import { getCopyOwners } from './copy-owners'

// What the editor answers once the libraries UI has registered the source with it.
const editorFor = (source: LibrarySource) =>
	({ can: (permission: any, data: any) => source.can(permission, data) }) as unknown as Editor

const copyOwners = (source: LibrarySource, ownerId: string | undefined) =>
	getCopyOwners(editorFor(source), source, ownerId)

const me = { id: 'me', name: 'Personal' }
const team = { id: 'team', name: 'Team' }
const pack = { id: 'pack', name: 'Pack' }

const sourceAllowing = (...ownerIds: string[]) =>
	new InMemoryLibrarySource({
		owners: [me, team, pack],
		can: (_, target) => typeof target === 'object' && ownerIds.includes(target.ownerId),
	})

it('offers the other owners that allow creating a library', () => {
	expect(copyOwners(sourceAllowing('me', 'team'), 'me')).toEqual([team])
	expect(copyOwners(sourceAllowing('me', 'team'), 'pack')).toEqual([me, team])
})

it('offers nothing when no other owner allows creating a library', () => {
	expect(copyOwners(sourceAllowing('me'), 'me')).toEqual([])
	expect(copyOwners(new InMemoryLibrarySource(), undefined)).toEqual([])
})

it('offers an owner two parts of a composite name once, as its writable first part allows', () => {
	const team = new InMemoryLibrarySource({ id: 'team' })
	const generated = new InMemoryLibrarySource({
		owners: [{ id: 'team', name: 'Generated' }],
		can: () => false,
	})
	const source = new CompositeLibrarySource({
		parts: [
			{ owner: me, source: new InMemoryLibrarySource({ id: 'mine' }) },
			{ owner: { id: 'team', name: 'Team' }, source: team },
			{ source: generated },
		],
	})
	expect(copyOwners(source, 'me')).toEqual([{ id: 'team', name: 'Team' }])
})
