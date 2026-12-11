import type { Editor } from 'tldraw'
import { expect, it } from 'vitest'
import { CompositeLibrarySource } from '../lib/CompositeLibrarySource'
import { InMemoryLibrarySource } from '../lib/InMemoryLibrarySource'
import { getCopyOwners } from './copy-owners'

const me = { id: 'me', name: 'Personal' }
const team = { id: 'team', name: 'Team' }
const pack = { id: 'pack', name: 'Pack' }

// An editor whose host lets the user create libraries only for these owners.
const editorAllowing = (...ownerIds: string[]) =>
	({
		can: (_: string, data?: { libraries: { ownerId?: string }[] }) =>
			!data || data.libraries.every(({ ownerId }) => !!ownerId && ownerIds.includes(ownerId)),
	}) as unknown as Editor

const source = () => new InMemoryLibrarySource({ owners: [me, team, pack] })

it('offers the other owners the user may create a library for', () => {
	expect(getCopyOwners(editorAllowing('me', 'team'), source(), 'me')).toEqual([team])
	expect(getCopyOwners(editorAllowing('me', 'team'), source(), 'pack')).toEqual([me, team])
})

it('offers nothing when the user may create a library for no other owner', () => {
	expect(getCopyOwners(editorAllowing('me'), source(), 'me')).toEqual([])
	expect(getCopyOwners(editorAllowing('me'), new InMemoryLibrarySource(), undefined)).toEqual([])
})

it('offers an owner two parts of a composite name once', () => {
	const composite = new CompositeLibrarySource({
		parts: [
			{ owner: me, source: new InMemoryLibrarySource({ id: 'mine' }) },
			{ owner: team, source: new InMemoryLibrarySource({ id: 'team' }) },
			{ source: new InMemoryLibrarySource({ owners: [{ id: 'team', name: 'Generated' }] }) },
		],
	})
	expect(getCopyOwners(editorAllowing('me', 'team'), composite, 'me')).toEqual([team])
})
