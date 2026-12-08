import {
	LibraryItemRecordType,
	LibraryNotFoundError,
	parseLibraryItemContent,
	type TLLibraryItemContent,
	type TLLibraryItemId,
} from '@tldraw/libraries'
import type { TLContent } from 'tldraw'
import { LibraryItemUnavailableError } from './ops'

/** Loads a library item's stored content, checking the user can read it, as the libraries panel does. */
export interface LibraryItemContentLoader {
	getItemContent(itemId: TLLibraryItemId): Promise<TLLibraryItemContent>
}

/**
 * The content of the items a batch inserts, by item id. An item that can't be found is left out, and
 * one that can't be loaded or doesn't parse is kept as its error: either fails only the ops that
 * insert it.
 */
export async function loadLibraryItems(libraries: LibraryItemContentLoader, ids: string[]) {
	const items = new Map<string, TLContent | Error>()
	await Promise.all(
		ids.map(async (id) => {
			let stored
			try {
				stored = await libraries.getItemContent(LibraryItemRecordType.createId(id))
			} catch (error) {
				if (!(error instanceof LibraryNotFoundError))
					items.set(id, new LibraryItemUnavailableError())
				return
			}
			try {
				items.set(id, parseLibraryItemContent(stored).content)
			} catch (error) {
				items.set(id, error instanceof Error ? error : new Error(String(error)))
			}
		})
	)
	return items
}
