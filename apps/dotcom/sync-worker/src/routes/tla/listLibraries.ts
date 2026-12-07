import { can, isRole } from '@tldraw/dotcom-shared'
import { getLibraryAccess } from '../../libraryStorage'
import { createPostgresConnectionPool } from '../../postgres'
import { Environment } from '../../types'
import { LibraryItemRow, LibraryRow } from './boardTools'
import { getWorkspaceMemberships } from './listWorkspaces'

// The database half of list_libraries and get_library_items. The model-facing half lives in
// boardTools.ts.

export async function listLibrariesForUser(
	env: Environment,
	userId: string
): Promise<LibraryRow[]> {
	const db = createPostgresConnectionPool(env, 'sync-worker/listLibrariesForUser')
	try {
		const workspaces = (await getWorkspaceMemberships(db, userId)).filter((row) =>
			can(row.role, 'accessFiles')
		)
		if (workspaces.length === 0) return []
		const names = new Map(workspaces.map((row) => [row.id, row.name]))
		const rows = await db
			.selectFrom('library')
			.select(['id', 'name', 'owningGroupId', 'isDefault', 'itemCount'])
			.where('owningGroupId', 'in', [...names.keys()])
			.orderBy('name')
			.execute()
		return rows.map((row) => ({
			...row,
			workspaceName: names.get(row.owningGroupId) ?? '',
			personal: row.owningGroupId === userId,
		}))
	} finally {
		await db.destroy()
	}
}

/**
 * A page of a library's items in their library order, after `afterIndex`. Null when the library
 * doesn't exist or the caller isn't a member of its workspace, which read the same way.
 */
export async function listLibraryItemsForUser(
	env: Environment,
	userId: string,
	libraryId: string,
	{ afterIndex, limit }: { afterIndex: string | null; limit: number }
): Promise<{ library: { id: string; name: string }; items: LibraryItemRow[] } | null> {
	const db = createPostgresConnectionPool(env, 'sync-worker/listLibraryItemsForUser')
	try {
		const access = await getLibraryAccess(db, userId, libraryId)
		if (!access || !isRole(access.role)) return null
		let query = db
			.selectFrom('library_item')
			.select(['id', 'name', 'index', 'thumbnail'])
			.where('libraryId', '=', libraryId)
			.orderBy('index')
			.limit(limit + 1)
		if (afterIndex !== null) query = query.where('index', '>', afterIndex)
		const items = await query.execute()
		return { library: { id: access.library.id, name: access.library.name }, items }
	} finally {
		await db.destroy()
	}
}
