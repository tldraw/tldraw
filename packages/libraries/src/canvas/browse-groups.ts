import type { TLLibrary } from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import type { LibraryBrowseEntry, LibraryBrowseGroup } from './browse-libraries-dialog'
import { getDefaultOwnerId } from './new-library'

export interface BrowseOwnerGroup {
	/** Undefined for libraries without a known owner. */
	ownerId?: string
	ownerName?: string
	/** By name. */
	libraries: TLLibrary[]
}

/**
 * A library listed in Browse: the source's own, or a host's entry. A host's entry added as one of
 * the source's libraries is listed as that library, with the entry's id.
 */
export type BrowseListedLibrary =
	| { kind: 'source'; library: TLLibrary; entryId?: string }
	| { kind: 'host'; entry: LibraryBrowseEntry }

/** One of the host's groups, as Browse lists it. */
export interface BrowseHostGroup {
	id: string
	label: string
	libraries: BrowseListedLibrary[]
}

export interface BrowseSections {
	/**
	 * The source's libraries, added to the document or available to add, a group per owner. The
	 * default owner's group is listed even with none, to say so.
	 */
	owners: BrowseOwnerGroup[]
	/** The host's groups, with their entries whether added or not. */
	hosts: BrowseHostGroup[]
}

/**
 * The libraries to browse, each in the group it belongs to whether or not the document has it:
 * the source's libraries by owner, then the host's groups. Only top-level libraries are listed, as
 * only they are added. A host entry added as one of the source's libraries is listed once, in the
 * entry's place, as that library, so it has the library's own actions; one whose library the
 * source doesn't list is listed as the entry. The user's default isn't listed: it's shown in every
 * document, never added or removed, and neither are libraries housed in the document. The default
 * owner's group comes first, then the others in the owners' order, then libraries without a known
 * owner, each by name. Empty groups are left out, but for the default owner's, and so are the
 * source's libraries for a source without `getAvailableLibraries`.
 */
export function getBrowseSections(
	source: LibrarySource,
	hostGroups: LibraryBrowseGroup[] = []
): BrowseSections {
	const shown = source.getLibraries()
	const listedAsEntry = new Set(
		hostGroups.flatMap((group) => group.entries.map((entry) => entry.added && entry.libraryId))
	)
	const added = source.getAvailableLibraries
		? shown.filter(
				(library) =>
					library.parentId === undefined &&
					!listedAsEntry.has(library.id) &&
					isAddedToDocument(source, library.id)
			)
		: []
	return {
		owners: getOwnerGroups(source, added),
		hosts: hostGroups.flatMap((group) => {
			const libraries = group.entries.map((entry): BrowseListedLibrary => {
				const library = entry.added ? shown.find((l) => l.id === entry.libraryId) : undefined
				return library ? { kind: 'source', library, entryId: entry.id } : { kind: 'host', entry }
			})
			return libraries.length === 0 ? [] : [{ id: group.id, label: group.label, libraries }]
		}),
	}
}

function getOwnerGroups(source: LibrarySource, added: TLLibrary[]): BrowseOwnerGroup[] {
	if (!source.getAvailableLibraries) return []
	const owners = source.getLibraryOwners ? source.getLibraryOwners() : []
	const defaultOwnerId = getDefaultOwnerId(source) ?? owners[0]?.id
	const groups = new Map<string | undefined, BrowseOwnerGroup>()
	const ordered = [
		...owners.filter((owner) => owner.id === defaultOwnerId),
		...owners.filter((owner) => owner.id !== defaultOwnerId),
	]
	for (const owner of ordered) {
		groups.set(owner.id, { ownerId: owner.id, ownerName: owner.name, libraries: [] })
	}
	if (owners.length === 0) groups.set(undefined, { libraries: [] })
	for (const library of [...source.getAvailableLibraries(), ...added]) {
		if (library.parentId !== undefined) continue
		const key =
			library.ownerId !== undefined && groups.has(library.ownerId) ? library.ownerId : undefined
		let group = groups.get(key)
		if (!group) {
			group = { libraries: [] }
			groups.set(key, group)
		}
		group.libraries.push(library)
	}
	const [first] = groups.values()
	return [...groups.values()].flatMap((group) =>
		group.libraries.length === 0 && group !== first
			? []
			: [{ ...group, libraries: group.libraries.sort((a, b) => a.name.localeCompare(b.name)) }]
	)
}

/** Whether the document has the source's library added. */
export function isAddedToDocument(source: LibrarySource, libraryId: TLLibrary['id']) {
	return (
		source.getLibraryPlacement !== undefined && source.getLibraryPlacement(libraryId) === 'added'
	)
}

type Listed = BrowseListedLibrary & { key: string; slot: string }

