import { MAX_THUMBNAIL_PAGES } from '@tldraw/dotcom-shared'
import { UnknownRecord } from '@tldraw/store'
import { TLPage } from '@tldraw/tlschema'
import { IndexKey, getIndicesAbove } from '@tldraw/utils'
import { describe, expect, it } from 'vitest'
import { PageEdit, planMcpPageEdit } from './mcpPages'

function page(id: string, name: string, index: string): TLPage {
	return {
		id: `page:${id}`,
		typeName: 'page',
		name,
		index: index as IndexKey,
		meta: {},
	} as TLPage
}

function shape(id: string, parentId: string) {
	return { id: `shape:${id}`, typeName: 'shape', type: 'geo', parentId } as unknown as UnknownRecord
}

function binding(id: string, fromId: string, toId: string) {
	return {
		id: `binding:${id}`,
		typeName: 'binding',
		type: 'arrow',
		fromId: `shape:${fromId}`,
		toId: `shape:${toId}`,
	} as unknown as UnknownRecord
}

const board = [page('a', 'Page 1', 'a1'), page('b', 'Page 2', 'a2'), page('c', 'Notes', 'a3')]

function plan(edit: PageEdit, records: UnknownRecord[] = board) {
	return planMcpPageEdit({ records, edit })
}

function names(result: ReturnType<typeof plan>) {
	if (!result.ok) throw new Error(`refused: ${result.reason}`)
	return result.pages.map((p) => p.name)
}

