import { mustGetQuery } from '@rocicorp/zero'
import { handleQueryRequest } from '@rocicorp/zero/server'
import { queries, schema } from '@tldraw/dotcom-shared'
import { describe, expect, it } from 'vitest'
import { getQueryForUser } from './zeroQueries'

const ME = 'user_aaaa11112222bbbb'

// The query zero-cache is told to run, as the /app/zero/query route answers it.
async function transformed(
	name: string,
	args: Record<string, string> | undefined,
	canUseLibraries: boolean | 'canonical'
) {
	const response = await handleQueryRequest({
		handler: (queryName, queryArgs) =>
			canUseLibraries === 'canonical'
				? mustGetQuery(queries, queryName).fn({ args: queryArgs, ctx: { userId: ME } })
				: getQueryForUser(queryName, queryArgs, ME, { canUseLibraries }),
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
			expect(ast).toEqual(await transformed(name, args, 'canonical'))
			expect(JSON.stringify(ast)).toContain(ME)
			for (const id of Object.values(args ?? {})) expect(JSON.stringify(ast)).toContain(id)
			expect(ast.table).toBe('library')
			expect(JSON.stringify(ast)).not.toContain(JSON.stringify(matchesNothing))
		}
	)

	it('preserves the canonical user scope with either flag value', async () => {
		const user = await transformed('user', undefined, 'canonical')
		expect(user.table).toBe('user')
		expect(JSON.stringify(user.where)).toContain(ME)
		for (const flag of [false, true])
			expect(await transformed('user', undefined, flag)).toEqual(user)
	})
})
