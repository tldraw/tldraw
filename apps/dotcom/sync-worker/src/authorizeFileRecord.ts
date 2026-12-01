import { MCP_AGENT_COMMENT_META_KEY, Role, TlaFile, can } from '@tldraw/dotcom-shared'
import { RecordsDiff } from '@tldraw/store'
import { createCommentCheck } from '@tldraw/sync-collaboration'
import { TLRecordAuthorizer, TLRecordAuthorizers } from '@tldraw/sync-core'
import {
	TLComment,
	TLCommentReaction,
	TLCommentThread,
	TLNoteShape,
	TLOnBeforeCommit,
	TLRecord,
	TLRejection,
	TLShape,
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
 * Authorizers see records at the server's schema version, so only the current field name exists.
 */
function getNoteAttribution(shape: TLShape): string | null | undefined {
	if (shape.type !== 'note') return undefined
	return (shape as TLNoteShape).props.textLastEditedBy
}

/**
 * Slurped notes can carry a browser-local author ID. Rejecting their creates drops the notes
 * from the imported board, so re-stamp foreign attribution from the session instead. Updates
 * may retain an existing author but cannot claim a new identity other than the session's user.
 */
const authorizeShape: TLRecordAuthorizer<TLShape, SessionMeta> = ({
	session,
	type,
	prev,
	next,
}) => {
	if (type === 'delete') return prev
	const before = type === 'create' ? null : getNoteAttribution(prev)
	const after = getNoteAttribution(next)
	if (after !== before && after != null && after !== session.meta.userId) {
		if (type === 'update') return null
		const note = next as TLNoteShape
		return { ...note, props: { ...note.props, textLastEditedBy: session.meta.userId } }
	}
	return next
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
 * the pushing user's (via the shared commenting check), and a comment can't be badged as an
 * agent's. A rejection rejects the whole push.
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
		if (next.typeName !== 'comment') continue
		const agentRejection = checkAgentMeta(prev as TLComment, next)
		if (agentRejection) return agentRejection
	}
	return null
}

/**
 * Guard note text attribution, so a note can't claim an edit in someone else's name.
 *
 * Still an authorizer, not part of `checkFileRecords`: it re-stamps imported notes on create,
 * and a check can't rewrite a record.
 */
export const authorizeFileRecord = {
	shape: authorizeShape,
} satisfies TLRecordAuthorizers<FileRecord, SessionMeta>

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
