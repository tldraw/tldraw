import { TLComment, TLCommentThread, TLCreateShapePartial, TLPage, TLShape } from '@tldraw/tlschema'

/**
 * The permissions that the UI asks about before it offers an action, with the data each one can
 * carry. The data is the minimum a handler needs, and a caller can leave it out, so a handler must
 * work without it. Add your own with `declare module '@tldraw/editor'`.
 *
 * @public
 */
export interface TLPermissions {
	/** Create shapes. A partial can hold only a type, for example from a toolbar tool. */
	'create-shapes': { shapes: TLCreateShapePartial[] }
	'edit-shapes': { shapes: TLShape[] }
	'delete-shapes': { shapes: TLShape[] }
	'create-page': null
	'edit-page': { page: TLPage }
	'delete-page': { page: TLPage }
	/** Start a thread, or reply to `thread`. */
	'add-comment': { thread?: TLCommentThread }
	'react-to-comment': { comment: TLComment }
	/** Resolve or reopen a thread. */
	'resolve-comment-thread': { thread: TLCommentThread }
	'edit-comment': { comment: TLComment }
	'delete-comment': { comment: TLComment }
	'delete-comment-thread': { thread: TLCommentThread }
}

/** @public */
export type TLPermission = keyof TLPermissions

/** @public */
export const shapePermissions = [
	'create-shapes',
	'edit-shapes',
	'delete-shapes',
] as const satisfies readonly TLPermission[]

/** @public */
export const pagePermissions = [
	'create-page',
	'edit-page',
	'delete-page',
] as const satisfies readonly TLPermission[]

/** @public */
export const commentPermissions = [
	'add-comment',
	'react-to-comment',
	'resolve-comment-thread',
	'edit-comment',
	'delete-comment',
	'delete-comment-thread',
] as const satisfies readonly TLPermission[]

/**
 * Every built-in permission, to enumerate them. Permissions you add with `declare module` are not
 * in it.
 *
 * @public
 */
export const defaultPermissions = [
	...shapePermissions,
	...pagePermissions,
	...commentPermissions,
] as const
