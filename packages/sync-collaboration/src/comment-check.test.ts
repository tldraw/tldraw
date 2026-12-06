import { RecordsDiff } from '@tldraw/store'
import {
	TLComment,
	TLCommentReaction,
	TLCommentThread,
	TLPageId,
	createComment,
	createCommentReaction,
	createCommentReactionId,
	createCommentThread,
	toRichText,
} from '@tldraw/tlschema'
import { describe, expect, it } from 'vitest'
import {
	CommentCheckOptions,
	CommentModificationContext,
	createCommentCheck,
} from './comment-check'

type Rec = TLComment | TLCommentThread | TLCommentReaction

const pageId = 'page:test' as TLPageId
const otherPageId = 'page:other' as TLPageId

function diffOf(changes: {
	added?: Rec[]
	updated?: [Rec, Rec][]
	removed?: Rec[]
}): RecordsDiff<Rec> {
	const diff: RecordsDiff<Rec> = { added: {}, updated: {}, removed: {} }
	for (const r of changes.added ?? []) diff.added[r.id] = r
	for (const [a, b] of changes.updated ?? []) diff.updated[a.id] = [a, b]
	for (const r of changes.removed ?? []) diff.removed[r.id] = r
	return diff
}

function setup(opts?: CommentCheckOptions) {
	const check = createCommentCheck<Rec>(opts)
	const run = (userId: string | null, changes: Parameters<typeof diffOf>[0]) =>
		check({
			diff: diffOf(changes),
			userId,
			before: { get: () => undefined },
			after: { get: () => undefined },
		})
	return {
		create: (userId: string | null, record: Rec) => run(userId, { added: [record] }),
		update: <T extends Rec>(userId: string | null, prev: T, next: T) =>
			run(userId, { updated: [[prev, next]] }),
		remove: (userId: string | null, prev: Rec) => run(userId, { removed: [prev] }),
		run,
	}
}

const thread = (createdBy = 'bob') =>
	createCommentThread({ pageId, anchor: { type: 'page' }, createdBy })
const comment = (authorId = 'bob') =>
	createComment({ threadId: thread().id, pageId, authorId, body: toRichText('hi') })
const reaction = (userId = 'bob', emoji = '👍', commentId = comment().id) =>
	createCommentReaction({ commentId, threadId: thread().id, pageId, userId, emoji })

const allowed = null
const rejected = { reason: expect.any(String) }

