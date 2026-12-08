import {
	atom,
	Editor,
	getIndexAbove,
	getIndexBelow,
	getIndexBetween,
	IndexKey,
	TLPageId,
	TLShape,
} from '@tldraw/editor'
import { TLUiEventContextType } from '../../context/events'

/**
 * Where a page item's menu was asked to open by a right-click, in client coordinates. The menu
 * then opens there rather than from the item's ⋯ button.
 */
export const pageItemContextMenuPoint = atom<{
	editor: Editor
	index: number
	x: number
	y: number
} | null>('page item context menu point', null)

function getPageShapes(editor: Editor, pageId: TLPageId): TLShape[] {
	return [...editor.getPageShapeIds(pageId)].map((id) => editor.getShape(id)!)
}

// The page menu and the command palette both use these, so a page action is disabled in both.
// A page's shapes are created and deleted with it.

export function canDuplicatePage(editor: Editor, pageId: TLPageId) {
	return (
		editor.getPages().length < editor.options.maxPages &&
		editor.can('create-pages') &&
		editor.can('create-shapes', { shapes: getPageShapes(editor, pageId) })
	)
}

export function canUpdatePage(editor: Editor, pageId: TLPageId) {
	const page = editor.getPage(pageId)
	return !!page && editor.can('update-pages', { pages: [page] })
}

export function canDeletePage(editor: Editor, pageId: TLPageId) {
	const page = editor.getPage(pageId)
	return (
		!!page &&
		editor.getPages().length > 1 &&
		editor.can('delete-pages', { pages: [page] }) &&
		editor.can('delete-shapes', { shapes: getPageShapes(editor, pageId) })
	)
}

export function onMovePage(
	editor: Editor,
	id: TLPageId,
	from: number,
	to: number,
	trackEvent: TLUiEventContextType
) {
	if (from === to) return

	let index: IndexKey

	const pages = editor.getPages()

	const below = from > to ? pages[to - 1] : pages[to]
	const above = from > to ? pages[to] : pages[to + 1]

	if (below && !above) {
		index = getIndexAbove(below.index)
	} else if (!below && above) {
		index = getIndexBelow(pages[0].index)
	} else {
		index = getIndexBetween(below.index, above.index)
	}

	if (index !== pages[from].index) {
		editor.markHistoryStoppingPoint('moving page')
		editor.updatePage({
			id: id as TLPageId,
			index,
		})
		trackEvent('move-page', { source: 'page-menu' })
	}
}
