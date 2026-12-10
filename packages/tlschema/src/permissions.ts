import { TLPage } from './records/TLPage'
import { TLCreateShapePartial, TLShape } from './records/TLShape'

/**
 * The permissions that the default UI checks, and the data that each one gets.
 *
 * The data holds the shapes or pages that the action writes. If deleting a group also deletes its
 * children, the children are in the data too.
 *
 * If a caller leaves the data out, it asks whether the user can do the action at all. For example,
 * the toolbar asks `delete-shapes` with no data to decide whether to show the eraser. Handlers must
 * allow or reject this case too.
 *
 * To add your own permissions, extend this interface with `declare module '@tldraw/tlschema'`.
 *
 * @public
 */
export interface TLPermissions {
	/** Create shapes. A partial can hold only a type, for example from a toolbar tool. */
	'create-shapes': { shapes: TLCreateShapePartial[] }
	'update-shapes': { shapes: TLShape[] }
	'delete-shapes': { shapes: TLShape[] }
	'create-pages': null
	'update-pages': { pages: TLPage[] }
	'delete-pages': { pages: TLPage[] }
}

/** @public */
export type TLPermission = keyof TLPermissions

/** @public */
export const shapePermissions = [
	'create-shapes',
	'update-shapes',
	'delete-shapes',
] as const satisfies readonly TLPermission[]

/** @public */
export const pagePermissions = [
	'create-pages',
	'update-pages',
	'delete-pages',
] as const satisfies readonly TLPermission[]

/**
 * Every built-in permission, to enumerate them. Permissions you add with `declare module` are not
 * in it.
 *
 * @public
 */
export const allPermissions = [...shapePermissions, ...pagePermissions] as const
