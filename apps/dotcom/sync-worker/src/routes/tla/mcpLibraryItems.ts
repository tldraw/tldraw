import { isRole } from '@tldraw/dotcom-shared'
import { getLibraryItemAccess, isClientPickedId, runStorageTasks } from '../../libraryStorage'
import { createPostgresConnectionPool } from '../../postgres'
import { Environment } from '../../types'
import { canUseLibraries } from '../../utils/featureFlags'

// What one apply_ops call may carry to the tab in item content, all items together. The batch goes
// to the tab in one message, which must stay well inside what a WebSocket message can carry.
const MAX_INSERTED_CONTENT_BYTES = 8_000_000

const MAX_INSERTED_ITEMS = 20

/** The item ids of a batch's insert ops, read leniently: the tab validates the ops themselves. */
export function getInsertedItemIds(ops: unknown[]): string[] {
	const ids = new Set<string>()
	for (const op of ops) {
		if (!op || typeof op !== 'object') continue
		const { op: kind, item } = op as { op?: unknown; item?: unknown }
		if (kind === 'insert' && isClientPickedId(item)) ids.add(item)
	}
	return [...ids]
}

/**
 * The stored content of each item the caller can read, as the content route decides it: a member
 * of the item's workspace, or the item's library is added to a board they can open. Items they
 * can't read are left out, so their insert ops fail in the tab and the rest of the batch runs.
 */
export async function loadInsertedLibraryItems(
	env: Environment,
	userId: string,
	itemIds: string[]
): Promise<{ ok: true; items: Record<string, unknown> } | { ok: false; message: string }> {
	if (itemIds.length === 0) return { ok: true, items: {} }
	if (itemIds.length > MAX_INSERTED_ITEMS) {
		return {
			ok: false,
			message: `A batch can insert at most ${MAX_INSERTED_ITEMS} different library items; split the work across calls`,
		}
	}
	if (!(await canUseLibraries(env, userId))) return { ok: true, items: {} }

	const db = createPostgresConnectionPool(env, 'sync-worker/loadInsertedLibraryItems')
	let readable: { id: string; contentKey: string }[]
	try {
		const accesses = await Promise.all(itemIds.map((id) => getLibraryItemAccess(db, userId, id)))
		readable = accesses
			.filter((access) => !!access && (isRole(access.role) || access.isOnAccessibleFile))
			.map((access) => ({ id: access!.item.id, contentKey: access!.item.contentKey }))
	} finally {
		await db.destroy()
	}

	const contents = await runStorageTasks(
		readable.map(({ id, contentKey }) => async () => {
			const object = await env.ROOMS.get(contentKey)
			return object ? { id, text: await object.text() } : null
		})
	)
	let bytes = 0
	const items: Record<string, unknown> = {}
	for (const content of contents) {
		if (!content) continue
		bytes += content.text.length
		if (bytes > MAX_INSERTED_CONTENT_BYTES) {
			return {
				ok: false,
				message:
					'The library items in this batch are too large to insert together; split the work across calls',
			}
		}
		// Unreadable content is still sent, so the tab fails that insert as unreadable, not as missing.
		items[content.id] = parseJsonOrNull(content.text)
	}
	return { ok: true, items }
}

function parseJsonOrNull(text: string): unknown {
	try {
		return JSON.parse(text)
	} catch {
		return null
	}
}
