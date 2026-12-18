import { Editor, TLPageId, TLShape, react } from 'tldraw'
import { isClientView } from '../people'

export function isPageShared(editor: Editor, pageId: TLPageId) {
	return editor.getPage(pageId)?.meta.sharedWithClient === true
}

export function setPageShared(editor: Editor, pageId: TLPageId, shared: boolean) {
	const page = editor.getPage(pageId)
	if (!page) return
	editor.updatePage({ id: pageId, meta: { ...page.meta, sharedWithClient: shared } })
}

export function getSharedPages(editor: Editor) {
	return editor.getPages().filter((page) => isPageShared(editor, page.id))
}

function withoutReview({ meta, ...rest }: TLShape) {
	const { review: _review, ...otherMeta } = meta
	return JSON.stringify({ ...rest, meta: otherMeta })
}

/**
 * Scopes what a client reviewer can do: they see only pages shared with them, can't create, move or
 * delete shapes or pages, and can change only an asset's review status. Comments are separate
 * records, so they can still comment.
 *
 * Permission handlers tell the UI what to offer; the side effects below catch changes that get past
 * it. Both run in the browser, so enforce the same rules on your server.
 */
export function registerClientGuard(editor: Editor) {
	const notForClients = () => !isClientView()
	const disposers = [
		...(
			[
				'create-shapes',
				'update-shapes',
				'delete-shapes',
				'create-pages',
				'update-pages',
				'delete-pages',
			] as const
		).map((permission) => editor.registerPermissionHandler(permission, notForClients)),
		editor.sideEffects.registerBeforeChangeHandler('shape', (prev, next, source) => {
			if (source !== 'user' || !isClientView()) return next
			return withoutReview(prev) === withoutReview(next) ? next : prev
		}),
		editor.sideEffects.registerBeforeDeleteHandler('shape', (_shape, source) => {
			if (source === 'user' && isClientView()) return false
		}),
		react('keep clients on shared pages', () => {
			if (!isClientView()) return
			const current = editor.getCurrentPageId()
			if (isPageShared(editor, current)) return
			const [firstShared] = getSharedPages(editor)
			if (firstShared) editor.setCurrentPage(firstShared.id)
		}),
	]
	return () => disposers.forEach((dispose) => dispose())
}