const ownerSlot = (ownerId: string | undefined) => `owner:${ownerId ?? ''}`
const hostSlot = (groupId: string) => `host:${groupId}`

const keyOf = (listed: BrowseListedLibrary) =>
	listed.kind === 'source' ? `source:${listed.library.id}` : `host:${listed.entry.id}`

/** The key of the host's entry a library was added as, which it takes the place of. */
const entryKeyOf = (listed: BrowseListedLibrary) =>
	listed.kind === 'source' && listed.entryId !== undefined ? `host:${listed.entryId}` : undefined

/** Every library `sections` lists, in the order it lists them, with the group it's in. */
function listAll(sections: BrowseSections): Listed[] {
	const inSlot = (slot: string) => (listed: BrowseListedLibrary) => ({
		...listed,
		key: keyOf(listed),
		slot,
	})
	return [
		...sections.owners.flatMap((group) =>
			group.libraries.map((library) =>
				inSlot(ownerSlot(group.ownerId))({ kind: 'source', library })
			)
		),
		...sections.hosts.flatMap((group) => group.libraries.map(inSlot(hostSlot(group.id)))),
	]
}

/**
 * `next`, with each library where `shown` lists it and in the same order, so nothing moves while
 * Browse is open. A host's entry added as one of the source's libraries takes the entry's place,
 * and the entry takes the library's place again once the library is gone; a copy listed among the
 * owner's libraries for a moment before it's added doesn't stay there. Libraries `shown` doesn't
 * list go where `next` puts them, after those it does; ones `next` doesn't list are left out, and
 * so are groups left empty, but for those `next` lists empty.
 */
export function keepBrowsePlacement(
	shown: BrowseSections | undefined,
	next: BrowseSections
): BrowseSections {
	if (!shown) return next
	const shownListed = listAll(shown)
	const nextListed = listAll(next)
	const nextKeys = new Set(nextListed.map((listed) => listed.key))
	const shownAt = new Map<string, { i: number; slot: string }>()
	shownListed.forEach((listed, i) => {
		shownAt.set(listed.key, { i, slot: listed.slot })
		const entryKey = entryKeyOf(listed)
		if (entryKey !== undefined && !nextKeys.has(listed.key) && !shownAt.has(entryKey)) {
			shownAt.set(entryKey, { i, slot: listed.slot })
		}
	})
	// The entry's place first: a copy can be listed as available to add for a moment before it's
	// added, and would otherwise stay there.
	const placeOf = (listed: Listed) => {
		const entryKey = entryKeyOf(listed)
		const entryPlace = entryKey === undefined ? undefined : shownAt.get(entryKey)
		return entryPlace ?? shownAt.get(listed.key)
	}
	const placed = nextListed
		.map((listed, i) => {
			const place = placeOf(listed)
			return {
				...listed,
				slot: place ? place.slot : listed.slot,
				rank: place ? place.i : shownListed.length + i,
			}
		})
		.sort((a, b) => a.rank - b.rank)
	const inSlot = (slot: string) => placed.filter((listed) => listed.slot === slot)

	const ownerOrder = [...shown.owners, ...next.owners].map((group) => group.ownerId)
	const ownerGroups = [...next.owners, ...shown.owners]
		.filter((group, i, all) => all.findIndex((g) => g.ownerId === group.ownerId) === i)
		.sort((a, b) => ownerOrder.indexOf(a.ownerId) - ownerOrder.indexOf(b.ownerId))
	const hostOrder = [...shown.hosts, ...next.hosts].map((group) => group.id)
	const hostGroups = [...next.hosts, ...shown.hosts]
		.filter((group, i, all) => all.findIndex((g) => g.id === group.id) === i)
		.sort((a, b) => hostOrder.indexOf(a.id) - hostOrder.indexOf(b.id))
	const listedEmpty = new Set(
		next.owners.filter((group) => group.libraries.length === 0).map((group) => group.ownerId)
	)
	return {
		owners: ownerGroups.flatMap((group) => {
			const libraries = inSlot(ownerSlot(group.ownerId)).flatMap((listed) =>
				listed.kind === 'source' ? [listed.library] : []
			)
			return libraries.length === 0 && !listedEmpty.has(group.ownerId)
				? []
				: [{ ...group, libraries }]
		}),
		hosts: hostGroups.flatMap((group) => {
			const libraries = inSlot(hostSlot(group.id)).map(unslot)
			return libraries.length === 0 ? [] : [{ ...group, libraries }]
		}),
	}
}

const unslot = ({
	key: _key,
	slot: _slot,
	rank: _rank,
	...listed
}: Listed & { rank?: number }): BrowseListedLibrary => listed
