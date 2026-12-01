import type { RecordsDiff, UnknownRecord } from '@tldraw/store'
import {
	createCommentReactionId,
	type TLComment,
	type TLCommentReaction,
	type TLCommentThread,
	type TLOnBeforeCommit,
	type TLRejection,
} from '@tldraw/tlschema'
import { isEqual } from '@tldraw/utils'

/**
 * A comment write that belongs to someone in particular, and the stored record it targets — the
 * argument to {@link CommentCheckOptions.canModifyComment}, and the server-side mirror of
 * `CommentModification` in `@tldraw/commenting`.
 *
 * The record is the one the room holds, never the client's version of it: the incoming record is
 * the thing being checked, so a rule that read it would be asking the writer who owns what
 * they're writing to.
 *
 * Resolving, reopening, and reacting aren't here, matching the client option: none of them is
 * anyone's in particular.
 *
 * @public
 */
export type CommentModification =
	| { readonly action: 'edit-comment'; readonly comment: TLComment }
	| { readonly action: 'delete-comment'; readonly comment: TLComment }
	| { readonly action: 'delete-thread'; readonly thread: TLCommentThread }

/**
 * The argument to {@link CommentCheckOptions.canModifyComment}: which write, against which stored
 * record, by which user.
 *
 * `ownerId` is that record's owner — a comment's `authorId`, a thread's `createdBy` — so a callback
 * widening the default doesn't have to know which field each record keeps it in.
 *
 * @public
 */
export type CommentModificationContext = {
	readonly userId: string | null
	readonly ownerId: string
} & CommentModification

/**
 * Options for {@link createCommentCheck}.
 *
 * @public
 */
export interface CommentCheckOptions {
	/**
	 * Whether a user may make a particular write against a particular stored record: editing or
	 * deleting a comment, or deleting a thread. Defaults to
	 * `({ userId, ownerId }) => userId === ownerId`. Override to widen it (a moderator who may take
	 * down anyone's comment) or to narrow it (no edits after an hour).
	 *
	 * The counterpart to `canModifyComment` in `@tldraw/commenting`, which decides which
	 * affordances the UI offers. This one is the real rule, and the two want widening together: a
	 * write the client offers and this rejects is applied locally, rejected, and reverted.
	 *
	 * Asked after the structural rules, so it can only widen *who* may write, never *what* a write
	 * may contain: attribution must still be the pushing user's and is immutable, `isDeleted` is
	 * still write-once and never set at create, `threadId` and `createdAt` are still frozen, a
	 * resolution is still the resolver's own, and clients still can't hard-delete.
	 *
	 * A soft delete that changes anything besides the flag is asked about twice — once as the
	 * delete, once as an edit — so granting deletes alone can't be talked into an edit.
	 *
	 * @example
	 * ```ts
	 * createCommentCheck({
	 * 	// Moderators may take anything down. Editing stays the author's.
	 * 	canModifyComment: (ctx) =>
	 * 		(ctx.action !== 'edit-comment' && moderators.has(ctx.userId)) ||
	 * 		ctx.userId === ctx.ownerId,
	 * })
	 * ```
	 */
	canModifyComment?(ctx: CommentModificationContext): boolean
}

const COMMENT_TYPES = new Set(['comment', 'comment-thread', 'comment-reaction'])

