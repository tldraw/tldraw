import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeKysely } from '../../test/fakeKysely'
import { Environment } from '../../types'
import { COMMENT_BOARD_NOT_FOUND_MESSAGE, COMMENT_THREADS_PAGE_SIZE } from './boardTools'

vi.mock('../../postgres', () => ({ createPostgresConnectionPool: vi.fn() }))

const writeMcpComment = vi.fn()
vi.mock('../../utils/durableObjects', () => ({
	getRoomDurableObject: vi.fn(() => ({ writeMcpComment })),
}))

const { createPostgresConnectionPool } = await import('../../postgres')
const { getRoomDurableObject } = await import('../../utils/durableObjects')
const { countCommentsRead, readMentionableUsers, readPageCommentRows, writeCommentForUser } =
	await import('./pageComments')

const env = {} as Environment
const USER_ID = 'user_me'
const BOARD_ID = 'board_abc'

function errorText(outcome: Awaited<ReturnType<typeof writeCommentForUser>>) {
	if (outcome.ok) throw new Error('Expected a refusal')
	const block = outcome.result.content[0]
	if (block.type !== 'text') throw new Error('Expected a text block')
	return block.text
}

afterEach(() => vi.clearAllMocks())

describe('writeCommentForUser', () => {
	it('posts through the file’s object as the caller, with the header in the body', async () => {
		writeMcpComment.mockResolvedValue({
			ok: true,
			threadId: 'comment-thread:t',
			commentId: 'comment:c',
			pageId: 'page:a',
			newThread: false,
			queued: false,
		})

		const outcome = await writeCommentForUser(env, USER_ID, {
			agentName: 'Claude',
			agentClient: 'claude',
			boardId: BOARD_ID,
			text: 'Done',
			target: { kind: 'reply', threadId: 'comment-thread:t' },
		})

		expect(outcome).toEqual({
			ok: true,
			threadId: 'comment-thread:t',
			commentId: 'comment:c',
			pageId: 'page:a',
			newThread: false,
			queued: false,
		})
		expect(getRoomDurableObject).toHaveBeenCalledWith(env, BOARD_ID)
		const [call] = writeMcpComment.mock.calls[0]
		expect(call).toMatchObject({
			fileId: BOARD_ID,
			userId: USER_ID,
			target: { kind: 'reply', threadId: 'comment-thread:t' },
		})
		// The text is the agent's own: tldraw.com marks the comment from its meta instead.
		expect(call.text).toBe('Done')
	})

	// The same answer as a missing board, so ids cannot be probed.
	it('words a board the caller cannot see as missing', async () => {
		writeMcpComment.mockResolvedValue({ ok: false, reason: 'not_found' })
		const outcome = await writeCommentForUser(env, USER_ID, {
			agentName: 'Claude',
			agentClient: 'claude',
			boardId: BOARD_ID,
			text: 'Hi',
			target: { kind: 'shape', shapeId: 'shape:box' },
		})
		expect(outcome).toMatchObject({ ok: false, reason: 'not_found' })
		expect(errorText(outcome)).toBe(COMMENT_BOARD_NOT_FOUND_MESSAGE)
	})

	it('words the object’s refusal for the model', async () => {
		writeMcpComment.mockResolvedValue({ ok: false, reason: 'comment_forbidden' })
		const forbidden = await writeCommentForUser(env, USER_ID, {
			agentName: 'Claude',
			agentClient: 'claude',
			boardId: BOARD_ID,
			text: 'Hi',
			target: { kind: 'reply', threadId: 'comment-thread:t' },
		})
		expect(forbidden).toMatchObject({ ok: false, reason: 'comment_forbidden' })
		expect(errorText(forbidden)).toContain('view-only link')

		writeMcpComment.mockResolvedValue({
			ok: false,
			reason: 'thread_resolved',
			threadId: 'comment-thread:t',
		})
		const resolved = await writeCommentForUser(env, USER_ID, {
			agentName: 'Claude',
			agentClient: 'claude',
			boardId: BOARD_ID,
			text: 'Hi',
			target: { kind: 'reply', threadId: 'comment-thread:t' },
		})
		expect(errorText(resolved)).toContain('resolved')
	})
})

