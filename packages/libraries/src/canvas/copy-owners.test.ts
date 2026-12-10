import type { Editor } from 'tldraw'
import { expect, it } from 'vitest'
import { CompositeLibrarySource } from '../lib/CompositeLibrarySource'
import { InMemoryLibrarySource } from '../lib/InMemoryLibrarySource'
import { getCopyOwners } from './copy-owners'

// An editor with no permission handlers allows everything.
const editor = { can: () => true } as unknown as Editor

const me = { id: 'me', name: 'Personal' }
const team = { id: 'team', name: 'Team' }
const pack = { id: 'pack', name: 'Pack' }

const sourceAllowing = (...ownerIds: string[]) =>
	new InMemoryLibrarySource({
		owners: [me, team, pack],
		can: (_, target) => typeof target === 'object' && ownerIds.includes(target.ownerId),
	})

it('offers the other owners that allow creating a library', () => {
	expect(getCopyOwners(editor, sourceAllowing('me', 'team'), 'me')).toEqual([team])
	expect(getCopyOwners(editor, sourceAllowing('me', 'team'), 'pack')).toEqual([me, team])
})

it('offers nothing when no other owner allows creating a library', () => {
	expect(getCopyOwners(editor, sourceAllowing('me'), 'me')).toEqual([])
	expect(getCopyOwners(editor, new InMemoryLibrarySource(), undefined)).toEqual([])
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
	expect(getCopyOwners(editor, source, 'me')).toEqual([{ id: 'team', name: 'Team' }])
})