/**
 * Server-side checks for comment records, for a sync room's `onBeforeCommit` option (see
 * `TLSocketRoom` in `@tldraw/sync-core`). The client stamps attribution, and this check rejects a
 * push whose stamp isn't the pushing user, so nothing can be posted, resolved, or deleted in
 * someone else's name:
 *
 * - `comment`: `authorId` must be the user's on create (anonymous creates rejected) and is
 *   immutable after. Who may edit or delete is `canModifyComment`'s call — the author's, unless
 *   widened. `threadId` and `createdAt` are immutable. A change to `pageId` alone is not an edit:
 *   moving an anchored thread to another page rewrites it on every comment in the thread, whoever
 *   moves it.
 * - `comment-thread`: `createdBy` must be the user's on create, and `createdBy` and `createdAt`
 *   are immutable. Anyone may resolve or reopen, but a non-null `resolved.by` must be the user's
 *   own.
 * - `comment-reaction`: `userId` must be the user's, a create must land at the canonical id for
 *   its (comment, user, emoji) triple, and only the reactor may change or delete it.
 * - Deletion is soft for comments and threads: a write-once `isDeleted` flag, never set at create.
 *   Client hard-deletes are rejected — record removals are server-side only.
 *
 * Who may write comments at all is the room's `objectAccess`, not this check. Records of other
 * types pass. To add your own rules, call this from your own check:
 *
 * @example
 * ```ts
 * const checkComments = createCommentCheck()
 *
 * new TLSocketRoom<TLRecord | TLComment | TLCommentThread | TLCommentReaction>({
 * 	objectTypes: ['comment', 'comment-thread', 'comment-reaction'],
 * 	onBeforeCommit: (diff, context) => checkComments(diff, context) ?? myCheck(diff, context),
 * })
 * ```
 *
 * @public
 */