describe('planMcpPageEdit', () => {
	describe('create', () => {
		it('adds a page last, named like the page menu names one', () => {
			const result = plan({ kind: 'create', name: null, position: null })
			expect(names(result)).toEqual(['Page 1', 'Page 2', 'Notes', 'Page 3'])
			if (!result.ok) throw new Error()
			expect(result.puts).toHaveLength(1)
			expect(result.puts[0]).toMatchObject({ typeName: 'page', name: 'Page 3' })
			expect(result.page).toEqual({ id: result.puts[0].id, name: 'Page 3' })
			expect(result.deletes).toEqual([])
		})

		it('puts the page at the position given', () => {
			expect(names(plan({ kind: 'create', name: 'Intro', position: 0 }))).toEqual([
				'Intro',
				'Page 1',
				'Page 2',
				'Notes',
			])
			expect(names(plan({ kind: 'create', name: 'Middle', position: 2 }))).toEqual([
				'Page 1',
				'Page 2',
				'Middle',
				'Notes',
			])
		})

		it('keeps a name the caller gives, even one another page has', () => {
			expect(plan({ kind: 'create', name: 'Notes', position: null })).toMatchObject({
				page: { name: 'Notes' },
			})
		})

		it('refuses a position past the end', () => {
			expect(plan({ kind: 'create', name: null, position: 4 })).toEqual({
				ok: false,
				reason: 'position_out_of_range',
				maxPosition: 3,
			})
		})

		it('refuses once the board has the most pages the editor allows', () => {
			const indices = getIndicesAbove(null, MAX_THUMBNAIL_PAGES)
			const full = indices.map((index, i) => page(`p${i}`, `Page ${i + 1}`, index))
			expect(plan({ kind: 'create', name: null, position: null }, full)).toEqual({
				ok: false,
				reason: 'too_many_pages',
				maxPages: MAX_THUMBNAIL_PAGES,
			})
		})
	})

	describe('rename', () => {
		it('renames a page by id or by ordinal', () => {
			expect(
				names(plan({ kind: 'rename', page: { kind: 'id', id: 'page:b' }, name: 'Ideas' }))
			).toEqual(['Page 1', 'Ideas', 'Notes'])
			const result = plan({ kind: 'rename', page: { kind: 'ordinal', ordinal: 2 }, name: 'Done' })
			expect(result).toMatchObject({
				ok: true,
				puts: [{ id: 'page:c', name: 'Done', index: 'a3' }],
				deletes: [],
			})
		})

		it('refuses a page that is not there', () => {
			expect(plan({ kind: 'rename', page: { kind: 'id', id: 'page:x' }, name: 'X' })).toEqual({
				ok: false,
				reason: 'page_not_found',
				page: { kind: 'id', id: 'page:x' },
				pageCount: 3,
			})
			expect(
				plan({ kind: 'rename', page: { kind: 'ordinal', ordinal: 3 }, name: 'X' })
			).toMatchObject({
				ok: false,
				reason: 'page_not_found',
			})
		})
	})

	describe('move', () => {
		it('moves a page to the position given', () => {
			const last = { kind: 'id', id: 'page:c' } as const
			expect(names(plan({ kind: 'move', page: last, position: 0 }))).toEqual([
				'Notes',
				'Page 1',
				'Page 2',
			])
			expect(names(plan({ kind: 'move', page: last, position: 1 }))).toEqual([
				'Page 1',
				'Notes',
				'Page 2',
			])
			expect(
				names(plan({ kind: 'move', page: { kind: 'ordinal', ordinal: 0 }, position: 2 }))
			).toEqual(['Page 2', 'Notes', 'Page 1'])
		})

		it('moves between two pages that share an index instead of failing', () => {
			const tied = [page('a', 'A', 'a1'), page('b', 'B', 'a1'), page('c', 'C', 'a2')]
			const result = plan({ kind: 'move', page: { kind: 'id', id: 'page:c' }, position: 1 }, tied)
			expect(result.ok).toBe(true)
		})

		it('changes only the moved page', () => {
			const result = plan({ kind: 'move', page: { kind: 'ordinal', ordinal: 0 }, position: 1 })
			expect(result).toMatchObject({ ok: true, puts: [{ id: 'page:a' }], deletes: [] })
		})

		it('refuses a position past the end', () => {
			expect(plan({ kind: 'move', page: { kind: 'ordinal', ordinal: 0 }, position: 3 })).toEqual({
				ok: false,
				reason: 'position_out_of_range',
				maxPosition: 2,
			})
		})
	})

	describe('delete', () => {
		it('deletes the page, the shapes on it, nested ones too, and their bindings', () => {
			const records = [
				...board,
				shape('frame', 'page:b'),
				shape('inFrame', 'shape:frame'),
				shape('arrow', 'page:b'),
				shape('elsewhere', 'page:a'),
				binding('onPage', 'arrow', 'inFrame'),
				binding('offPage', 'elsewhere', 'elsewhere'),
			]
			const result = plan({ kind: 'delete', page: { kind: 'id', id: 'page:b' } }, records)
			expect(names(result)).toEqual(['Page 1', 'Notes'])
			if (!result.ok) throw new Error()
			expect(result.puts).toEqual([])
			expect(new Set(result.deletes)).toEqual(
				new Set(['page:b', 'shape:frame', 'shape:inFrame', 'shape:arrow', 'binding:onPage'])
			)
			expect(result.page).toEqual({ id: 'page:b', name: 'Page 2' })
		})

		it('refuses to delete the only page', () => {
			expect(plan({ kind: 'delete', page: { kind: 'ordinal', ordinal: 0 } }, [board[0]])).toEqual({
				ok: false,
				reason: 'last_page',
			})
		})

		it('ends on a cyclic parentId instead of looping', () => {
			const records = [...board, shape('x', 'shape:y'), shape('y', 'shape:x'), shape('z', 'page:a')]
			const result = plan({ kind: 'delete', page: { kind: 'id', id: 'page:a' } }, records)
			expect(result).toMatchObject({ ok: true, deletes: ['page:a', 'shape:z'] })
		})
	})

	// Positions and names as get_board_info gives them, so an agent can pass back what it read there.
	it('lists and finds pages the way get_board_info does', () => {
		const unnamed = [page('a', 'Cover', 'a1'), page('b', '', 'a2')]
		const result = plan(
			{ kind: 'rename', page: { kind: 'ordinal', ordinal: 0 }, name: 'Intro' },
			unnamed
		)
		expect(result).toMatchObject({
			pages: [
				{ index: 0, id: 'page:a', name: 'Intro' },
				{ index: 1, id: 'page:b', name: 'Page 2' },
			],
		})
		expect(plan({ kind: 'delete', page: { kind: 'id', id: 'page:b' } }, unnamed)).toMatchObject({
			page: { id: 'page:b', name: 'Page 2' },
		})
	})

	it('refuses a board with no pages', () => {
		expect(plan({ kind: 'create', name: null, position: null }, [])).toEqual({
			ok: false,
			reason: 'board_empty',
		})
	})
})
