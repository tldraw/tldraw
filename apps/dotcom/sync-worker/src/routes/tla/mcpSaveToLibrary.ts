import { TLShapeId } from '@tldraw/tlschema'
import { uniqueId } from '@tldraw/utils'
import { MAX_LIBRARY_ITEM_CONTENT_BYTES } from '../../libraryStorage'
import { MAX_LIBRARY_ITEM_THUMBNAIL_BYTES } from '../../libraryThumbnails'
import { Environment } from '../../types'
import { base64ToArrayBuffer } from '../../utils/base64'
import { getRoomDurableObject } from '../../utils/durableObjects'
import { LIBRARY_NOT_FOUND_MESSAGE } from './boardTools'
import { isItemContent, NewLibraryItem, storeLibraryItems } from './libraryItems'
import { exportForLibraryInOpenTab, TabRenderContext } from './mcpTabRender'

type SavedContent =
	| {
			ok: true
			content: unknown
			thumbnail: { light: File; dark: File } | null
			/** Only from the stored board: a tab's export settles cut bindings as a copy does. */
			droppedBindings?: number
	  }
	| { ok: false; message: string; reason: string }

/**
 * The item's content and thumbnails: from the open tab, which draws them as the libraries panel
 * does, or, when no tab can, from the stored board, without thumbnails. The stored copy is the
 * server's, so it is never behind a tab.
 */
export async function getContentToSave(
	env: Environment,
	boardId: string,
	userId: string,
	shapeIds: string[],
	context: TabRenderContext
): Promise<SavedContent> {
	const exported = await exportForLibraryInOpenTab(env, boardId, userId, shapeIds, context)
	if (exported.ok) {
		const { content, thumbnail } = exported.value
		return { ok: true, content, thumbnail: toThumbnailFiles(thumbnail) }
	}

	const read = await getRoomDurableObject(env, boardId).readMcpLibraryContent({
		fileId: boardId,
		userId,
		shapeIds: shapeIds as TLShapeId[],
	})
	if (read.ok) {
		return {
			ok: true,
			content: { formatVersion: 1, content: read.content },
			thumbnail: null,
			droppedBindings: read.droppedBindings,
		}
	}
	switch (read.reason) {
		case 'shapes_missing':
			return {
				ok: false,
				message: `No shapes on this board have the ids ${read.missing.map((id) => id.replace(/^shape:/, '')).join(', ')}. Ids come from get_page_info or get_cluster_info.`,
				reason: 'shapes_missing',
			}
		case 'mixed_pages':
			return {
				ok: false,
				message: 'The shapes are on different pages. Save the shapes from one page at a time.',
				reason: 'mixed_pages',
			}
		case 'board_empty':
			return { ok: false, message: 'This board has no shapes yet.', reason: 'board_empty' }
		case 'not_found':
			return { ok: false, message: 'This board could not be found.', reason: 'board_not_found' }
	}
}

// A thumbnail too big to store is left out rather than failing the save: the panel draws its own.
function toThumbnailFiles({ light, dark }: { light: string; dark: string }) {
	const files = [light, dark].map(
		(base64) => new File([base64ToArrayBuffer(base64)], 'thumbnail.png', { type: 'image/png' })
	)
	if (files.some((file) => file.size > MAX_LIBRARY_ITEM_THUMBNAIL_BYTES)) return null
	return { light: files[0], dark: files[1] }
}

const TOO_LARGE = {
	ok: false,
	message: 'These shapes are too large to save as one item. Save fewer of them.',
	reason: 'content_too_large',
} as const

/** Stores the item as the libraries panel's save does, answering in words for the model. */
export async function saveLibraryItem(
	env: Environment,
	userId: string,
	libraryId: string,
	name: string | null,
	saved: Extract<SavedContent, { ok: true }>
): Promise<{ ok: true; itemId: string } | { ok: false; message: string; reason: string }> {
	const contentBytes = new TextEncoder().encode(JSON.stringify(saved.content)).byteLength
	if (contentBytes > MAX_LIBRARY_ITEM_CONTENT_BYTES) return TOO_LARGE
	if (!isItemContent(saved.content)) {
		return {
			ok: false,
			message: 'The tab sent content that is not a library item.',
			reason: 'invalid_content',
		}
	}
	const item: NewLibraryItem = {
		id: uniqueId(),
		name,
		content: saved.content,
		thumbnail: saved.thumbnail?.light ?? null,
		darkThumbnail: saved.thumbnail?.dark ?? null,
		meta: {},
	}
	const stored = await storeLibraryItems(env, userId, libraryId, [item], { fillsPackCopy: false })
	if (stored.ok) return { ok: true, itemId: item.id }
	switch (stored.reason) {
		case 'not_found':
			return { ok: false, message: LIBRARY_NOT_FOUND_MESSAGE, reason: 'library_not_found' }
		case 'forbidden':
			return {
				ok: false,
				message: 'This account can use the library but not add items to it.',
				reason: 'library_read_only',
			}
		case 'library_full':
			return {
				ok: false,
				message: 'The library is full. Save to another library.',
				reason: 'library_full',
			}
		case 'too_many_uploads':
			return {
				ok: false,
				message: 'These shapes use too many images to save as one item. Save fewer of them.',
				reason: 'too_many_images',
			}
		case 'id_taken':
			return { ok: false, message: 'The item could not be saved. Try again.', reason: 'id_taken' }
	}
}
