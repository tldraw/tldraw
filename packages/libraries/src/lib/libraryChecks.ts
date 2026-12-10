import type { RecordsDiff, UnknownRecord } from '@tldraw/store'
import {
	getRejection,
	type TLLibrary,
	type TLLibraryItemContentRecord,
	type TLLibraryItemRecord,
	type TLRecordReader,
	type TLRejection,
} from '@tldraw/tlschema'
import type { TLLibraryCheck, TLLibraryPermission } from './LibrarySource'
import type { TLLibraryItem } from './schema'

/**
 * Every library permission, to register one rule for all of them.
 *
 * @example
 * ```ts
 * for (const permission of libraryPermissions) {
 * 	editor.registerPermissionHandler(permission, (data) => mayChangeLibraries({ permission, data }))
 * }
 * ```
 *
 * @public
 */
export const libraryPermissions = [
	'create-libraries',
	'update-libraries',
	'delete-libraries',
	'create-library-items',
	'update-library-items',
	'delete-library-items',
	'update-document-libraries',
] as const satisfies readonly TLLibraryPermission[]

// A stored item names its thumbnail's assets where a listed one has URLs; a rule reads the rest.
const asItem = (record: TLLibraryItemRecord) => record as unknown as TLLibraryItem

/**
 * The library permissions a change to a document's records needs, with the records each one
 * touches. A changed record is passed as it was before the change. An item moved to another
 * library is deleted from one and created in the other, and a library moved inside another is
 * created there, as the libraries UI asks. Null if the change has library records no check covers.
 */
export function getLibraryChecks({
	diff,
	before,
	after,
}: {
	diff: RecordsDiff<UnknownRecord>
	before: TLRecordReader<any>
	after: TLRecordReader<any>
}): TLLibraryCheck[] | null {
	const newLibraries: { parentId?: TLLibrary['parentId'] }[] = []
	const updatedLibraries: TLLibrary[] = []
	const deletedLibraries: TLLibrary[] = []
	const newItems: { libraryId: TLLibraryItem['libraryId'] }[] = []
	const updatedItems = new Map<string, TLLibraryItem>()
	const deletedItems: TLLibraryItem[] = []
	const contents: TLLibraryItemContentRecord[] = []

	for (const record of Object.values(diff.added)) {
		if (record.typeName === 'library') {
			const { parentId } = record as TLLibrary
			newLibraries.push(parentId === undefined ? {} : { parentId })
		} else if (record.typeName === 'library-item') {
			newItems.push(asItem(record as TLLibraryItemRecord))
		} else if (record.typeName === 'library-item-content') {
			contents.push(record as TLLibraryItemContentRecord)
		}
	}
	for (const [from, to] of Object.values(diff.updated)) {
		if (from.typeName === 'library') {
			const { parentId } = to as TLLibrary
			updatedLibraries.push(from as TLLibrary)
			if (parentId !== undefined && parentId !== (from as TLLibrary).parentId) {
				newLibraries.push({ parentId })
			}
		} else if (from.typeName === 'library-item') {
			const item = asItem(from as TLLibraryItemRecord)
			const { libraryId } = to as TLLibraryItemRecord
			if (libraryId === item.libraryId) {
				updatedItems.set(item.id, item)
			} else {
				deletedItems.push(item)
				newItems.push({ libraryId })
			}
		} else if (from.typeName === 'library-item-content') {
			contents.push(from as TLLibraryItemContentRecord)
		}
	}
	for (const record of Object.values(diff.removed)) {
		if (record.typeName === 'library') {
			deletedLibraries.push(record as TLLibrary)
		} else if (record.typeName === 'library-item') {
			deletedItems.push(asItem(record as TLLibraryItemRecord))
		} else if (record.typeName === 'library-item-content') {
			contents.push(record as TLLibraryItemContentRecord)
		}
	}

	// Content has no permission of its own: it is added and deleted with its item, which the
	// checks above cover, and changing it alone changes the item.
	for (const { itemId } of contents) {
		if (itemId in diff.added || itemId in diff.removed) continue
		const item = before.get(itemId) ?? after.get(itemId)
		// Otherwise content with no item would be written unchecked.
		if (item?.typeName !== 'library-item') return null
		updatedItems.set(itemId, asItem(item))
	}

	const checks: TLLibraryCheck[] = []
	const add = (check: TLLibraryCheck, count: number) => {
		if (count > 0) checks.push(check)
	}
	add({ permission: 'create-libraries', data: { libraries: newLibraries } }, newLibraries.length)
	add(
		{ permission: 'update-libraries', data: { libraries: updatedLibraries } },
		updatedLibraries.length
	)
	add(
		{ permission: 'delete-libraries', data: { libraries: deletedLibraries } },
		deletedLibraries.length
	)
	add({ permission: 'create-library-items', data: { items: newItems } }, newItems.length)
	add(
		{ permission: 'update-library-items', data: { items: [...updatedItems.values()] } },
		updatedItems.size
	)
	add({ permission: 'delete-library-items', data: { items: deletedItems } }, deletedItems.length)
	return checks
}

/**
 * Checks the library records in a change against one rule, for a host's `onBeforeCommit`, on the
 * editor or in the sync room. The rule is asked once for each library permission the change needs,
 * with the records it touches, as the editor's permission handlers are. Null if the rule allows
 * all of them, or the change has no library records.
 *
 * Use the same rule for the editor's handlers (see {@link libraryPermissions}), so that the UI
 * offers what the room accepts.
 *
 * @example
 * ```ts
 * const room = new TLSocketRoom({
 * 	onBeforeCommit: (commit) =>
 * 		getLibraryRejection(commit, (check) => mayChangeLibraries(check, roleOf(commit.userId))),
 * })
 * ```
 *
 * @param commit - What `onBeforeCommit` was given.
 * @param can - Returns nothing, `null` or `true` to allow, and `false` or a rejection to reject. A
 * check it refuses with `false` is rejected with the permission as the reason.
 *
 * @public
 */
export function getLibraryRejection(
	commit: {
		diff: RecordsDiff<UnknownRecord>
		before: TLRecordReader<any>
		after: TLRecordReader<any>
	},
	can: (check: TLLibraryCheck) => void | null | boolean | TLRejection
): TLRejection | null {
	const checks = getLibraryChecks(commit)
	if (!checks) return { reason: 'library-item-content without an item' }
	for (const check of checks) {
		const result = getRejection(
			() => can(check),
			(error) => console.error(error)
		)
		if (result) return result.reason === 'rejected' ? { reason: check.permission } : result
	}
	return null
}
