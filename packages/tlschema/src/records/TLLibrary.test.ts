import { IndexKey } from '@tldraw/utils'
import { describe, expect, it } from 'vitest'
import { createTLSchema } from '../createTLSchema'
import { AssetRecordType } from './TLAsset'
import {
	LibraryItemContentRecordType,
	libraryItemContentValidator,
	libraryItemRecordValidator,
	LibraryRecordType,
	librarySchemaRecords,
	libraryValidator,
	createLibraryItemContentId,
	TLLibraryItemId,
	TLLibraryItemRecord,
	TLLibraryRecord,
	TLLibraryRecordPropsMap,
} from './TLLibrary'
import { TLShapeId } from './TLShape'

const libraryId = LibraryRecordType.createId('wireframes')
const itemId = 'library-item:card' as TLLibraryItemId
const shapeId = 'shape:box' as TLShapeId

describe('libraryValidator', () => {
	const library = LibraryRecordType.create({ id: libraryId, name: 'Wireframes' })

	it('accepts a library', () => {
		expect(libraryValidator.validate(library)).toEqual(library)
	})

	it('accepts an owner, but not a blank one', () => {
		expect(libraryValidator.validate({ ...library, ownerId: 'acme' })).toEqual({
			...library,
			ownerId: 'acme',
		})
		expect(() => libraryValidator.validate({ ...library, ownerId: ' ' })).toThrow()
	})

	it('accepts a parent library, but not an id of another type', () => {
		const parentId = LibraryRecordType.createId('ui-kit')
		expect(libraryValidator.validate({ ...library, parentId })).toEqual({ ...library, parentId })
		expect(() => libraryValidator.validate({ ...library, parentId: 'ui-kit' })).toThrow()
		expect(() =>
			libraryValidator.validate({ ...library, parentId: 'library-item:ui-kit' })
		).toThrow()
	})

	it('rejects a readOnly flag, which a library no longer has', () => {
		expect(() => libraryValidator.validate({ ...library, readOnly: true })).toThrow()
	})

	it('rejects a blank name', () => {
		expect(() => libraryValidator.validate({ ...library, name: '  ' })).toThrow()
	})

	it('rejects an id that is not a library id', () => {
		expect(() => libraryValidator.validate({ ...library, id: 'wireframes' })).toThrow()
	})

	it('rejects unknown properties', () => {
		expect(() => libraryValidator.validate({ ...library, color: 'red' })).toThrow()
	})
})

describe('libraryItemRecordValidator', () => {
	const item: TLLibraryItemRecord = {
		id: itemId,
		typeName: 'library-item',
		libraryId,
		index: 'a1' as IndexKey,
		name: 'Card',
		thumbnail: {
			light: AssetRecordType.createId('light'),
			dark: AssetRecordType.createId('dark'),
		},
		version: 1,
		meta: {},
	}

	it('accepts an item whose thumbnail names one asset or a light and dark pair', () => {
		expect(libraryItemRecordValidator.validate(item)).toEqual(item)
		const withOne = { ...item, thumbnail: AssetRecordType.createId('one') }
		expect(libraryItemRecordValidator.validate(withOne)).toEqual(withOne)
		const { thumbnail: _thumbnail, ...without } = item
		expect(libraryItemRecordValidator.validate(without)).toEqual(without)
	})

	it('rejects a thumbnail that is a URL rather than an asset id', () => {
		expect(() =>
			libraryItemRecordValidator.validate({ ...item, thumbnail: 'https://x/t.png' })
		).toThrow()
		expect(() =>
			libraryItemRecordValidator.validate({
				...item,
				thumbnail: { light: 'data:image/png;base64,AA', dark: 'data:image/png;base64,AA' },
			})
		).toThrow()
	})

	it('rejects a blank name and a library id that is not a library id', () => {
		expect(() => libraryItemRecordValidator.validate({ ...item, name: ' ' })).toThrow()
		expect(() =>
			libraryItemRecordValidator.validate({ ...item, libraryId: 'wireframes' })
		).toThrow()
	})
})

describe('libraryItemContentValidator', () => {
	const content = LibraryItemContentRecordType.create({
		id: createLibraryItemContentId(itemId),
		itemId,
		content: {
			shapes: [{ id: shapeId, type: 'geo', x: 0, y: 0, props: {} } as any],
			rootShapeIds: [shapeId],
			schema: createTLSchema().serialize(),
		},
		assetIds: [AssetRecordType.createId('photo')],
	})

	it('accepts content that names its assets', () => {
		expect(libraryItemContentValidator.validate(content)).toEqual(content)
	})

	it('rejects content that carries its assets inline', () => {
		expect(() =>
			libraryItemContentValidator.validate({
				...content,
				content: { ...content.content, assets: [] },
			})
		).toThrow()
	})

	it('rejects asset ids and root shape ids of the wrong type', () => {
		expect(() =>
			libraryItemContentValidator.validate({ ...content, assetIds: ['shape:box'] })
		).toThrow()
		expect(() =>
			libraryItemContentValidator.validate({
				...content,
				content: { ...content.content, rootShapeIds: ['page:1'] },
			})
		).toThrow()
	})
})