export function createCommentCheck<R extends UnknownRecord = UnknownRecord>(
	opts: CommentCheckOptions = {}
): (diff: RecordsDiff<R>, context: Parameters<TLOnBeforeCommit<R>>[1]) => TLRejection | null {
	const {
		canModifyComment = ({ userId, ownerId }: CommentModificationContext) => userId === ownerId,
	} = opts

	type Check<Rec> = (userId: string | null, prev: Rec | null, next: Rec | null) => string | null

	/**
	 * Police a soft-deleted record type on top of `check`, asking `canModifyComment` who may make
	 * the write: `isDeleted` is write-once, never set at create, and clients never hard-delete these
	 * records. Removals are server-initiated only, so once the server prunes a flagged record there
	 * is no un-delete.
	 *
	 * An update is one of two writes, asked about separately: flipping `isDeleted` is a delete,
	 * anything else `isEdit` sees is an edit. Telling them apart is what lets a host grant deletes
	 * without granting edits — and an update that does both has to clear both gates, so a delete
	 * can't carry an edit out with it.
	 */
	function softDeleted<Rec extends UnknownRecord & { isDeleted: boolean }>(
		ownerOf: (rec: Rec) => string,
		modificationFor: (rec: Rec, write: 'edit' | 'delete') => CommentModification | null,
		isEdit: (prev: Rec, next: Rec) => boolean,
		check: Check<Rec>
	): Check<Rec> {
		return (userId, prev, next) => {
			if (!next) return 'Comments can only be deleted with isDeleted'
			const reason = check(userId, prev, next)
			if (reason) return reason
			// A record can't be born deleted — that would smuggle a deletion past the update checks.
			if (!prev) return next.isDeleted ? 'A comment cannot be created deleted' : null

			const mayModify = (write: 'edit' | 'delete') => {
				const modification = modificationFor(prev, write)
				if (!modification) return true
				return canModifyComment({ userId, ownerId: ownerOf(prev), ...modification })
			}
			const denied = 'You cannot change this comment'

			if (prev.isDeleted === next.isDeleted) {
				return !isEdit(prev, next) || mayModify('edit') ? null : denied
			}
			if (prev.isDeleted) return 'A deleted comment cannot be restored'
			if (!mayModify('delete')) return denied
			// The built-in client deletes by setting the flag and nothing else. An update carrying
			// more than that is also an edit, and has to be allowed as one — otherwise a delete-only
			// permission could rewrite a comment on its way out.
			if (isEdit(prev, { ...next, isDeleted: prev.isDeleted }) && !mayModify('edit')) return denied
			return null
		}
	}

	/** Attribution in `field` must be the user's on create and is immutable on update. */
	function authored<Rec extends UnknownRecord>(field: keyof Rec & string, check?: Check<Rec>) {
		return ((userId, prev, next) => {
			if (next && !prev && (!userId || next[field] !== userId)) {
				return 'You can only create comments as yourself'
			}
			if (next && prev && next[field] !== prev[field]) return 'Comment authors cannot change'
			return check ? check(userId, prev, next) : null
		}) satisfies Check<Rec>
	}

	/** Reject an update that changes any of `fields`. */
	function immutable<Rec extends UnknownRecord>(
		fields: readonly (keyof Rec & string)[],
		check: Check<Rec>
	): Check<Rec> {
		return (userId, prev, next) => {
			if (prev && next) {
				for (const field of fields) {
					if (next[field] !== prev[field]) return `A comment's ${field} cannot change`
				}
			}
			return check(userId, prev, next)
		}
	}

	const checkComment = softDeleted<TLComment>(
		(comment) => comment.authorId,
		(comment, write) => ({
			action: write === 'delete' ? 'delete-comment' : 'edit-comment',
			comment,
		}),
		// `pageId` is denormalized from the thread: moving an anchored thread to another page
		// rewrites it on every comment, whoever moves the shape. If that counted as an edit, the
		// check would reject the move of the shape too.
		(prev, next) => !isEqual({ ...prev, pageId: next.pageId }, next),
		immutable<TLComment>(['threadId', 'createdAt'], authored<TLComment>('authorId'))
	)

	const checkThread = softDeleted<TLCommentThread>(
		(thread) => thread.createdBy,
		// Resolving and reopening stay open to anyone with access, so a thread's "edit" isn't asked
		// about — only its delete is.
		(thread, write) => (write === 'delete' ? { action: 'delete-thread', thread } : null),
		() => false,
		immutable<TLCommentThread>(
			['createdAt'],
			authored<TLCommentThread>('createdBy', (userId, prev, next) => {
				if (!next?.resolved) return null
				const changed =
					!prev || prev.resolved?.at !== next.resolved.at || prev.resolved?.by !== next.resolved.by
				return changed && next.resolved.by !== userId
					? 'You can only resolve threads as yourself'
					: null
			})
		)
	)

	const checkReaction: Check<TLCommentReaction> = authored<TLCommentReaction>(
		'userId',
		(userId, prev, next) => {
			if (prev && userId !== prev.userId) return 'You can only change your own reactions'
			if (!next) return null
			if (!prev) {
				// A forged id could squat another user's slot, or land two records on one triple.
				return next.id === createCommentReactionId(next.commentId, next.userId, next.emoji)
					? null
					: 'A reaction must use its canonical id'
			}
			// Everything that feeds the id is immutable, so the id never drifts from its fields.
			for (const field of ['commentId', 'threadId', 'pageId', 'emoji'] as const) {
				if (next[field] !== prev[field]) return `A reaction's ${field} cannot change`
			}
			return null
		}
	)

	function checkRecord(
		userId: string | null,
		prev: UnknownRecord | null,
		next: UnknownRecord | null
	) {
		switch ((next ?? prev)!.typeName) {
			case 'comment':
				return checkComment(userId, prev as TLComment | null, next as TLComment | null)
			case 'comment-thread':
				return checkThread(userId, prev as TLCommentThread | null, next as TLCommentThread | null)
			case 'comment-reaction':
				return checkReaction(
					userId,
					prev as TLCommentReaction | null,
					next as TLCommentReaction | null
				)
			default:
				return null
		}
	}

	return (diff, { userId }) => {
		const changes: [UnknownRecord | null, UnknownRecord | null][] = [
			...Object.values<R>(diff.added).map((next): [null, R] => [null, next]),
			...Object.values<[R, R]>(diff.updated),
			...Object.values<R>(diff.removed).map((prev): [R, null] => [prev, null]),
		]
		for (const [prev, next] of changes) {
			if (!COMMENT_TYPES.has((next ?? prev)!.typeName)) continue
			const reason = checkRecord(userId, prev, next)
			if (reason) return { reason }
		}
		return null
	}
}
