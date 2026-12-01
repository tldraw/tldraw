import { MCP_AGENT_COMMENT_META_KEY, Role, TlaFile, can } from '@tldraw/dotcom-shared'
import { RecordsDiff } from '@tldraw/store'
import { createCommentCheck } from '@tldraw/sync-collaboration'
import { TLSyncForwardDiff, TLSyncStorage } from '@tldraw/sync-core'
import {
	TLComment,
	TLCommentReaction,
	TLCommentThread,
	TLNoteShape,
	TLOnBeforeCommit,
	TLRecord,
	TLRejection,
	TLShape,
	TLShapeId,
} from '@tldraw/tlschema'
import { isEqual } from '@tldraw/utils'

/** Per-session metadata attached to each socket: the local store id and the authenticated user (if any). */
export interface SessionMeta {
	storeId: string
	userId: string | null
}

// The file room's record union, widened to include the object-lane comment records so each
// authorizer is typed to its record — renaming an attribution field fails to compile here.
type FileRecord = TLRecord | TLComment | TLCommentThread | TLCommentReaction

/**
 * A note's text attribution, or `undefined` when the shape isn't carrying one (non-note shapes).
 * The room checks and stores records at the server's schema version, so only the current field
 * name exists.
 */
function getNoteAttribution(shape: TLShape): string | null | undefined {
	if (shape.type !== 'note') return undefined
	return (shape as TLNoteShape).props.textLastEditedBy
}

/**
 * An update may keep a note's existing author, or clear it, but can't claim an identity other than
 * the pushing user's. Creates aren't checked here: see `getNotesToRestamp`.
 */
function checkNoteUpdate(prev: TLShape, next: TLShape, userId: string | null): TLRejection | null {
	const before = getNoteAttribution(prev)
	const after = getNoteAttribution(next)
	if (after === before || after == null || after === userId) return null
	return { reason: 'You can only edit notes as yourself' }
}

/**
 * Notes a push created with someone else's attribution, which the room re-stamps with the pushing
 * user once the push commits. Slurped and imported notes carry a browser-local author id, and
 * undoing the delete of someone else's note re-creates it with their id. Rejecting those creates
 * would reject the whole push, so the room allows them and corrects the stamp after.
 */
export function getNotesToRestamp(
	diff: TLSyncForwardDiff<TLRecord>,
	userId: string | null
): TLShapeId[] {
	const ids: TLShapeId[] = []
	for (const put of Object.values(diff.puts)) {
		// A plain record is a create; an update is a [before, after] pair.
		if (Array.isArray(put) || put.typeName !== 'shape') continue
		if (needsRestamp(put, userId)) ids.push(put.id)
	}
	return ids
}

function needsRestamp(shape: TLShape, userId: string | null): boolean {
	const attribution = getNoteAttribution(shape)
	return attribution != null && attribution !== userId
}

/**
 * Re-stamp the notes `getNotesToRestamp` found with the pushing user. A storage write, so it
 * reaches every client, and doesn't fire `onCommittedChanges` again.
 */
export function restampNotes(
	storage: TLSyncStorage<TLRecord>,
	ids: TLShapeId[],
	userId: string | null
) {
	if (ids.length === 0) return
	storage.transaction((txn) => {
		for (const id of ids) {
			const shape = txn.get(id) as TLShape | undefined
			// Changed or deleted since the push: the later write stands.
			if (!shape || !needsRestamp(shape, userId)) continue
			const note = shape as TLNoteShape
			txn.set(id, { ...note, props: { ...note.props, textLastEditedBy: userId } })
		}
	})
}

const checkComments = createCommentCheck<FileRecord>()

function getAgentMeta(comment: TLComment): unknown {
	return (comment.meta as Record<string, unknown>)[MCP_AGENT_COMMENT_META_KEY]
}

/**
 * `meta.mcpAgent` is what badges a comment as an agent's, and only the MCP server's own write may
 * put it there; without this, anyone could post a comment that reads as an agent's on their behalf,
 * or relabel their own. A client write may keep it unchanged or drop it, but not add or change it.
 * The MCP write stamps it with a server write, which skips this check (see `planMcpComment`).
 */
function checkAgentMeta(prev: TLComment | null, next: TLComment): TLRejection | null {
	const after = getAgentMeta(next)
	if (after === undefined) return null
	if (prev && isEqual(after, getAgentMeta(prev))) return null
	return { reason: 'Only the MCP server can badge a comment as an agent' }
}

/**
 * The file room's check on each client push: comment, thread, and reaction attribution must be
 * the pushing user's (via the shared commenting check), a comment can't be badged as an agent's,
 * and a note update can't claim someone else's edit. A rejection rejects the whole push.
 */
export function checkFileRecords(
	diff: RecordsDiff<FileRecord>,
	context: Parameters<TLOnBeforeCommit<FileRecord>>[1]
): TLRejection | null {
	const rejection = checkComments(diff, context)
	if (rejection) return rejection
	for (const record of Object.values(diff.added)) {
		if (record.typeName !== 'comment') continue
		const agentRejection = checkAgentMeta(null, record)
		if (agentRejection) return agentRejection
	}
	for (const [prev, next] of Object.values(diff.updated)) {
		const rejection =
			next.typeName === 'comment'
				? checkAgentMeta(prev as TLComment, next)
				: next.typeName === 'shape'
					? checkNoteUpdate(prev as TLShape, next, context.userId)
					: null
		if (rejection) return rejection
	}
	return null
}

/**
 * What a signed-in user may do in an app file's room: nothing, read (canvas and comments), or edit
 * (canvas and comments). The one statement of the rule, read by the socket connect and by the MCP
 * server's comment write, so an agent can comment exactly where its user could.
 *
 * Guests get canvas write, and with it comments (`objectAccess`), only on an `edit` link. `sharedLinkType` is a plain string column with legacy values in it, so
 * anything else fails closed.
 */
export function getFileRoomAccess(
	file: Pick<TlaFile, 'shared' | 'sharedLinkType'>,
	role: Role | null
): 'none' | 'read' | 'write' {
	if (can(role, 'accessFiles')) return 'write'
	if (!file.shared) return 'none'
	return file.sharedLinkType === 'edit' ? 'write' : 'read'
}