describe('createCommentCheck', () => {
	it('passes records of other types', () => {
		const { create, remove } = setup()
		const page = { id: 'page:x', typeName: 'page' } as unknown as Rec
		expect(create(null, page)).toEqual(allowed)
		expect(remove(null, page)).toEqual(allowed)
	})

	it('rejects the whole diff when one comment change is rejected', () => {
		const { run } = setup()
		const page = { id: 'page:x', typeName: 'page' } as unknown as Rec
		expect(run('bob', { added: [page, comment('alice')] })).toEqual(rejected)
	})

	describe('comment', () => {
		it('allows a create attributed to the user', () => {
			expect(setup().create('bob', comment('bob'))).toEqual(allowed)
		})

		it('rejects a create attributed to someone else', () => {
			expect(setup().create('bob', comment('alice'))).toEqual(rejected)
		})

		it('rejects a create with no user', () => {
			expect(setup().create(null, comment('bob'))).toEqual(rejected)
		})

		it('rejects a create with the soft-delete flag already set', () => {
			expect(setup().create('bob', { ...comment('bob'), isDeleted: true })).toEqual(rejected)
		})

		it('lets the author edit their own comment', () => {
			const prev = comment('bob')
			expect(setup().update('bob', prev, { ...prev, body: toRichText('edited') })).toEqual(allowed)
		})

		it('rejects an edit from someone who is not the author', () => {
			const prev = comment('alice')
			expect(setup().update('bob', prev, { ...prev, body: toRichText('edited') })).toEqual(rejected)
		})

		it('rejects an update that changes the author, even by the author', () => {
			const prev = comment('bob')
			expect(setup().update('bob', prev, { ...prev, authorId: 'alice' })).toEqual(rejected)
		})

		it('rejects re-parenting and back-dating', () => {
			const prev = comment('bob')
			const { update } = setup()
			expect(update('bob', prev, { ...prev, threadId: thread('x').id })).toEqual(rejected)
			expect(update('bob', prev, { ...prev, createdAt: 0 })).toEqual(rejected)
		})

		// Moving a shape with a pinned thread to another page rewrites `pageId` on every comment in
		// the thread. A rejection here would reject the shape move too.
		it('lets anyone change pageId alone', () => {
			const prev = comment('alice')
			expect(setup().update('bob', prev, { ...prev, pageId: otherPageId })).toEqual(allowed)
		})

		it('rejects every client hard-delete, even from the author', () => {
			expect(setup().remove('bob', comment('bob'))).toEqual(rejected)
		})

		it('lets the author soft-delete their own comment', () => {
			const prev = comment('bob')
			expect(setup().update('bob', prev, { ...prev, isDeleted: true })).toEqual(allowed)
		})

		it('rejects a non-author soft-deleting the comment', () => {
			const prev = comment('alice')
			expect(setup().update('bob', prev, { ...prev, isDeleted: true })).toEqual(rejected)
		})

		it('rejects clearing a soft-delete, even by the author', () => {
			const prev = { ...comment('bob'), isDeleted: true }
			expect(setup().update('bob', prev, { ...prev, isDeleted: false })).toEqual(rejected)
		})
	})

	describe('comment-thread', () => {
		it('allows a create attributed to the user', () => {
			expect(setup().create('bob', thread('bob'))).toEqual(allowed)
		})

		it('rejects a create attributed to someone else, or with no user', () => {
			const { create } = setup()
			expect(create('bob', thread('alice'))).toEqual(rejected)
			expect(create(null, thread('bob'))).toEqual(rejected)
		})

		it('allows a create resolved by the creator, and rejects one resolved by someone else', () => {
			const { create } = setup()
			expect(create('bob', { ...thread('bob'), resolved: { at: 1, by: 'bob' } })).toEqual(allowed)
			expect(create('bob', { ...thread('bob'), resolved: { at: 1, by: 'alice' } })).toEqual(
				rejected
			)
		})

		it('rejects an update that changes the creator or createdAt', () => {
			const prev = thread('bob')
			const { update } = setup()
			expect(update('bob', prev, { ...prev, createdBy: 'alice' })).toEqual(rejected)
			expect(update('bob', prev, { ...prev, createdAt: 0 })).toEqual(rejected)
		})

		it('lets anyone resolve as themselves and reopen', () => {
			const prev = thread('alice')
			const resolved: TLCommentThread = { ...prev, resolved: { at: 1, by: 'bob' } }
			const { update } = setup()
			expect(update('bob', prev, resolved)).toEqual(allowed)
			expect(update('carol', resolved, { ...resolved, resolved: null })).toEqual(allowed)
		})

		it('rejects a resolution attributed to someone else', () => {
			const prev = thread('alice')
			expect(setup().update('bob', prev, { ...prev, resolved: { at: 1, by: 'alice' } })).toEqual(
				rejected
			)
		})

		it('allows an update that leaves an existing resolution untouched', () => {
			const prev = { ...thread('alice'), resolved: { at: 1, by: 'alice' } }
			expect(setup().update('bob', prev, { ...prev, pageId: otherPageId })).toEqual(allowed)
		})

		it('lets anyone move a thread', () => {
			const prev = thread('alice')
			expect(
				setup().update('bob', prev, { ...prev, pageId: otherPageId, anchor: { type: 'page' } })
			).toEqual(allowed)
		})

		it('lets the creator soft-delete, and rejects a non-creator', () => {
			const { update } = setup()
			const mine = thread('bob')
			const theirs = thread('alice')
			expect(update('bob', mine, { ...mine, isDeleted: true })).toEqual(allowed)
			expect(update('bob', theirs, { ...theirs, isDeleted: true })).toEqual(rejected)
		})

		it('rejects hard-deletes, clearing a soft-delete, and a create already deleted', () => {
			const { create, update, remove } = setup()
			const deleted = { ...thread('bob'), isDeleted: true }
			expect(remove('bob', thread('bob'))).toEqual(rejected)
			expect(update('bob', deleted, { ...deleted, isDeleted: false })).toEqual(rejected)
			expect(create('bob', deleted)).toEqual(rejected)
		})
	})

	describe('comment-reaction', () => {
		it('allows a create at the user’s canonical id', () => {
			expect(setup().create('bob', reaction('bob'))).toEqual(allowed)
		})

		it('rejects a create attributed to someone else, or with no user', () => {
			const { create } = setup()
			expect(create('bob', reaction('alice'))).toEqual(rejected)
			expect(create(null, reaction('bob'))).toEqual(rejected)
		})

		it('rejects a create whose id is not the canonical id for its fields', () => {
			const r = reaction('bob')
			const { create } = setup()
			expect(
				create('bob', { ...r, id: createCommentReactionId(r.commentId, 'alice', r.emoji) })
			).toEqual(rejected)
			expect(create('bob', { ...r, emoji: '🎉' })).toEqual(rejected)
		})

		it('rejects an update that changes any field the id comes from', () => {
			const prev = reaction('bob')
			const { update } = setup()
			expect(update('bob', prev, { ...prev, userId: 'alice' })).toEqual(rejected)
			expect(update('bob', prev, { ...prev, emoji: '🎉' })).toEqual(rejected)
			expect(update('bob', prev, { ...prev, commentId: comment('x').id })).toEqual(rejected)
			expect(update('bob', prev, { ...prev, threadId: thread('x').id })).toEqual(rejected)
			expect(update('bob', prev, { ...prev, pageId: otherPageId })).toEqual(rejected)
		})

		it('rejects changing someone else’s reaction', () => {
			const prev = reaction('alice')
			expect(setup().update('bob', prev, { ...prev, meta: { x: 1 } })).toEqual(rejected)
		})

		it('lets the reactor delete their own reaction, and no one else', () => {
			const { remove } = setup()
			expect(remove('bob', reaction('bob'))).toEqual(allowed)
			expect(remove('bob', reaction('alice'))).toEqual(rejected)
			expect(remove(null, reaction('alice'))).toEqual(rejected)
		})
	})

	describe('canModifyComment', () => {
		const moderator = (ctx: CommentModificationContext) =>
			(ctx.action !== 'edit-comment' && ctx.userId === 'mod') || ctx.userId === ctx.ownerId

		it('lets a widened rule soft-delete another user’s comment and thread', () => {
			const { update } = setup({ canModifyComment: moderator })
			const c = comment('alice')
			const t = thread('alice')
			expect(update('mod', c, { ...c, isDeleted: true })).toEqual(allowed)
			expect(update('mod', t, { ...t, isDeleted: true })).toEqual(allowed)
		})

		it('keeps edit and delete separate: widening deletes grants no edits', () => {
			const { update } = setup({ canModifyComment: moderator })
			const c = comment('alice')
			expect(update('mod', c, { ...c, body: toRichText('x') })).toEqual(rejected)
			expect(update('mod', c, { ...c, isDeleted: true, body: toRichText('x') })).toEqual(rejected)
		})

		it('still lets the owner delete and edit in one write', () => {
			const c = comment('bob')
			expect(setup().update('bob', c, { ...c, isDeleted: true, body: toRichText('x') })).toEqual(
				allowed
			)
		})

		it('narrows as well as widens', () => {
			const c = comment('bob')
			const { update } = setup({ canModifyComment: () => false })
			expect(update('bob', c, { ...c, body: toRichText('x') })).toEqual(rejected)
		})

		it('is asked with the stored record and its owner', () => {
			const seen: CommentModificationContext[] = []
			const { update } = setup({
				canModifyComment: (ctx) => {
					seen.push(ctx)
					return true
				},
			})
			const c = comment('alice')
			const t = thread('carol')
			update('bob', c, { ...c, body: toRichText('x') })
			update('bob', t, { ...t, isDeleted: true })
			expect(seen).toEqual([
				{ userId: 'bob', ownerId: 'alice', action: 'edit-comment', comment: c },
				{ userId: 'bob', ownerId: 'carol', action: 'delete-thread', thread: t },
			])
		})

		it('is not asked about resolving, moving, or reactions', () => {
			let calls = 0
			const { create, update, remove } = setup({
				canModifyComment: () => {
					calls++
					return false
				},
			})
			const t = thread('alice')
			const c = comment('alice')
			update('bob', t, { ...t, resolved: { at: 1, by: 'bob' } })
			update('bob', c, { ...c, pageId: otherPageId })
			create('bob', reaction('bob'))
			remove('bob', reaction('bob'))
			expect(calls).toBe(0)
		})

		it('cannot loosen the structural rules', () => {
			const { create, update, remove } = setup({ canModifyComment: () => true })
			const c = comment('alice')
			const deleted = { ...c, isDeleted: true }
			expect(create('bob', comment('alice'))).toEqual(rejected)
			expect(update('bob', c, { ...c, authorId: 'bob' })).toEqual(rejected)
			expect(update('bob', c, { ...c, threadId: thread('x').id })).toEqual(rejected)
			expect(update('bob', deleted, { ...deleted, isDeleted: false })).toEqual(rejected)
			expect(remove('bob', c)).toEqual(rejected)
		})
	})
})
