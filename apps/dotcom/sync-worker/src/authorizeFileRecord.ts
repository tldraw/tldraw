import {
	FileRole,
	MCP_AGENT_COMMENT_META_KEY,
	canCommentFile,
	canEditFile,
} from '@tldraw/dotcom-shared'
import { createCommentAuthorizers } from '@tldraw/sync-collaboration'
import { TLRecordAuthorizer, TLRecordAuthorizers } from '@tldraw/sync-core'
import {
	TLComment,
	TLCommentReaction,
	TLCommentThread,
	TLNoteShape,
	TLRecord,
	TLShape,
} from '@tldraw/tlschema'
import { isEqual } from '@tldraw/utils'

/** Per-session metadata attached to each socket: the local store id, the authenticated user (if any) and the file role. */
export interface SessionMeta {
	storeId: string
	userId: string | null
	// Absent on a legacy room, and on a socket attached before roles.
	role?: FileRole | null
}

/**
 * The role a push is judged by. A user's sessions can disagree while a sharing change lands, so
 * the weakest wins. Null when none has a role, as in a legacy room.
 */
export function getRoleForUser(
	sessions: readonly { meta: SessionMeta }[],
	userId: string | null
): FileRole | null {
	const roles = sessions.filter((s) => s.meta.userId === userId).map((s) => s.meta.role)
	return (
		roles.find((role) => role && !canCommentFile(role)) ??
		roles.find((role) => role && !canEditFile(role)) ??
		roles.find((role) => role) ??
		null
	)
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

const commentAuthorizers = createCommentAuthorizers<SessionMeta>({
	getUserId: (session) => session.meta.userId,
	// A session with a role is never read-only in the room; otherwise a viewer could comment.
	canComment: ({ isReadonly, meta }) => (meta.role ? canCommentFile(meta.role) : !isReadonly),
})

function getAgentMeta(comment: TLComment): unknown {
	return (comment.meta as Record<string, unknown>)[MCP_AGENT_COMMENT_META_KEY]
}

/**
 * `meta.mcpAgent` is what badges a comment as an agent's, and only the MCP server's own write may
 * put it there; without this, anyone could post a comment that reads as an agent's on their behalf,
 * or relabel their own. A client write may keep it unchanged or drop it, but not add or change it.
 * The MCP write stamps it after this check (see `planMcpComment`); server-side writes skip the
 * authorizers anyway.
 */
const authorizeComment: TLRecordAuthorizer<TLComment, SessionMeta> = (args) => {
	const after = args.type === 'delete' ? undefined : getAgentMeta(args.next)
	if (after !== undefined) {
		if (args.type === 'create') return null
		if (args.type === 'update' && !isEqual(after, getAgentMeta(args.prev))) return null
	}
	return commentAuthorizers.comment!(args)
}

/**
 * Force comment, thread, and reaction authorship from the session's identity (via the shared
 * commenting authorizers), and guard note text attribution, so nothing can be posted, pinned,
 * or reacted in someone else's name, or badged as an agent's.
 */
export const authorizeFileRecord = {
	...commentAuthorizers,
	comment: authorizeComment,
	shape: authorizeShape,
} satisfies TLRecordAuthorizers<FileRecord, SessionMeta>
