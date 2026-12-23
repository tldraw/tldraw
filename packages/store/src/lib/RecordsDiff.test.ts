import { describe, expect, it } from 'vitest'
import { BaseRecord, RecordId } from './BaseRecord'
import {
	RecordsDiff,
	createEmptyRecordsDiff,
	isRecordsDiffEmpty,
	reverseRecordsDiff,
	squashRecordDiffs,
	squashRecordDiffsMutable,
} from './RecordsDiff'

// Tests for SPEC.md §4 (RecordsDiff).
// Rule IDs like [D3] in test names refer to that document.

interface Book extends BaseRecord<'book', RecordId<Book>> {
	title: string
}

function book(id: string, title: string): Book {
	return { id: id as RecordId<Book>, typeName: 'book', title }
}

function diff(
	added: Record<string, Book> = {},
	updated: Record<string, [Book, Book]> = {},
	removed: Record<string, Book> = {}
): RecordsDiff<Book> {
	return { added, updated, removed } as RecordsDiff<Book>
}

describe('empty diffs (D)', () => {
	it('[D1] createEmptyRecordsDiff returns a diff with empty collections', () => {
		expect(createEmptyRecordsDiff()).toEqual({ added: {}, updated: {}, removed: {} })
	})

	it('[D1] isRecordsDiffEmpty is true exactly when all three collections are empty', () => {
		expect(isRecordsDiffEmpty(createEmptyRecordsDiff())).toBe(true)

		expect(isRecordsDiffEmpty(diff({ 'book:1': book('book:1', 'a') }))).toBe(false)
		expect(
			isRecordsDiffEmpty(diff({}, { 'book:1': [book('book:1', 'a'), book('book:1', 'b')] }))
		).toBe(false)
		expect(isRecordsDiffEmpty(diff({}, {}, { 'book:1': book('book:1', 'a') }))).toBe(false)
	})
})

describe('reversing diffs (D)', () => {
	it('[D2] swaps added and removed and reverses updated pairs', () => {
		const added = book('book:1', 'Added')
		const from = book('book:2', 'Old')
		const to = book('book:2', 'New')
		const removed = book('book:3', 'Removed')

		const reversed = reverseRecordsDiff(
			diff({ 'book:1': added }, { 'book:2': [from, to] }, { 'book:3': removed })
		)

		expect(reversed).toEqual(
			diff({ 'book:3': removed }, { 'book:2': [to, from] }, { 'book:1': added })
		)
	})
})

