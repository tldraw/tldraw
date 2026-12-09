import {
	createComment,
	createCommentThreadId,
	PageRecordType,
	toRichText,
	LibraryRecordType,
	commentSchemaRecords,
	createTLSchema,
	TLRecord,
} from '@tldraw/tlschema'
import { describe, expect, it } from 'vitest'
import { fileSnapshotSchema } from '../fileSchema'
import { validateSnapshot } from './validateSnapshot'

const snapshotOf = (records: object[]) =>
	Object.fromEntries(records.map((r: any) => [r.id, r])) as Record<string, TLRecord>

describe('validateSnapshot', () => {
	it('accepts a board library', () => {
		const library = LibraryRecordType.create({ name: 'Wireframes' })
		const result = validateSnapshot({
			schema: createTLSchema().serialize(),
			snapshot: snapshotOf([library]),
		})
		expect(result).toEqual({ ok: true, value: { [library.id]: library } })
	})

	it('rejects a library that fails validation', () => {
		const library = { ...LibraryRecordType.create({ name: 'Wireframes' }), name: ' ' }
		const result = validateSnapshot({
			schema: createTLSchema().serialize(),
			snapshot: snapshotOf([library]),
		})
		expect(result.ok).toBe(false)
	})

	it('rejects a comment, which is never part of a document', () => {
		const comment = createComment({
			threadId: createCommentThreadId(),
			pageId: PageRecordType.createId(),
			authorId: 'user_1',
			body: toRichText('A real comment'),
		})
		const comments = createTLSchema({ records: commentSchemaRecords })
		expect(comments.getType('comment').validate(comment)).toEqual(comment)
		const result = validateSnapshot({
			schema: comments.serialize(),
			snapshot: snapshotOf([comment]),
		})
		expect(fileSnapshotSchema.types).not.toHaveProperty('comment')
		expect(result).toEqual({ ok: false, error: 'migration-error' })
	})
})
