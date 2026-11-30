import { TLCreateShapePartial, TLPage, TLShape } from '@tldraw/tlschema'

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
}

/** @public */
export type TLPermission = keyof TLPermissions
