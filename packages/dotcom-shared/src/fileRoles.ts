import type { TLOnBeforeCommit, TLRejection } from '@tldraw/tlschema'
import { can } from './roles'
import type { TlaFile } from './tlaSchema'

/** A viewer can change nothing in a file; an editor can change the canvas and comment. */
export type FileRole = 'viewer' | 'editor'

/**
 * A user's role in a file, or null if they can't open it. A file role is never stored: it is
 * derived from the file's sharing and `role`, the user's role in the workspace that owns the file.
 * `sharedLinkType` has legacy values in it, so anything but `edit` is a viewer.
 */
export function getFileRole(
	file: Pick<TlaFile, 'shared' | 'sharedLinkType'>,
	role: string | null | undefined
): FileRole | null {
	if (can(role, 'accessFiles')) return 'editor'
	if (!file.shared) return null
	return file.sharedLinkType === 'edit' ? 'editor' : 'viewer'
}

/** `fileRole` is a string because it crosses the wire; a role this build doesn't know can't edit. */
export function canEditFile(fileRole: string | null): boolean {
	return fileRole === 'editor'
}

/**
 * The file's diff check, run by the editor on each operation; the room enforces with `isReadonly`.
 * An editor's commit passes, and anyone else's is rejected.
 */
export function checkFileCommit({
	diff,
	userId,
	role,
}: Pick<Parameters<TLOnBeforeCommit<any>>[0], 'diff' | 'userId'> & {
	role: string | null
}): TLRejection | null {
	// Not told a role, as in a legacy room; `isReadonly` gates those.
	if (role === null || canEditFile(role)) return null
	// A person's own name and colour; otherwise a viewer's join is rejected.
	const written = [...Object.keys(diff.added), ...Object.keys(diff.updated)]
	const isOwnUserRecord =
		userId !== null &&
		Object.keys(diff.removed).length === 0 &&
		written.every((id) => id === `user:${userId}`)
	return isOwnUserRecord ? null : { reason: 'read-only' }
}