describe('readPageCommentRows', () => {
	it('reads one page’s live threads and their live comments in a single statement', async () => {
		const fake = createFakeKysely([
			[
				{
					threadRows: [
						{ id: 'comment-thread:t', anchor: { type: 'page' }, resolvedAt: '5', createdAt: '1' },
					],
					commentRows: [
						{
							id: 'comment:c',
							threadId: 'comment-thread:t',
							authorId: 'user_a',
							authorName: 'Ada',
							body: { type: 'doc', content: [] },
							createdAt: '2',
							meta: { mcpAgent: { id: 'mcp-agent:a', name: 'Claude' } },
						},
					],
				},
			],
		])
		vi.mocked(createPostgresConnectionPool).mockReturnValue(fake.db)

		expect(
			await readPageCommentRows(env, BOARD_ID, 'page:a', { includeResolved: true, after: null })
		).toEqual({
			hasMore: false,
			threads: [{ id: 'comment-thread:t', anchor: { type: 'page' }, resolvedAt: 5, createdAt: 1 }],
			comments: [
				{
					id: 'comment:c',
					threadId: 'comment-thread:t',
					authorId: 'user_a',
					authorName: 'Ada',
					body: { type: 'doc', content: [] },
					createdAt: 2,
					meta: { mcpAgent: { id: 'mcp-agent:a', name: 'Claude' } },
				},
			],
		})
		expect(fake.queries).toHaveLength(1)
		const { sql, parameters } = fake.queries[0]
		const filters = [...sql.matchAll(/((?:"\w+"\.)?"isDeleted") = \$(\d+)/g)]
		expect(filters.map(([, column, n]) => [column, parameters[Number(n) - 1]])).toEqual([
			['"isDeleted"', false],
			['"comment"."isDeleted"', false],
			['"c"."isDeleted"', false],
		])
		expect(parameters.filter((p) => p === BOARD_ID)).toHaveLength(3)
		expect(parameters.filter((p) => p === 'page:a')).toHaveLength(1)
		expect(sql).not.toContain('"resolvedAt" is null')
		expect(parameters).toContain(COMMENT_THREADS_PAGE_SIZE + 1)
		expect(fake.destroy).toHaveBeenCalled()
	})

	it('filters the thread query by resolvedAt', async () => {
		const fake = createFakeKysely([[{ threadRows: [], commentRows: [] }]])
		vi.mocked(createPostgresConnectionPool).mockReturnValue(fake.db)
		await readPageCommentRows(env, BOARD_ID, 'page:a', { includeResolved: false, after: null })
		expect(fake.queries[0].sql.match(/"resolvedAt" is null/g)).toHaveLength(1)
	})

	it('reads one thread past the page to tell whether there is another, and drops it', async () => {
		const threadRows = Array.from({ length: COMMENT_THREADS_PAGE_SIZE + 1 }, (_, i) => ({
			id: `comment-thread:${String(i).padStart(2, '0')}`,
			anchor: { type: 'page' },
			resolvedAt: null,
			createdAt: String(100 - i),
		}))
		const commentRows = threadRows.map((thread, i) => ({
			id: `comment:${i}`,
			threadId: thread.id,
			authorId: 'user_a',
			authorName: 'Ada',
			body: { type: 'doc', content: [] },
			createdAt: '1',
			meta: null,
		}))
		const fake = createFakeKysely([[{ threadRows, commentRows }]])
		vi.mocked(createPostgresConnectionPool).mockReturnValue(fake.db)
		const read = await readPageCommentRows(env, BOARD_ID, 'page:a', {
			includeResolved: false,
			after: { createdAt: 101, threadId: 'comment-thread:zz' },
		})
		expect(read.hasMore).toBe(true)
		expect(read.threads).toHaveLength(COMMENT_THREADS_PAGE_SIZE)
		expect(read.comments).toHaveLength(COMMENT_THREADS_PAGE_SIZE)
		expect(read.threads.at(-1)?.createdAt).toBe(100 - COMMENT_THREADS_PAGE_SIZE + 1)
		expect(fake.queries[0].parameters).toEqual(expect.arrayContaining([101, 'comment-thread:zz']))
	})
})

describe('countCommentsRead', () => {
	it('counts the call in one statement and returns the window’s count', async () => {
		const fake = createFakeKysely([[{ count: 7 }]])
		vi.mocked(createPostgresConnectionPool).mockReturnValue(fake.db)

		expect(await countCommentsRead(env, USER_ID, 60_000)).toBe(7)

		expect(fake.queries).toHaveLength(1)
		expect(fake.queries[0].sql).toContain('INSERT INTO mcp_call_count')
		expect(fake.queries[0].sql).toContain('ON CONFLICT ("userId", budget) DO UPDATE')
		// The account, then the window in seconds once for each of the two columns it resets.
		expect(fake.queries[0].parameters).toEqual([USER_ID, 60, 60])
		expect(fake.destroy).toHaveBeenCalled()
	})

	it('closes its connection when the count fails', async () => {
		const fake = createFakeKysely([new Error('connection refused')])
		vi.mocked(createPostgresConnectionPool).mockReturnValue(fake.db)

		await expect(countCommentsRead(env, USER_ID, 60_000)).rejects.toThrow('connection refused')
		expect(fake.destroy).toHaveBeenCalled()
	})
})

describe('mentions', () => {
	it('lists workspace members, then visitors who are not members, with a fallback name', async () => {
		const fake = createFakeKysely([
			[
				{
					members: [{ id: 'user_a', name: 'Ada' }],
					visitors: [
						{ id: 'user_a', name: 'Ada' },
						{ id: 'user_g', name: '' },
					],
				},
			],
		])
		vi.mocked(createPostgresConnectionPool).mockReturnValue(fake.db)
		expect(await readMentionableUsers(env, BOARD_ID, USER_ID)).toEqual([
			{ id: 'user_a', name: 'Ada' },
			{ id: 'user_g', name: 'Someone' },
		])
		expect(fake.queries[0].parameters).toContain(USER_ID)
		expect(fake.destroy).toHaveBeenCalled()
	})

	// The object checks mentions after its own access gate, so a caller who can't see the board or
	// can't comment on it learns nothing about who is on it.
	it('leaves mentions to the object, without asking Postgres first', async () => {
		writeMcpComment.mockResolvedValue({
			ok: false,
			reason: 'unknown_mention',
			userIds: ['user_eve'],
		})
		const outcome = await writeCommentForUser(env, USER_ID, {
			agentName: 'Claude',
			agentClient: 'claude',
			boardId: BOARD_ID,
			text: '@[Eve](user_eve) look',
			target: { kind: 'reply', threadId: 'comment-thread:t' },
		})
		expect(writeMcpComment.mock.calls[0][0].text).toBe('@[Eve](user_eve) look')
		expect(createPostgresConnectionPool).not.toHaveBeenCalled()
		expect(outcome).toMatchObject({ ok: false, reason: 'unknown_mention' })
		expect(errorText(outcome)).toContain('"user_eve"')
	})
})
