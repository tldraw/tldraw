import { getIncrementedName } from '@tldraw/editor'
import type { TLLibrary } from '@tldraw/tlschema'
import { addItemsToLibrary } from './addItemsToLibrary'
import { fetchThumbnail } from './copyLibrary'
import type { LibraryPack } from './LibraryPack'
import type { LibrarySource, TLNewLibraryOptions } from './LibrarySource'
import { mapConcurrently } from './mapConcurrently'
import { whenItemsStored } from './whenItemsStored'

const FETCH_CONCURRENCY = 6

/**
 * Copies a pack into a source as an ordinary library the owner can change like any other, with
 * the pack's items, their thumbnails and their `meta`. The copy takes the pack's name, numbered if
 * the source already has a library by that name. The copy's `meta` records the pack's `packId` and
 * `packVersion`, alongside any `meta` passed in. The items' thumbnails are fetched a few at a time
 * before the copy is created, and the items then added together (see `addItemsToLibrary`), so the
 * copy isn't listed empty while they download. Resolves once the copy is listed, while the source
 * may go on saving its items. If an item can't be added, or saving fails, the partial copy is
 * deleted, and the error rethrown or, once resolved, reported by the source.
 * @public
 */
export async function copyPack(
	source: LibrarySource,
	pack: LibraryPack,
	options: TLNewLibraryOptions = {}
): Promise<TLLibrary> {
	const newItems = await mapConcurrently(pack.items, FETCH_CONCURRENCY, async (item) => {
		const thumbnail =
			item.thumbnail === undefined ? undefined : await fetchThumbnail(item.thumbnail)
		return {
			...(item.name === undefined ? {} : { name: item.name }),
			content: item.content,
			...(thumbnail === undefined ? {} : { thumbnail }),
			...(item.meta === undefined ? {} : { meta: item.meta }),
		}
	})
	const name = getIncrementedName(
		pack.name,
		source.getLibraries().map((library) => library.name)
	)
	const copy = await source.createLibrary(name, {
		...options,
		meta: { ...options.meta, packId: pack.id, packVersion: pack.version },
	})
	const deleteCopy = () => source.deleteLibrary(copy.id).catch(() => {})
	try {
		const added = await addItemsToLibrary(source, copy.id, newItems)
		whenItemsStored(added.map((item) => item.id)).catch(deleteCopy)
	} catch (error) {
		await deleteCopy()
		throw error
	}
	return copy
}
