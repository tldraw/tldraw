import { CompiledQuery } from 'kysely'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeKysely } from '../../test/fakeKysely'
import { Environment } from '../../types'
import { BOARD_SEARCH_PAGE_SIZE } from './boardTools'

vi.mock('../../postgres', () => ({ createPostgresConnectionPool: vi.fn() }))

const { createPostgresConnectionPool } = await import('../../postgres')
const { escapeLikePattern, searchAccessibleBoards, selectAccessibleGroupIds } =
	await import('./searchBoards')

const env = {} as Environment

function mockPool(resultSets: unknown[][]) {
	const fake = createFakeKysely(resultSets)
	vi.mocked(createPostgresConnectionPool).mockReturnValue(fake.db)
	return fake
}

/** The workspace read is the second query; the first is the workspace-membership lookup. */
function fileQuery(queries: CompiledQuery[]) {
	return queries[1]
}

/** The link-shared read, issued after the workspace one and merged with it. */
function sharedQuery(queries: CompiledQuery[]) {
	return queries[2]
}

/** The caller's home group: its id is their user id, which is what makes a board theirs. */
const HOME_MEMBERSHIP = [{ groupId: 'user-1', role: 'owner' }]

const FILE_ROW = {
	id: 'board-1',
	name: 'Roadmap',
	createdAt: '1699999000000',
	updatedAt: '1700000000000',
	ownerName: 'My workspace',
	owningGroupId: 'user-1',
	// pg returns the sum as a string, like the int8 timestamps.
	matched: '0',
}

afterEach(() => vi.clearAllMocks())

// `%` and `_` are LIKE wildcards. A search for `%` that reached Postgres unescaped would match
// every board the caller has, which is the opposite of a search.
describe('escapeLikePattern', () => {
	it('escapes both wildcards and the escape character itself', () => {
		expect(escapeLikePattern('100%')).toBe('100\\%')
		expect(escapeLikePattern('a_b')).toBe('a\\_b')
		expect(escapeLikePattern('c:\\temp')).toBe('c:\\\\temp')
	})

	it('leaves an ordinary term alone', () => {
		expect(escapeLikePattern('roadmap')).toBe('roadmap')
	})
})

// Capability, never role name: `can` is the one place a role's meaning lives, and an unknown role
// string out of the database answers false rather than throwing.
describe('selectAccessibleGroupIds', () => {
	it('keeps roles that can access files', () => {
		expect(
			selectAccessibleGroupIds([
				{ groupId: 'g1', role: 'owner' },
				{ groupId: 'g2', role: 'member' },
			])
		).toEqual(['g1', 'g2'])
	})

	it('drops an unknown role rather than trusting it', () => {
		expect(selectAccessibleGroupIds([{ groupId: 'g3', role: 'spectator' }])).toEqual([])
	})
})

