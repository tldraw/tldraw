import {
	MAX_THUMBNAIL_PAGES,
	PageSelector,
	findMcpPage,
	orderMcpPages,
} from '@tldraw/dotcom-shared'
import { UnknownRecord } from '@tldraw/store'
import { PageRecordType, TLPage, isBinding, isPage } from '@tldraw/tlschema'
import { IndexKey, getIndexAbove, getIndexBetween, sortByIndex } from '@tldraw/utils'
import { PageEditRefusal, getRecordShapesOnPage } from './routes/tla/boardTools'

export type PageEdit =
	| { kind: 'create'; name: string | null; position: number | null }
	| { kind: 'rename'; page: PageSelector; name: string }
	| { kind: 'delete'; page: PageSelector }
	| { kind: 'move'; page: PageSelector; position: number }

export interface PageEditOutcome {
	/** The page created, renamed, deleted or moved. */
	page: { id: string; name: string }
	/** The board's pages after the edit, in order. */
	pages: Array<{ index: number; id: string; name: string }>
}

export type PlannedMcpPageEdit =
	| ({ ok: true; puts: TLPage[]; deletes: string[] } & PageEditOutcome)
	| ({ ok: false } & PageEditRefusal)

// What the page menu names a new page, before getIncrementedName makes it unique.
const DEFAULT_PAGE_NAME = 'Page 1'

/**
 * The records that apply one page edit, checked against the room as it is now.
 *
 * Deleting a page deletes what editor.deletePage does: the shapes on it, and the bindings to and
 * from them. Comment threads on the page are left alone, as they are when a person deletes it.
 */
export function planMcpPageEdit({
	records: input,
	edit,
}: {
	records: Iterable<UnknownRecord>
	edit: PageEdit
}): PlannedMcpPageEdit {
	const records = [...input]
	const pages = records.filter(isPage).sort(sortByIndex)
	const bindings = records.filter(isBinding)
	if (pages.length === 0) return { ok: false, reason: 'board_empty' }

	// Names and positions as get_board_info lists them, so the two never disagree.
	const done = (
		page: TLPage,
		after: TLPage[],
		{ puts, deletes }: { puts: TLPage[]; deletes: string[] }
	) => {
		const listed = orderMcpPages(after)
		// A deleted page is only in the list from before.
		const entry = [...listed, ...orderMcpPages(pages)].find((p) => p.id === page.id)
		return {
			ok: true as const,
			puts,
			deletes,
			page: { id: page.id, name: entry?.name ?? page.name },
			pages: listed,
		}
	}

	if (edit.kind === 'create') {
		if (pages.length >= MAX_THUMBNAIL_PAGES) {
			return { ok: false, reason: 'too_many_pages', maxPages: MAX_THUMBNAIL_PAGES }
		}
		const position = edit.position ?? pages.length
		if (position > pages.length) {
			return { ok: false, reason: 'position_out_of_range', maxPosition: pages.length }
		}
		const page = PageRecordType.create({
			// A name the caller gives is kept as is, even if another page has it, as rename_page does.
			name:
				edit.name ??
				getIncrementedName(
					DEFAULT_PAGE_NAME,
					pages.map((p) => p.name)
				),
			index: getIndexAt(pages, position),
		})
		return done(page, [...pages, page], { puts: [page], deletes: [] })
	}

	const lookup = findMcpPage(pages, edit.page)
	if (!lookup.ok) {
		return { ok: false, reason: 'page_not_found', page: edit.page, pageCount: lookup.pageCount }
	}
	const found = pages.find((p) => p.id === lookup.page.id)!

	switch (edit.kind) {
		case 'rename': {
			const page = { ...found, name: edit.name }
			return done(
				page,
				pages.map((p) => (p.id === page.id ? page : p)),
				{ puts: [page], deletes: [] }
			)
		}
		case 'move': {
			const others = pages.filter((p) => p.id !== found.id)
			if (edit.position > others.length) {
				return { ok: false, reason: 'position_out_of_range', maxPosition: others.length }
			}
			const page = { ...found, index: getIndexAt(others, edit.position) }
			return done(page, [...others, page], { puts: [page], deletes: [] })
		}
		case 'delete': {
			if (pages.length === 1) return { ok: false, reason: 'last_page' }
			const deletedShapeIds = new Set<string>(
				getRecordShapesOnPage(records, found.id).map((shape) => shape.id)
			)
			return done(
				found,
				pages.filter((p) => p.id !== found.id),
				{
					puts: [],
					deletes: [
						found.id,
						...deletedShapeIds,
						...bindings
							.filter((b) => deletedShapeIds.has(b.fromId) || deletedShapeIds.has(b.toId))
							.map((b) => b.id),
					],
				}
			)
		}
	}
}

/** An index that sorts a page into `position` among `pages`, which are in order. */
function getIndexAt(pages: TLPage[], position: number): IndexKey {
	const below = pages[position - 1]?.index
	const above = pages[position]?.index
	// Two tabs creating a page at once can give both the same index, and getIndexBetween throws on
	// equal bounds. Landing just after the pair is the nearest order we can express.
	if (below && above && below >= above) return getIndexAbove(below)
	return getIndexBetween(below, above)
}

// As the editor's getIncrementedName (the worker can't depend on @tldraw/editor).
function getIncrementedName(name: string, others: string[]) {
	let result = name
	const set = new Set(others)
	while (set.has(result)) {
		const digits = /\d+$/.exec(result)?.[0]
		// Past 15 digits Number can't add 1, and a number that long is an id, not a counter.
		result =
			digits && digits.length <= 15
				? result.slice(0, -digits.length) + (+digits + 1)
				: `${result} 1`
	}
	return result
}