describe('squashing diffs (D)', () => {
	it('combines edits without repeatedly enumerating the accumulated records', () => {
		const target = diff()
		const scanned = new Set<object>()
		const trap: ProxyHandler<typeof target.added> = {
			ownKeys(records) {
				const keys = Reflect.ownKeys(records)
				if (keys.length) {
					expect(scanned.has(records)).toBe(false)
					scanned.add(records)
				}
				return keys
			},
		}
		target.added = new Proxy(target.added, trap)
		target.removed = new Proxy(target.removed, trap)
		const a = book('book:a', 'A')
		const b = book('book:b', 'B')
		const revised = { ...a, title: 'Revised' }
		const delta = squashRecordDiffsMutable(target, [
			diff({ [a.id]: a }),
			diff({}, {}, { [b.id]: b }),
			diff({}, { [a.id]: [a, revised] }),
			diff({ [b.id]: b }),
		])
		expect(target.added[a.id]).toBe(revised)
		expect(target.removed[b.id]).toBeUndefined()
		expect(target.updated).toEqual({})
		expect(delta).toBe(1)
		expect(squashRecordDiffsMutable(target, [diff({}, {}, { [a.id]: revised })])).toBe(-1)
		expect(squashRecordDiffsMutable(target, [diff({}, { [a.id]: [a, revised] })])).toBe(1)
		expect(squashRecordDiffsMutable(target, [diff({}, {}, { [a.id]: revised })])).toBe(0)
		expect(squashRecordDiffsMutable(target, [diff({ [a.id]: revised })])).toBe(0)
		expect(target.updated[a.id]).toEqual([a, revised])
		for (let i = 0; i < 20; i++) {
			const added = book('book:' + i, 'new')
			expect(squashRecordDiffsMutable(target, [diff({ [added.id]: added })])).toBe(1)
		}
	})

	it('[D3] add then update becomes an add with the final value', () => {
		const v1 = book('book:1', 'v1')
		const v2 = book('book:1', 'v2')
		expect(squashRecordDiffs([diff({ 'book:1': v1 }), diff({}, { 'book:1': [v1, v2] })])).toEqual(
			diff({ 'book:1': v2 })
		)
	})

	it('[D3] add then remove cancels out', () => {
		const b = book('book:1', 'a')
		expect(squashRecordDiffs([diff({ 'book:1': b }), diff({}, {}, { 'book:1': b })])).toEqual(
			createEmptyRecordsDiff()
		)
	})

	it('[D3] update then update collapses from the original from to the final to', () => {
		const v1 = book('book:1', 'v1')
		const v2 = book('book:1', 'v2')
		const v3 = book('book:1', 'v3')
		expect(
			squashRecordDiffs([diff({}, { 'book:1': [v1, v2] }), diff({}, { 'book:1': [v2, v3] })])
		).toEqual(diff({}, { 'book:1': [v1, v3] }))
	})

	it('[D3] update then remove becomes a remove of the original from', () => {
		const v1 = book('book:1', 'v1')
		const v2 = book('book:1', 'v2')
		expect(
			squashRecordDiffs([diff({}, { 'book:1': [v1, v2] }), diff({}, {}, { 'book:1': v2 })])
		).toEqual(diff({}, {}, { 'book:1': v1 }))
	})

	it('[D3] remove then add becomes an update', () => {
		const original = book('book:1', 'Original')
		const replacement = book('book:1', 'New')
		expect(
			squashRecordDiffs([diff({}, {}, { 'book:1': original }), diff({ 'book:1': replacement })])
		).toEqual(diff({}, { 'book:1': [original, replacement] }))
	})

	it('[D3] remove then add of the identical object cancels out', () => {
		const same = book('book:1', 'Same')
		expect(squashRecordDiffs([diff({}, {}, { 'book:1': same }), diff({ 'book:1': same })])).toEqual(
			createEmptyRecordsDiff()
		)
	})

	it('[D4] does not mutate its inputs by default', () => {
		const v1 = book('book:1', 'v1')
		const v2 = book('book:1', 'v2')
		const first = diff({ 'book:1': v1 })
		const second = diff({}, { 'book:1': [v1, v2] })

		squashRecordDiffs([first, second])

		expect(first).toEqual(diff({ 'book:1': v1 }))
		expect(second).toEqual(diff({}, { 'book:1': [v1, v2] }))
	})

	it('[D4] mutateFirstDiff applies the result onto the first diff in place', () => {
		const v1 = book('book:1', 'v1')
		const v2 = book('book:1', 'v2')
		const first = diff({ 'book:1': v1 })

		const result = squashRecordDiffs([first, diff({}, { 'book:1': [v1, v2] })], {
			mutateFirstDiff: true,
		})

		expect(result).toBe(first)
		expect(first).toEqual(diff({ 'book:1': v2 }))
	})

	it('[D4] mutable squash folds an edit into the target addition and retains other updates', () => {
		const added = book('book:1', 'First')
		const edited = book('book:1', 'Revised')
		const from = book('book:2', 'Old')
		const to = book('book:2', 'New')
		const target = diff({ 'book:1': added })
		squashRecordDiffsMutable(target, [
			diff({}, { 'book:1': [added, edited], 'book:2': [from, to] }),
		])
		expect(target).toEqual(diff({ 'book:1': edited }, { 'book:2': [from, to] }))
	})
})

describe('diff ownership (D)', () => {
	it('[D2] reverseRecordsDiff does not share its collections with the input', () => {
		const input = diff({ 'book:1': book('book:1', 'Added') })
		const reversed = reverseRecordsDiff(input)
		expect(reversed.added).not.toBe(input.removed)
		expect(reversed.removed).not.toBe(input.added)
		expect(reversed.updated).not.toBe(input.updated)
		squashRecordDiffsMutable(reversed, [diff({ 'book:1': book('book:1', 'Older') })])
		expect(input).toEqual(diff({ 'book:1': book('book:1', 'Added') }))
	})

	it('[D4] mutateFirstDiff with no diffs returns an empty diff', () => {
		expect(squashRecordDiffs([], { mutateFirstDiff: true })).toEqual(createEmptyRecordsDiff())
	})

	it('[D4] mutateFirstDiff does not mutate the [from, to] tuples of the first diff in place', () => {
		const v1 = book('book:1', 'v1')
		const v2 = book('book:1', 'v2')
		const v3 = book('book:1', 'v3')
		const tuple: [Book, Book] = [v1, v2]
		const first = diff({}, { 'book:1': tuple })
		const result = squashRecordDiffs([first, diff({}, { 'book:1': [v2, v3] })], {
			mutateFirstDiff: true,
		})
		expect(result).toBe(first)
		expect(result.updated['book:1' as RecordId<Book>]).toEqual([v1, v3])
		expect(tuple).toEqual([v1, v2])
	})
})