describe('searchAccessibleBoards', () => {
	// Since the groups model this is the only arm that returns a caller's own boards — their home
	// group's id is their user id. A home group flagged deleted therefore empties search entirely
	// while every other tool on this server keeps working, so the predicate has to be pinned.
	it('excludes deleted workspaces from the membership lookup', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		expect(queries[0].sql).toContain('"group"."isDeleted" = $2')
		expect(queries[0].parameters).toEqual(['user-1', false])
	})

	it('asks for one row more than a page, newest created first', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, [FILE_ROW]])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		expect(fileQuery(queries).sql).toContain(
			'order by "file"."createdAt" desc, file.id collate "C" desc limit'
		)
		expect(fileQuery(queries).parameters.at(-1)).toBe(21)
	})

	// The sort key has to come from `file` alone. A key read through a join to another table can
	// never be index-ordered, so such a join is what forced Postgres to materialise and sort the
	// caller's whole candidate set on every page — and `file_state` is also the table that would
	// quietly widen the scope to link-shared boards. The one join left is the lateral over the
	// caller's own workspace ids, which reads no table at all.
	it('reads every row from the file table, joining no other table', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		expect(fileQuery(queries).sql).not.toContain('file_state')
		expect(fileQuery(queries).sql).not.toContain('group_file')
		expect(fileQuery(queries).sql.match(/join/g)).toEqual(['join'])
	})

	// The merge is what keeps the ordering index-served for a caller in more than one workspace:
	// `"owningGroupId" = ANY(:groups)` is not the single equality the index needs, so it seq-scans
	// every board in scope. Each arm has to take a whole page — take fewer and a workspace that owns
	// the whole page cannot fill it.
	it('issues a limited lateral read for each workspace', async () => {
		const { queries } = mockPool([[{ groupId: 'g1', role: 'member' }, HOME_MEMBERSHIP[0]], []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		const { sql, parameters } = fileQuery(queries)
		expect(sql).toContain('cross join lateral')
		expect(sql).not.toContain('owningGroupId" in')
		expect(parameters[0]).toEqual(['g1', 'user-1'])
		// One limit, on the arm. The outer limit the SQL used to carry is now the JS merge's slice.
		expect(parameters.filter((value) => value === 21)).toHaveLength(1)
	})

	it('matches any term as an escaped, case-insensitive substring', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', {
			terms: ['design', '50%'],
			sort: 'addedAt',
			cursor: null,
		})
		expect(fileQuery(queries).sql).toMatch(
			/\("file"\."name" ilike \$\d+ or "file"\."name" ilike \$\d+\)/
		)
		expect(fileQuery(queries).parameters).toContain('%design%')
		expect(fileQuery(queries).parameters).toContain('%50\\%%')
	})

	// Substring matching lets a common word match most boards, so the board matching every word has
	// to lead rather than sort by age among them.
	it('ranks boards by how many terms they match, and seeks on that rank', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', {
			terms: ['design', 'roadmap'],
			sort: 'addedAt',
			cursor: { matched: 1, sortedAt: 5, id: 'board-9' },
		})
		const { sql } = fileQuery(queries)
		expect(sql).toMatch(
			/order by \(\(case when "file"\."name" ilike .* desc, "file"\."createdAt" desc/
		)
		expect(sql).toMatch(
			/\(\(\(case when .*\), "file"\."createdAt", file\.id collate "C"\) < \(\$\d+, \$\d+, \$\d+\)/
		)
	})

	it('leaves the rank out of a listing, so the index serves the order', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		expect(fileQuery(queries).sql).toContain('order by "file"."createdAt" desc')
	})

	// Test files need admin auth to read, so they are not the caller's to find. Filtered in SQL,
	// not after: filtering afterwards would let one consume a slot on the page.
	it('excludes deleted and test files in the query', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		expect(fileQuery(queries).sql).toContain('"file"."isDeleted" = $2')
		expect(fileQuery(queries).sql).toContain('"file"."id" not like $3')
		expect(fileQuery(queries).parameters).toContain('test\\_%')
	})

	it('scopes to the workspaces the caller can access files in', async () => {
		const { queries } = mockPool([[{ groupId: 'g1', role: 'member' }], []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		expect(fileQuery(queries).sql).toContain('"file"."owningGroupId" = "g"."groupId"')
		expect(fileQuery(queries).parameters[0]).toEqual(['g1'])
	})

	// `hasReadAccessToFile` has no `ownerId` branch since #10391, and a legacy row carrying one would
	// be found here and refused by every tool the model reached for next. It is also what kept the
	// ordering unindexable: a top-level `OR` makes Postgres answer with an unordered `BitmapOr`.
	it('mentions ownerId nowhere in the query', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		expect(fileQuery(queries).sql).not.toContain('ownerId')
		expect(fileQuery(queries).sql).not.toContain(' or ')
	})

	// An `in ()` against an empty list is a SQL error, and a caller in no workspace can reach no
	// boards anyway, so there is nothing to ask Postgres.
	it('runs no file query when the caller is in no workspace', async () => {
		const { queries } = mockPool([[]])
		expect(
			await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		).toEqual([])
		expect(queries).toHaveLength(1)
	})

	// Descending order means the next page is strictly *below* the cursor, and the id half is what
	// stops boards created in one batch, which share a createdAt, from being skipped or repeated
	// across a page boundary. It has to stay a row comparison: Postgres cannot match the equivalent
	// `createdAt < :c or (createdAt = :c and id < :i)` to the index, so a late page walks every row
	// above the cursor and discards it.
	it('seeks past the cursor with a row comparison rather than counting an offset', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'addedAt',
			cursor: { matched: 0, sortedAt: 1_700_000_000_000, id: 'board-9' },
		})
		expect(fileQuery(queries).sql).toContain('("file"."createdAt", file.id collate "C") < ($4, $5)')
		expect(fileQuery(queries).parameters).toContain('board-9')
	})

	it('adds no cursor predicate on the first page', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		expect(fileQuery(queries).sql).not.toContain('collate "C") < ')
	})

	// `compareBoardSearchOrder` compares ids by UTF-16 code unit, and a tldraw id is drawn from
	// `A-Za-z0-9_-` — exactly where an ICU or glibc collation parts company with code-unit order.
	// Without the declared collation the eval harness pages differently from production.
	it('orders and seeks ids under the same collation the JS comparator uses', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, []])
		await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'addedAt',
			cursor: { matched: 0, sortedAt: 1, id: 'board-9' },
		})
		const sql = fileQuery(queries).sql
		expect(sql.match(/file\.id collate "C"/g)).toHaveLength(2)
	})

	// Both timestamps arrive from pg as strings, because they are int8 columns. Left as strings the
	// sort key would compare lexicographically and the cursor would encode a quoted number.
	it('returns the sort key and the edit time as numbers', async () => {
		mockPool([HOME_MEMBERSHIP, [FILE_ROW]])
		const rows = await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'addedAt',
			cursor: null,
		})
		expect(rows).toEqual([
			{
				id: 'board-1',
				name: 'Roadmap',
				matched: 0,
				sortedAt: 1_699_999_000_000,
				// A workspace board arrives when it is made, so the two are the same instant here.
				arrivedAt: 1_699_999_000_000,
				createdAt: 1_699_999_000_000,
				updatedAt: 1_700_000_000_000,
				workspaceName: 'My workspace',
				source: 'owned' as const,
			},
		])
	})

	// A board is the caller's own when its owning group is their home group, whose id is their user
	// id. `getBoardSearchResults` reports the workspace name only for the boards that are not.
	it('marks a board personal when its owning group is the caller', async () => {
		// Distinct timestamps rather than a tie: the rows are merged through compareBoardSearchOrder
		// now, which breaks a tie on id *descending* — so two rows sharing one would come back
		// board-2 first, which is what the database would return too.
		mockPool([
			HOME_MEMBERSHIP,
			[
				FILE_ROW,
				{ ...FILE_ROW, id: 'board-2', createdAt: '1699998000000', owningGroupId: 'group-9' },
			],
		])
		const rows = await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'addedAt',
			cursor: null,
		})
		expect(rows.map((row) => [row.id, row.source])).toEqual([
			['board-1', 'owned'],
			['board-2', 'workspace'],
		])
	})

	// Opening a link-shared board writes a group_file row into the opener's *home* group while the
	// file stays owned elsewhere, so the caller's own id is the whole of this read's access predicate.
	it("reads link-shared boards through the caller's home group", async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, [], []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		const { sql, parameters } = sharedQuery(queries)
		expect(sql).toContain('"group_file"')
		expect(sql).toContain('"group_file"."groupId" = ')
		expect(sql).toContain('"file"."shared" = ')
		expect(parameters).toContain('user-1')
	})

	// Without this the read returns every board the caller owns, not just a rare mislinked one:
	// `createFile` writes a group_file row into the owning workspace — the home group, for a personal
	// board — and sets shared: true, so both of this read's predicates match the caller's own boards.
	// The caller's own id has to be in the exclusion list, or each one comes back here as well as
	// from the workspace read.
	it('excludes boards owned by workspaces the caller is in, their own included', async () => {
		const { queries } = mockPool([[...HOME_MEMBERSHIP, { groupId: 'g1', role: 'member' }], [], []])
		await searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		const { sql, parameters } = sharedQuery(queries)
		expect(sql).toContain('"file"."owningGroupId" not in')
		// 'user-1' twice: once as the home group this read reads, once as a workspace it excludes.
		expect(parameters.filter((value) => value === 'user-1')).toHaveLength(2)

		const excluded = sql.match(/"file"\."owningGroupId" not in \(([^)]+)\)/)![1]
		expect(
			excluded
				.split(', ')
				.map((slot) => parameters[Number(slot.slice(1)) - 1])
				.sort()
		).toEqual(['g1', 'user-1'])
	})

	// The columns `053_group_file_created_at_index.sql` indexes. Sorting or seeking on file.createdAt
	// here would have no ordered access path at all, since the access key is on the other table.
	it('sorts and seeks the shared read on the link time, not the file time', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, [], []])
		await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'addedAt',
			cursor: { matched: 0, sortedAt: 1_700_000_000_000, id: 'board-9' },
		})
		const { sql } = sharedQuery(queries)
		expect(sql).toContain('("group_file"."createdAt", group_file."fileId" collate "C") < ')
		expect(sql).toContain('order by "group_file"."createdAt" desc')
		expect(sql).not.toContain('order by "file"."createdAt"')
	})

	// The same filters have to reach both reads, or one side's page is a different search from the
	// other's and the merged page means nothing.
	it('applies the same terms to both reads', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, [], []])
		await searchAccessibleBoards(env, 'user-1', {
			terms: ['design'],
			sort: 'addedAt',
			cursor: null,
		})
		for (const query of [fileQuery(queries), sharedQuery(queries)]) {
			expect(query.sql).toContain('"file"."name" ilike')
			expect(query.parameters).toContain('%design%')
		}
	})

	// The merge is what makes arrival ordering visible: an old board shared with the caller this
	// morning has to outrank a newer board of their own.
	it('merges both reads by arrival, newest arrival first', async () => {
		const oldButJustShared = {
			...FILE_ROW,
			id: 'shared-1',
			createdAt: '1600000000000',
			arrivedAt: '1700000900000',
			owningGroupId: 'group-9',
		}
		const { queries } = mockPool([HOME_MEMBERSHIP, [FILE_ROW], [oldButJustShared]])
		const rows = await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'addedAt',
			cursor: null,
		})
		expect(queries).toHaveLength(3)
		expect(rows.map((row) => [row.id, row.arrivedAt, row.createdAt])).toEqual([
			['shared-1', 1_700_000_900_000, 1_600_000_000_000],
			['board-1', 1_699_999_000_000, 1_699_999_000_000],
		])
		// Not `workspace`: the caller is not a member of the workspace that owns a link-shared board,
		// so calling it one would claim standing there that they do not have.
		expect(rows.map((row) => row.source)).toEqual(['shared', 'owned'])
	})

	// The updatedAt sort is the one key that changes under a cursor, so the order and the seek must
	// both be on that column.
	it('orders and seeks the workspace read on the edit time under the updatedAt sort', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, [], []])
		await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'updatedAt',
			cursor: { matched: 0, sortedAt: 1_700_000_000_000, id: 'board-9' },
		})
		const { sql } = fileQuery(queries)
		expect(sql).toContain('order by "file"."updatedAt" desc, file.id collate "C" desc limit')
		expect(sql).toContain('("file"."updatedAt", file.id collate "C") < ')
		expect(sql).not.toContain('"file"."createdAt" desc')
	})

	it('orders and seeks the shared read on the edit time under the updatedAt sort', async () => {
		const { queries } = mockPool([HOME_MEMBERSHIP, [], []])
		await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'updatedAt',
			cursor: { matched: 0, sortedAt: 1_700_000_000_000, id: 'board-9' },
		})
		const { sql } = sharedQuery(queries)
		expect(sql).toContain('order by "file"."updatedAt" desc')
		expect(sql).toContain('("file"."updatedAt", group_file."fileId" collate "C") < ')
	})

	// The case the sort exists for: a board made long ago and edited today leads the list.
	it('merges both reads by edit time under the updatedAt sort', async () => {
		const oldButJustEdited = {
			...FILE_ROW,
			id: 'board-old',
			createdAt: '1600000000000',
			updatedAt: '1700000900000',
		}
		const sharedEditedEarlier = {
			...FILE_ROW,
			id: 'shared-1',
			arrivedAt: '1700000950000',
			updatedAt: '1700000100000',
			owningGroupId: 'group-9',
		}
		mockPool([HOME_MEMBERSHIP, [oldButJustEdited, FILE_ROW], [sharedEditedEarlier]])
		const rows = await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'updatedAt',
			cursor: null,
		})
		expect(rows.map((row) => [row.id, row.sortedAt])).toEqual([
			['board-old', 1_700_000_900_000],
			['shared-1', 1_700_000_100_000],
			['board-1', 1_700_000_000_000],
		])
	})

	it('takes no more than one page plus the surplus row across both reads', async () => {
		const page = (prefix: string, from: number) =>
			Array.from({ length: BOARD_SEARCH_PAGE_SIZE + 1 }, (_, i) => ({
				...FILE_ROW,
				id: `${prefix}-${i}`,
				createdAt: String(from - i),
				arrivedAt: String(from - i),
			}))
		const { queries } = mockPool([
			HOME_MEMBERSHIP,
			page('own', 1_700_000_000_000),
			page('shared', 1_700_000_000_500),
		])
		const rows = await searchAccessibleBoards(env, 'user-1', {
			terms: [],
			sort: 'addedAt',
			cursor: null,
		})
		expect(queries).toHaveLength(3)
		expect(rows).toHaveLength(BOARD_SEARCH_PAGE_SIZE + 1)
		// Both reads offered a full page; the more recently arrived set wins the merge outright.
		expect(rows.every((row) => row.id.startsWith('shared-'))).toBe(true)
	})

	// The pool is per call, so a query that throws must still return its connection or pools pile
	// up in the isolate.
	it('destroys the pool even when the query throws', async () => {
		const destroy = vi.fn(async () => {})
		vi.mocked(createPostgresConnectionPool).mockReturnValue({
			selectFrom: () => {
				throw new Error('connection refused')
			},
			destroy,
		} as any)
		await expect(
			searchAccessibleBoards(env, 'user-1', { terms: [], sort: 'addedAt', cursor: null })
		).rejects.toThrow('connection refused')
		expect(destroy).toHaveBeenCalled()
	})
})
