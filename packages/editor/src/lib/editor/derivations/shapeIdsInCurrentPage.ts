import { computed, isUninitialized, RESET_VALUE, unsafe__withoutCapture } from '@tldraw/state'
import { TLPageId, TLShapeId } from '@tldraw/tlschema'
import type { Editor } from '../Editor'

export function deriveShapeIdsInCurrentPage(editor: Editor) {
	const shapeIds = editor.store.query.ids('shape')
	const history = editor.store.query.filterHistory('shape')
	let lastPageId: TLPageId | undefined

	function fromScratch(pageId: TLPageId) {
		lastPageId = pageId
		const ids = new Set<TLShapeId>()
		for (const id of shapeIds.get()) {
			if (editor.getAncestorPageId(id) === pageId) ids.add(id)
		}
		return ids
	}

	return computed<Set<TLShapeId>>('_shapeIdsInCurrentPage', (prevValue, lastComputedEpoch) => {
		const pageId = editor.getCurrentPageId()
		const diffs = history.getDiffSince(lastComputedEpoch)

		// Shape history covers ancestry changes without subscribing to every shape record.
		return unsafe__withoutCapture(() => {
			if (isUninitialized(prevValue) || pageId !== lastPageId || diffs === RESET_VALUE) {
				return fromScratch(pageId)
			}

			const changed = new Set<TLShapeId>()
			for (const diff of diffs) {
				for (const shape of Object.values(diff.added)) changed.add(shape.id)
				for (const shape of Object.values(diff.removed)) changed.add(shape.id)
				for (const [from, to] of Object.values(diff.updated)) {
					if (from.parentId === to.parentId || changed.has(to.id)) continue
					// Keyboard navigation breaks ties in page iteration order. Appending
					// a returning subtree would put it after shapes it used to precede.
					const inPage = editor.getAncestorPageId(to.id) === pageId
					if (inPage !== prevValue.has(to.id)) return fromScratch(pageId)
				}
			}

			let next = prevValue
			for (const id of changed) {
				const inPage = editor.getAncestorPageId(id) === pageId
				if (inPage === prevValue.has(id)) continue
				if (next === prevValue) next = new Set(prevValue)
				if (inPage) next.add(id)
				else next.delete(id)

				// A remote parent can arrive or disappear without a diff for any of its children.
				for (const child of editor.getSortedChildIdsForParent(id)) changed.add(child)
			}

			return next
		})
	})
}
