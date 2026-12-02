import type { TLOnBeforeCommit, TLRejection } from '@tldraw/tlschema'
import { can } from './roles'
import type { TlaFile } from './tlaSchema'

/**
 * Everything someone can do in a file. The canvas ones are the SDK's `TLPermission` names, so the
 * room, the editor's UI and the app's own checks ask one vocabulary. Roles grant subsets of these.
 */
export const filePermissions = [
	'create-shapes',
	'edit-shapes',
	'delete-shapes',
	'create-page',
	'edit-page',
	'delete-page',
	'comment',
	'manage-file', // rename, share, move, delete
] as const

export type FilePermission = (typeof filePermissions)[number]

/**
 * What each file role can do, in the shape of `roles.ts`. A file role is never stored: it is
 * derived by {@link getFileRole} from the file's sharing and the user's workspace role.
 */
const fileRoles = {
	viewer: [],
	editor: [
		'create-shapes',
		'edit-shapes',
		'delete-shapes',
		'create-page',
		'edit-page',
		'delete-page',
		'comment',
	],
	member: filePermissions,
} satisfies Record<string, readonly FilePermission[]>

export type FileRole = keyof typeof fileRoles

/**
 * A user's role in a file, or null if they can't open it. `role` is their role in the workspace
 * that owns the file (`file.owningGroupId`); otherwise a guest is judged as the owner of their own
 * home workspace. `sharedLinkType` has legacy values in it, so anything but `edit` is a viewer.
 */
export function getFileRole(
	file: Pick<TlaFile, 'shared' | 'sharedLinkType'>,
	role: string | null | undefined
): FileRole | null {
	if (can(role, 'accessFiles')) return 'member'
	if (!file.shared) return null
	return file.sharedLinkType === 'edit' ? 'editor' : 'viewer'
}

export function getFilePermissions(fileRole: FileRole | null): readonly FilePermission[] {
	return fileRole ? fileRoles[fileRole] : []
}

export function canInFile(fileRole: FileRole | null, permission: FilePermission): boolean {
	return getFilePermissions(fileRole).includes(permission)
}

const COMMENT_TYPES: ReadonlySet<string> = new Set([
	'comment-thread',
	'comment',
	'comment-reaction',
])

/**
 * The file's diff check, run by the room on each push and by the editor on each operation. Each
 * changed record needs a permission, and the commit is rejected with the first one the session
 * lacks.
 */
export function checkFileCommit({
	diff,
	userId,
	permissions,
}: Parameters<TLOnBeforeCommit<any>>[0]): TLRejection | null {
	// A room that names no permissions (a legacy room) gates on `isReadonly` alone.
	if (!permissions) return null
	const changes = [
		...Object.values(diff.added).map((r) => ['create', r.typeName, r.id] as const),
		...Object.values(diff.updated).map(([from]) => ['edit', from.typeName, from.id] as const),
		...Object.values(diff.removed).map((r) => ['delete', r.typeName, r.id] as const),
	]
	for (const [change, typeName, id] of changes) {
		// A person's own name and colour; otherwise a viewer's join is rejected.
		if (typeName === 'user' && change !== 'delete' && id === `user:${userId}`) continue
		let permission: FilePermission
		if (COMMENT_TYPES.has(typeName)) {
			permission = 'comment'
		} else if (typeName === 'shape' || typeName === 'asset') {
			permission = `${change}-shapes`
		} else if (typeName === 'page') {
			permission = `${change}-page`
		} else if (typeName === 'document') {
			permission = 'edit-page'
		} else {
			// Bindings, and any type added later; otherwise it is open to viewers.
			permission = 'edit-shapes'
		}
		if (!permissions.includes(permission)) return { reason: permission }
	}
	return null
}
