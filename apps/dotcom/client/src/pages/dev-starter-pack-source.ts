import {
	InMemoryLibrarySource,
	LibraryItemRecordType,
	LibraryRecordType,
	type LibraryPack,
	type TLLibraryItemContent,
	type TLLibraryItemId,
} from '@tldraw/libraries'
import { useEffect, useState } from 'react'
import { getIndices } from 'tldraw'
import { loadStarterPack } from '../tla/components/TlaLibraries/starterPacks'

const PACK_IDS = ['wireframing', 'architecture']

function packsSource(id: string, packs: LibraryPack[], inDocument: number | undefined) {
	const libraries = packs.map((pack) => LibraryRecordType.create({ name: pack.name }))
	const entries = packs.flatMap((pack, i) => {
		const indexes = getIndices(pack.items.length)
		return pack.items.map((item, index) => ({
			record: LibraryItemRecordType.create({
				libraryId: libraries[i].id,
				index: indexes[index],
				name: item.name,
				thumbnail: item.thumbnail,
			}),
			content: item.content,
		}))
	})
	const contents: Record<TLLibraryItemId, TLLibraryItemContent> = Object.fromEntries(
		entries.map(({ record, content }) => [record.id, content])
	)
	return new InMemoryLibrarySource({
		id,
		initial: { libraries, items: entries.map(({ record }) => record), contents },
		shownInDocument:
			inDocument === undefined
				? undefined
				: libraries
						.slice(0, inDocument)
						.map((library) => ({ libraryId: library.id, placement: 'document' as const })),
	})
}

/**
 * The wireframing and architecture starter packs, as an in-memory library source. With
 * `inDocument`, only that many start in the document and the rest are left to browse.
 */
export function useStarterPackSource(id: string, inDocument?: number) {
	const [source, setSource] = useState<InMemoryLibrarySource>()
	useEffect(() => {
		let cancelled = false
		let next: InMemoryLibrarySource | undefined
		Promise.all(PACK_IDS.map(loadStarterPack)).then(
			(packs) => {
				if (cancelled) return
				next = packsSource(id, packs, inDocument)
				setSource(next)
			},
			(error) => console.error("Couldn't load the starter packs", error)
		)
		return () => {
			cancelled = true
			if (next) next.dispose()
		}
	}, [id, inDocument])
	return source
}
