import { handleQueryRequest } from '@rocicorp/zero/server'
import { schema } from '@tldraw/dotcom-shared'
import { describe, expect, it } from 'vitest'
import { getQueryForUser } from './zeroQueries'

const ME = 'user_aaaa11112222bbbb'

// The query zero-cache is told to run, as the /app/zero/query route answers it.
async function transformed(
	name: string,
	args: Record<string, string> | undefined,
	canUseLibraries: boolean
) {
	const response = await handleQueryRequest({
		handler: (queryName, queryArgs) =>
			getQueryForUser(queryName, queryArgs, ME, { canUseLibraries }),
		schema,
		body: ['transform', [{ id: 'q1', name, args: args === undefined ? [] : [args] }]],
		query: {},
		userID: ME,
	})
	const [result] = (response as any).queries
	expect(result.error).toBeUndefined()
	return result.ast
}

// How Zero writes a condition that is always false: an `or` of nothing.
const matchesNothing = { type: 'or', conditions: [] }

describe('getQueryForUser', () => {
	const libraryQueries: [string, Record<string, string> | undefined][] = [
		['libraries', undefined],
		['libraryItems', { libraryId: 'coll_aaaa11112222bbbb' }],
		['fileLibraries', { fileId: 'file_aaaa11112222bbbb' }],
	]

	it.each(libraryQueries)(
		'answers %s with a query that matches nothing when the libraries flag is off for me',
		async (name, args) => {
			const ast = await transformed(name, args, false)
			expect(ast.table).toBe('library')
			expect(ast.where).toEqual(matchesNothing)
		}
	)

	it.each(libraryQueries)(
		'answers %s as defined when the flag is on for me',
		async (name, args) => {
			const ast = await transformed(name, args, true)
			expect(ast.table).toBe('library')
			expect(JSON.stringify(ast)).not.toContain(JSON.stringify(matchesNothing))
		}
	)

	it('leaves other queries as defined when the flag is off', async () => {
		expect(await transformed('user', undefined, false)).toEqual(
			await transformed('user', undefined, true)
		)
	})
})
