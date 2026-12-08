import type { RecordsDiff, UnknownRecord } from '@tldraw/store'
import { commentSchemaRecords, type TLRejection } from '@tldraw/tlschema'
import { can } from './roles'
import type { TlaFile } from './tlaSchema'

/**
 * A viewer can change nothing in a file, a commenter can only comment, and an editor can change
 * the canvas and comment.
 */
export type FileRole = 'viewer' | 'commenter' | 'editor'

/**
 * A user's role in a file, or null if they can't open it. A file role is never stored: it is
 * derived from the file's sharing and `role`, the user's role in the workspace that owns the file.
 * `sharedLinkType` has legacy values in it, so anything but `edit` and `comment` is a viewer.
 */
export function getFileRole(
	file: Pick<TlaFile, 'shared' | 'sharedLinkType'>,
	role: string | null | undefined
): FileRole | null {
	if (can(role, 'accessFiles')) return 'editor'
	if (!file.shared) return null
	if (file.sharedLinkType === 'edit') return 'editor'
	return file.sharedLinkType === 'comment' ? 'commenter' : 'viewer'
}

/** `fileRole` is a string because it crosses the wire; a role this build doesn't know can't edit. */
export function canEditFile(fileRole: string | null): boolean {
	return fileRole === 'editor'
}

export function canCommentFile(fileRole: string | null): boolean {
	return fileRole === 'commenter' || fileRole === 'editor'
}

const COMMENT_TYPES: ReadonlySet<string> = new Set(Object.keys(commentSchemaRecords))

/**
 * The rule the editor runs before each commit: a viewer changes nothing but their own `user`
 * record, and a commenter changes that and comments.
 */
export function onBeforeCommit({
	diff,
	userId,
	role,
}: {
	diff: RecordsDiff<UnknownRecord>
	userId: string | null
	role: string | null
}): TLRejection | null {
	// Not told a role, as in a legacy room; `isReadonly` gates those.
	if (role === null || canEditFile(role)) return null
	const commenter = canCommentFile(role)
	const changed = [
		...Object.values(diff.added),
		...Object.values(diff.updated).map(([from]) => from),
		...Object.values(diff.removed),
	]
	for (const record of changed) {
		if (commenter && COMMENT_TYPES.has(record.typeName)) continue
		// A person's own name and colour; otherwise a viewer's join is rejected.
		const isOwnUser = userId !== null && record.id === `user:${userId}`
		if (isOwnUser && !(record.id in diff.removed)) continue
		return { reason: commenter ? 'commenters cannot edit' : 'viewers cannot edit' }
	}
	return null
}