describe('createLibraryItemContentId', () => {
	it("keys an item's content by the item's id", () => {
		expect(createLibraryItemContentId(itemId)).toBe('library-item-content:card')
	})
})

describe('schema registration', () => {
	const schema = createTLSchema({ records: librarySchemaRecords })

	it('registers the three record types as document records', () => {
		const types = schema.types as Record<string, { scope: string } | undefined>
		expect(types['library']?.scope).toBe('document')
		expect(types['library-item']?.scope).toBe('document')
		expect(types['library-item-content']?.scope).toBe('document')
	})

	describe('items saved before items had an index', () => {
		const older = {
			...schema.serialize(),
			sequences: { ...schema.serialize().sequences, 'com.tldraw.library-item': 1 },
		}
		const otherLibraryId = LibraryRecordType.createId('icons')
		const legacyItem = (id: string, library: typeof libraryId, createdAt?: number) => ({
			id: `library-item:${id}`,
			typeName: 'library-item',
			libraryId: library,
			...(createdAt === undefined ? {} : { createdAt }),
			version: 1,
			meta: {},
		})

		it("gives each library's items distinct indices, in the order they were saved, then by id", () => {
			const items = [
				legacyItem('c', libraryId, 2),
				legacyItem('b', libraryId, 1),
				legacyItem('a', libraryId, 2),
				legacyItem('z', libraryId),
				legacyItem('x', otherLibraryId, 5),
			]
			const result = schema.migrateStoreSnapshot({
				store: Object.fromEntries(items.map((item) => [item.id, item])) as any,
				schema: older,
			})
			if (result.type !== 'success') throw new Error('migration failed')
			const indexOf = (id: string) => (result.value as any)[`library-item:${id}`].index
			expect(['z', 'b', 'a', 'c'].map(indexOf)).toEqual(['a1', 'a2', 'a3', 'a4'])
			expect(indexOf('x')).toBe('a1')
		})

		it('runs past the one-digit keys in order', () => {
			const items = Array.from({ length: 70 }, (_, i) => legacyItem(`i${i}`, libraryId, i))
			const result = schema.migrateStoreSnapshot({
				store: Object.fromEntries(items.map((item) => [item.id, item])) as any,
				schema: older,
			})
			if (result.type !== 'success') throw new Error('migration failed')
			const indices = items.map((item) => (result.value as any)[item.id].index as string)
			expect(new Set(indices).size).toBe(70)
			expect([...indices].sort()).toEqual(indices)
			for (const index of indices)
				expect(() =>
					libraryItemRecordValidator.validate({
						...legacyItem('v', libraryId),
						index,
					})
				).not.toThrow()
		})

		it("can't be migrated one record at a time, so a session that old is rejected", () => {
			const up = schema.migratePersistedRecord(legacyItem('a', libraryId) as any, older, 'up')
			expect(up.type).toBe('error')
			const item = { ...legacyItem('a', libraryId), index: 'a5' }
			expect(schema.migratePersistedRecord(item as any, older, 'down').type).toBe('error')
		})
	})

	it("can't send library records to a schema that predates them", () => {
		const library = LibraryRecordType.create({ id: libraryId, name: 'Wireframes' })
		const result = schema.migratePersistedRecord(
			library as any,
			createTLSchema().serialize(),
			'down'
		)
		expect(result.type).toBe('error')
	})
})

describe('TLLibraryRecordPropsMap', () => {
	it('names the record types librarySchemaRecords registers, each by its type name', () => {
		type Mapped = { [K in keyof TLLibraryRecordPropsMap]: TLLibraryRecordPropsMap[K]['typeName'] }
		const typeNames: Mapped = {
			library: 'library',
			'library-item': 'library-item',
			'library-item-content': 'library-item-content',
		}
		const record: TLLibraryRecord = {} as TLLibraryRecordPropsMap[keyof TLLibraryRecordPropsMap]
		expect(record).toBeDefined()
		expect(Object.keys(typeNames).sort()).toEqual(Object.keys(librarySchemaRecords).sort())
	})
})
