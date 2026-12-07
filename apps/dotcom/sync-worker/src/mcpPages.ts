import { MAX_THUMBNAIL_PAGES, PageSelector } from '@tldraw/dotcom-shared'
import { UnknownRecord } from '@tldraw/store'
import {
	PageRecordType,
	TLBinding,
	TLPage,
	TLShape,
	isBinding,
	isPage,
	isShape,
} from '@tldraw/tlschema'
import { IndexKey, getIndexAbove, getIndexBetween } from '@tldraw/utils'
import { PageEditRefusal } from './routes/tla/boardTools'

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
	records,
	edit,
}: {
	records: Iterable<UnknownRecord>
	edit: PageEdit
}): PlannedMcpPageEdit {
	const pageList: TLPage[] = []
	const shapes: TLShape[] = []
	const bindings: TLBinding[] = []
	for (const record of records) {
		if (isPage(record)) pageList.push(record)
		else if (isShape(record)) shapes.push(record)
		else if (isBinding(record)) bindings.push(record)
	}
	if (pageList.length === 0) return { ok: false, reason: 'board_empty' }
	const pages = sortPages(pageList)

	const done = (
		page: TLPage,
		after: TLPage[],
		{ puts, deletes }: { puts: TLPage[]; deletes: string[] }
	) => ({
		ok: true as const,
		puts,
		deletes,
		page: { id: page.id, name: page.name },
		pages: after.map((p, index) => ({ index, id: p.id, name: p.name })),
	})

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
		return done(page, sortPages([...pages, page]), { puts: [page], deletes: [] })
	}

	const found = findPage(pages, edit.page)
	if (!found) {
		return { ok: false, reason: 'page_not_found', page: edit.page, pageCount: pages.length }
	}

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
			return done(page, sortPages([...others, page]), { puts: [page], deletes: [] })
		}
		case 'delete': {
			if (pages.length === 1) return { ok: false, reason: 'last_page' }
			const deletedShapeIds = getShapeIdsOnPage(shapes, found.id)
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

function sortPages(pages: TLPage[]) {
	return pages.sort((a, b) => (a.index < b.index ? -1 : a.index > b.index ? 1 : 0))
}

function findPage(pages: TLPage[], selector: PageSelector): TLPage | undefined {
	return selector.kind === 'id' ? pages.find((p) => p.id === selector.id) : pages[selector.ordinal]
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

/** Every shape on the page, nested ones included. */
function getShapeIdsOnPage(shapes: TLShape[], pageId: string): Set<string> {
	const childrenByParent = new Map<string, TLShape[]>()
	for (const shape of shapes) {
		const siblings = childrenByParent.get(shape.parentId)
		if (siblings) siblings.push(shape)
		else childrenByParent.set(shape.parentId, [shape])
	}
	const onPage = new Set<string>()
	const queue: string[] = [pageId]
	while (queue.length > 0) {
		for (const child of childrenByParent.get(queue.pop()!) ?? []) {
			// A cyclic parentId in a corrupt snapshot would otherwise loop forever.
			if (onPage.has(child.id)) continue
			onPage.add(child.id)
			queue.push(child.id)
		}
	}
	return onPage
}

// As the editor's getIncrementedName (the worker can't depend on @tldraw/editor).
function getIncrementedName(name: string, others: string[]) {
	let result = name
	const set = new Set(others)
	while (set.has(result)) {
		result = /\d+$/.test(result)
			? result.replace(/(\d+)$/, (m) => (+m + 1).toString())
			: `${result} 1`
	}
	return result
}
