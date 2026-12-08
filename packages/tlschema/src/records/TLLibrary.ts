import {
	BaseRecord,
	createMigrationSequence,
	createRecordMigrationSequence,
	createRecordType,
	RecordId,
	SerializedSchema,
} from '@tldraw/store'
import { getIndices, IndexKey, JsonObject } from '@tldraw/utils'
import { T } from '@tldraw/validate'
import { idValidator } from '../misc/id-validator'
import { TLAssetId } from './TLAsset'
import { TLBinding } from './TLBinding'
import { CustomRecordInfo } from './TLCustomRecord'
import { TLShape, TLShapeId } from './TLShape'
import { TLUser } from './TLUser'

/** @public */
export type TLLibraryId = RecordId<TLLibrary>

/**
 * A named list of items. Where it is stored is up to the source that provides it.
 *
 * Libraries kept in a document are opt-in: register `librarySchemaRecords` with
 * `createTLSchema({ records })` on the server and the matching `records` option on the client.
 *
 * @public
 */
export interface TLLibrary extends BaseRecord<'library', TLLibraryId> {
	name: string
	/**
	 * Who the library belongs to, such as a user or a workspace, as the source names them in
	 * `LibrarySource.getLibraryOwners`. What an owner is stays up to the source. Left out by
	 * sources that don't track owners.
	 */
	ownerId?: string
	/**
	 * The library this one is inside, which holds it alongside its own items. Left out for a
	 * library at the top level. A library and everything inside it share one owner, and a library
	 * is never inside itself.
	 */
	parentId?: TLLibraryId
	meta: JsonObject
}

/**
 * An item's preview: one image for every colour mode, or a light and a dark one for apps that have
 * both. `Src` is what names each image: an asset id on a stored item, a URL on a listed one, a
 * `Blob` when adding one.
 *
 * @public
 */
export type TLLibraryThumbnail<Src = string> = Src | { light: Src; dark: Src }

/** @public */
export type TLLibraryItemId = RecordId<TLLibraryItemRecord>

/**
 * An item as a record in a document's store. Its thumbnail names image asset records in the same
 * store, so the images are uploaded, synced and copied like any other asset in the document. Its
 * content is a separate {@link TLLibraryItemContentRecord}, so listing a library never reads
 * shapes.
 *
 * @public
 */
export interface TLLibraryItemRecord extends BaseRecord<'library-item', TLLibraryItemId> {
	libraryId: TLLibraryId
	/**
	 * Where the item comes among its library's items, lowest first. No two items in a library share
	 * one.
	 */
	index: IndexKey
	/** Left out when nobody has named the item. When present it is never blank. */
	name?: string
	/** Left out when the item has no thumbnail. */
	thumbnail?: TLLibraryThumbnail<TLAssetId>
	/** When the item was saved, in milliseconds since the epoch. */
	createdAt?: number
	/** Always 1 for now: items aren't replaced. To change one, delete it and add it again. */
	version: number
	meta: JsonObject
}

/** @public */
export type TLLibraryItemContentRecordId = RecordId<TLLibraryItemContentRecord>

/**
 * An item's content, as a record of its own, keyed by the item's id (see
 * {@link createLibraryItemContentId}) so finding it needs no index.
 *
 * Assets are not copied in: `assetIds` names asset records in the same store, so whatever the
 * document does with its assets happens to these too. The shapes stay at the schema they were
 * saved with, in `content.schema`, and are migrated when the content is loaded.
 *
 * @public
 */
export interface TLLibraryItemContentRecord extends BaseRecord<
	'library-item-content',
	TLLibraryItemContentRecordId
> {
	itemId: TLLibraryItemId
	content: {
		shapes: TLShape[]
		bindings?: TLBinding[]
		rootShapeIds: TLShapeId[]
		schema: SerializedSchema
		users?: TLUser[]
	}
	assetIds: TLAssetId[]
	meta: JsonObject
}

/** @public */
export type TLLibraryRecord = TLLibrary | TLLibraryItemRecord | TLLibraryItemContentRecord

/**
 * The library record types by type name, for a host to add to `TLGlobalRecordPropsMap` so that
 * `TLRecord` includes them. Do so only where the store registers {@link librarySchemaRecords}:
 * the types then match what the store holds.
 *
 * @example
 * ```ts
 * const schema = createTLSchema({ records: librarySchemaRecords })
 *
 * declare module 'tldraw' {
 * 	interface TLGlobalRecordPropsMap extends TLLibraryRecordPropsMap {}
 * }
 *
 * editor.store.query.records('library-item') // typed as TLLibraryItemRecord
 * ```
 *
 * @public
 */
export interface TLLibraryRecordPropsMap {
	library: TLLibrary
	'library-item': TLLibraryItemRecord
	'library-item-content': TLLibraryItemContentRecord
}

const nonEmptyString = T.string.check((value) => {
	if (value.trim().length === 0) throw new T.ValidationError('Expected a non-empty string')
})

const assetIdValidator = idValidator<TLAssetId>('asset')

/** @internal */
export const libraryValidator: T.Validator<TLLibrary> = T.object({
	id: idValidator<TLLibraryId>('library'),
	typeName: T.literal('library'),
	name: nonEmptyString,
	ownerId: nonEmptyString.optional(),
	parentId: idValidator<TLLibraryId>('library').optional(),
	meta: T.jsonValue as T.ObjectValidator<JsonObject>,
})

