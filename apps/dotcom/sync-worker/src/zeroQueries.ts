import { type AnyQuery, mustGetQuery, type ReadonlyJSONValue } from '@rocicorp/zero'
import { queries } from '@tldraw/dotcom-shared'

const LIBRARY_QUERIES: ReadonlySet<string> = new Set([
	'libraries',
	'libraryItems',
	'fileLibraries',
] satisfies (keyof typeof queries)[])

/**
 * The query zero-cache runs for a client's named query. With the `libraries` flag off for the
 * user, the library queries match nothing, as the routes and mutators refuse them: empty rather
 * than an error, which would break the client's connection.
 */
export function getQueryForUser(
	name: string,
	args: ReadonlyJSONValue | undefined,
	userId: string,
	{ canUseLibraries }: { canUseLibraries: boolean }
): AnyQuery {
	const query: AnyQuery = mustGetQuery(queries, name).fn({ args, ctx: { userId } })
	// An `or` of nothing is false.
	if (!canUseLibraries && LIBRARY_QUERIES.has(name)) return query.where(({ or }) => or())
	return query
}
