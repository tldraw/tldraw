import { zeroKysely } from '@rocicorp/zero/server/adapters/kysely'
import { DB, ZErrorCode, can, schema } from '@tldraw/dotcom-shared'
import { uniqueId } from '@tldraw/utils'
import { Kysely } from 'kysely'
import { createPostgresConnectionPool } from '../../postgres'
import { Environment } from '../../types'
import { isFeatureFlagEnabledForUser } from '../../utils/featureFlags'
import { createMcpMutators } from '../../utils/tla/mcpMutators'
import { CreatableWorkspace, ToolResult, resolveCreatableWorkspace, toolError } from './boardTools'
import { getWorkspaceMemberships } from './listWorkspaces'

// The database half of create_library. The model-facing half lives in boardTools.ts.

export type CreateLibraryOutcome =
	| { ok: true; libraryId: string; workspace: CreatableWorkspace }
	| {
			ok: false
			reason: 'workspace_not_found' | 'workspace_ambiguous' | 'workspace_full' | 'board_read_only'
			result: ToolResult
	  }

// Thrown rather than returned so the transaction rolls back the library it already created.
class Refusal extends Error {
	constructor(readonly outcome: Extract<CreateLibraryOutcome, { ok: false }>) {
		super(outcome.reason)
	}
}

export async function createLibraryForUser(
	env: Environment,
	userId: string,
	{ name, workspace, boardId }: { name: string; workspace: string | null; boardId: string | null }
): Promise<CreateLibraryOutcome> {
	const db = createPostgresConnectionPool(env, 'sync-worker/createLibraryForUser')
	try {
		return await zeroKysely(schema, db).transaction(async (tx): Promise<CreateLibraryOutcome> => {
			const trx = tx.dbTransaction.wrappedTransaction
			const resolved = resolveCreatableWorkspace(
				await getLibraryWorkspaces(trx, userId),
				workspace,
				'libraries'
			)
			if (!resolved.ok) return resolved

			// The same mutator the panel pushes, so the role check, the flag and the workspace's
			// library cap can't drift from a library made on tldraw.com.
			const libraryId = uniqueId()
			const mutators = createMcpMutators(userId, {
				isFeatureEnabled: (flag) =>
					isFeatureFlagEnabledForUser(env, flag, userId, { staleOnError: false }),
			})
			try {
				await mutators.library.create(tx, {
					id: libraryId,
					name,
					owningGroupId: resolved.workspace.id,
				})
			} catch (error) {
				if (error instanceof Error && error.message === ZErrorCode.max_libraries_reached) {
					throw new Refusal({
						ok: false,
						reason: 'workspace_full',
						result: toolError(
							`The workspace "${resolved.workspace.name}" has as many libraries as it can hold. Choose a different workspace.`
						),
					})
				}
				throw error
			}
			// In the same transaction, so a board the caller can't edit leaves no library behind.
			if (boardId) {
				try {
					await mutators.file_library.add(tx, { fileId: boardId, libraryId })
				} catch (error) {
					if (!(error instanceof Error && error.message === ZErrorCode.forbidden)) throw error
					throw new Refusal({
						ok: false,
						reason: 'board_read_only',
						result: toolError(
							'This account can view the board but not edit it, so a library cannot be added to it. Create the library without boardId, or use a board you can edit.'
						),
					})
				}
			}
			return { ok: true, libraryId, workspace: resolved.workspace }
		})
	} catch (error) {
		if (error instanceof Refusal) return error.outcome
		throw error
	} finally {
		await db.destroy()
	}
}

async function getLibraryWorkspaces(db: Kysely<DB>, userId: string): Promise<CreatableWorkspace[]> {
	return (await getWorkspaceMemberships(db, userId))
		.filter((row) => can(row.role, 'manageLibraries'))
		.map((row) => ({ id: row.id, name: row.name, personal: row.id === userId }))
		.sort((a, b) => Number(b.personal) - Number(a.personal) || a.name.localeCompare(b.name))
}