/** @internal */
export const libraryItemRecordValidator: T.Validator<TLLibraryItemRecord> = T.object({
	id: idValidator<TLLibraryItemId>('library-item'),
	typeName: T.literal('library-item'),
	libraryId: idValidator<TLLibraryId>('library'),
	index: T.indexKey,
	name: nonEmptyString.optional(),
	thumbnail: T.or(
		assetIdValidator,
		T.object({ light: assetIdValidator, dark: assetIdValidator })
	).optional(),
	createdAt: T.number.optional(),
	version: T.positiveInteger,
	meta: T.jsonValue as T.ObjectValidator<JsonObject>,
})

// Only the envelope is checked. The records inside are at the schema they were saved with, and
// are migrated and validated against the app's schema when the content is loaded.
const storedContentValidator = T.object({
	shapes: T.arrayOf(T.unknownObject),
	bindings: T.arrayOf(T.unknownObject).optional(),
	rootShapeIds: T.arrayOf(idValidator<TLShapeId>('shape')),
	schema: T.unknownObject,
	users: T.arrayOf(T.unknownObject).optional(),
}) as T.Validator<unknown> as T.Validator<TLLibraryItemContentRecord['content']>

/** @internal */
export const libraryItemContentValidator: T.Validator<TLLibraryItemContentRecord> = T.object({
	id: idValidator<TLLibraryItemContentRecordId>('library-item-content'),
	typeName: T.literal('library-item-content'),
	itemId: idValidator<TLLibraryItemId>('library-item'),
	content: storedContentValidator,
	assetIds: T.arrayOf(assetIdValidator),
	meta: T.jsonValue as T.ObjectValidator<JsonObject>,
})

/**
 * Guard migrations, as for comments: each sequence starts with an identity migration that has no
 * `down`, so a session whose schema predates the library types is rejected with CLIENT_TOO_OLD
 * instead of being sent records its store can't represent.
 */
function createLibraryGuardMigrations(typeName: TLLibraryRecord['typeName']) {
	return createRecordMigrationSequence({
		sequenceId: `com.tldraw.${typeName}`,
		recordType: typeName,
		retroactive: true,
		sequence: [{ id: `com.tldraw.${typeName}/1`, up: (record) => record }],
	})
}

const libraryItemMigrations = createMigrationSequence({
	sequenceId: 'com.tldraw.library-item',
	retroactive: true,
	sequence: [
		{
			id: 'com.tldraw.library-item/1',
			scope: 'record',
			filter: (record) => record.typeName === 'library-item',
			up: (record) => record,
		},
		{
			// Storage-scoped because each item's index depends on its library's other items. Not
			// 'store': this runs on every existing board (it's retroactive), and a store-scoped
			// migration copies and deep-compares the whole document, which a large board can't
			// afford in a Durable Object. Items saved before items had an index keep the order they
			// were listed in: the order they were saved, then by id. With no down, a session whose
			// schema predates this is rejected as too old instead of being sent items it would list
			// in a different order.
			id: 'com.tldraw.library-item/2',
			scope: 'storage',
			up: (storage) => {
				const byLibrary = new Map<string, any[]>()
				for (const record of storage.values() as Iterable<any>) {
					if (record.typeName !== 'library-item' || record.index !== undefined) continue
					const items = byLibrary.get(record.libraryId)
					if (items) items.push(record)
					else byLibrary.set(record.libraryId, [record])
				}
				// Written after iterating: a live iterator (e.g. SQLite) can revisit updated records.
				for (const items of byLibrary.values()) {
					items.sort(
						(a, b) =>
							(a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
					)
					const indices = getIndices(items.length - 1)
					items.forEach((item, i) => {
						storage.set(item.id, { ...item, index: indices[i] })
					})
				}
			},
		},
	],
})

/**
 * The record type for libraries. A library source uses it to create libraries and their ids.
 *
 * @example
 * ```ts
 * const library = LibraryRecordType.create({ name: 'Wireframes' })
 * ```
 *
 * @public
 */
export const LibraryRecordType = createRecordType<TLLibrary>('library', {
	validator: libraryValidator,
	scope: 'document',
}).withDefaultProperties(() => ({ meta: {} }))

/** @internal */
export const LibraryItemContentRecordType = createRecordType<TLLibraryItemContentRecord>(
	'library-item-content',
	{ validator: libraryItemContentValidator, scope: 'document' }
).withDefaultProperties(() => ({ meta: {} }))

/**
 * The `records` map to pass to `createTLSchema` / the client `records` option so a document can
 * hold libraries. Register the types together, and identically on both sides of a connection.
 *
 * @public
 */
export const librarySchemaRecords = {
	library: {
		scope: 'document',
		validator: libraryValidator,
		migrations: createLibraryGuardMigrations('library'),
		createDefaultProperties: () => ({ meta: {} }),
	},
	'library-item': {
		scope: 'document',
		validator: libraryItemRecordValidator,
		migrations: libraryItemMigrations,
		createDefaultProperties: () => ({ version: 1, meta: {} }),
	},
	'library-item-content': {
		scope: 'document',
		validator: libraryItemContentValidator,
		migrations: createLibraryGuardMigrations('library-item-content'),
		createDefaultProperties: () => ({ meta: {} }),
	},
} satisfies Record<TLLibraryRecord['typeName'], CustomRecordInfo>

/**
 * The id of an item's content record: the item's own id, under the content type.
 *
 * @internal
 */
export function createLibraryItemContentId(itemId: TLLibraryItemId): TLLibraryItemContentRecordId {
	return LibraryItemContentRecordType.createId(itemId.slice('library-item:'.length))
}
