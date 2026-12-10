import type { RecordsDiff, UnknownRecord } from '@tldraw/store'
import {
	createLibraryItemContentId,
	createTLSchema,
	createTLStore,
	defaultBindingUtils,
	defaultShapeUtils,
	Editor,
	LibraryRecordType,
	librarySchemaRecords,
	type TLLibraryItemContentRecord,
	type TLOnBeforeCommit,
} from 'tldraw'
import { afterEach, describe, expect, it } from 'vitest'
import { BoardLibrarySource } from './BoardLibrarySource'
import { getLibraryChecks, getLibraryRejection, libraryPermissions } from './libraryChecks'
import type { TLLibraryCheck } from './LibrarySource'
import { LibraryItemRecordType, type TLLibraryItem, type TLLibraryItemContent } from './schema'

const shapes = LibraryRecordType.create({ name: 'Shapes' })
const icons = LibraryRecordType.create({ name: 'Icons' })
const item = LibraryItemRecordType.create({ libraryId: shapes.id, index: 'a1' as any })
const itemContent = {
	id: createLibraryItemContentId(item.id),
	typeName: 'library-item-content',
	itemId: item.id,
	content: { shapes: [], rootShapeIds: [], schema: {} as any },
	assetIds: [],
	meta: {},
} satisfies TLLibraryItemContentRecord

const none = { get: () => undefined }
const holding = (...records: UnknownRecord[]) => ({
	get: (id: string) => records.find((record) => record.id === id),
})

function diffOf(partial: {
	added?: UnknownRecord[]
	updated?: [UnknownRecord, UnknownRecord][]
	removed?: UnknownRecord[]
}): RecordsDiff<UnknownRecord> {
	const byId = <T>(entries: [string, T][]) => Object.fromEntries(entries) as any
	return {
		added: byId((partial.added ?? []).map((record) => [record.id, record])),
		updated: byId((partial.updated ?? []).map((pair) => [pair[0].id, pair])),
		removed: byId((partial.removed ?? []).map((record) => [record.id, record])),
	}
}

describe('getLibraryChecks', () => {
	it('needs nothing for a change without library records', () => {
		const shape = { id: 'shape:a', typeName: 'shape' } as UnknownRecord
		expect(
			getLibraryChecks({ diff: diffOf({ added: [shape] }), before: none, after: none })
		).toEqual([])
	})

	it('asks one check per permission, with the records each touches', () => {
		const nested = LibraryRecordType.create({ name: 'Nested', parentId: shapes.id })
		const renamed = { ...icons, name: 'Glyphs' }
		const diff = diffOf({
			added: [nested, item, itemContent],
			updated: [[icons, renamed]],
			removed: [shapes],
		})
		expect(getLibraryChecks({ diff, before: none, after: none })).toEqual([
			{ permission: 'create-libraries', data: { libraries: [{ parentId: shapes.id }] } },
			{ permission: 'update-libraries', data: { libraries: [icons] } },
			{ permission: 'delete-libraries', data: { libraries: [shapes] } },
			{ permission: 'create-library-items', data: { items: [item] } },
		] satisfies TLLibraryCheck[])
	})

	it('reads an item moved to another library as deleted from one and created in the other', () => {
		const moved = { ...item, libraryId: icons.id } as UnknownRecord
		const diff = diffOf({ updated: [[item, moved]] })
		expect(getLibraryChecks({ diff, before: none, after: none })).toEqual([
			{ permission: 'create-library-items', data: { items: [{ libraryId: icons.id }] } },
			{ permission: 'delete-library-items', data: { items: [item] } },
		])
	})

	it('reads a library moved inside another as created there', () => {
		const moved = { ...icons, parentId: shapes.id } as UnknownRecord
		const diff = diffOf({ updated: [[icons, moved]] })
		expect(getLibraryChecks({ diff, before: none, after: none })).toEqual([
			{ permission: 'create-libraries', data: { libraries: [{ parentId: shapes.id }] } },
			{ permission: 'update-libraries', data: { libraries: [icons] } },
		])
	})

	it('reads content changed alone as a change to its item', () => {
		const changed = { ...itemContent, assetIds: ['asset:a'] }
		const diff = diffOf({ updated: [[itemContent, changed]] })
		expect(getLibraryChecks({ diff, before: holding(item), after: holding(item) })).toEqual([
			{ permission: 'update-library-items', data: { items: [item] } },
		])
	})

	it('covers no content whose item is nowhere', () => {
		const diff = diffOf({ added: [itemContent] })
		expect(getLibraryChecks({ diff, before: none, after: none })).toBeNull()
		expect(getLibraryRejection({ diff, before: none, after: none }, () => true)).toEqual({
			reason: 'library-item-content without an item',
		})
	})
})

describe('getLibraryRejection', () => {
	const commit = { diff: diffOf({ removed: [item] }), before: none, after: none }

	it('allows what the rule allows', () => {
		expect(getLibraryRejection(commit, () => true)).toBeNull()
		expect(getLibraryRejection(commit, () => undefined)).toBeNull()
	})

	it('rejects with the permission, the rule’s own rejection, or an error', () => {
		expect(getLibraryRejection(commit, () => false)).toEqual({ reason: 'delete-library-items' })
		expect(getLibraryRejection(commit, () => ({ reason: 'viewers cannot edit' }))).toEqual({
			reason: 'viewers cannot edit',
		})
	})

	it('names every permission a source answers', () => {
		expect(libraryPermissions).toHaveLength(7)
	})
})

describe('one rule for the editor’s handlers and its commits', () => {
	let editor: Editor
	afterEach(() => editor.dispose())

	// An item can be deleted until it is named.
	const rule = (check: TLLibraryCheck) =>
		check.permission !== 'delete-library-items' ||
		!check.data ||
		check.data.items.every((item: TLLibraryItem) => item.name === undefined)

	it('refuses the write the UI would not offer', async () => {
		const onBeforeCommit: TLOnBeforeCommit = (commit) => getLibraryRejection(commit, rule)
		editor = new Editor({
			store: createTLStore({
				schema: createTLSchema({ records: librarySchemaRecords }),
				onBeforeCommit,
			}),
			shapeUtils: defaultShapeUtils,
			bindingUtils: defaultBindingUtils,
			tools: [],
			getContainer: () => document.body,
		})
		for (const permission of libraryPermissions) {
			editor.registerPermissionHandler(permission, (data) => rule({ permission, data } as any))
		}
		const rejections: string[] = []
		editor.on('commit-rejected', ({ reason }) => rejections.push(reason))

		const source = new BoardLibrarySource(editor)
		const library = await source.createLibrary('Shapes')
		const content: TLLibraryItemContent = {
			formatVersion: 1,
			content: { shapes: [], bindings: [], rootShapeIds: [], assets: [], schema: {} as any },
		}
		const [unnamed] = await source.addItems(library.id, [{ content }])
		const [named] = await source.addItems(library.id, [{ content, name: 'Card' }])

		expect(editor.can('delete-library-items', { items: [unnamed] })).toBe(true)
		expect(editor.can('delete-library-items', { items: [named] })).toBe(false)

		// A source's writes don't ask the handlers, so only the commit check stops this one.
		await source.deleteItem(named.id)
		await source.deleteItem(unnamed.id)
		await Promise.resolve()
		expect(source.getItems(library.id).map((i) => i.id)).toEqual([named.id])
		expect(rejections).toEqual(['delete-library-items'])
	})
})
