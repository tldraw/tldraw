import {
	computed,
	isUninitialized,
	RESET_VALUE,
	unsafe__withoutCapture,
	withDiff,
} from '@tldraw/state'
import { IncrementalSetConstructor } from '@tldraw/store'
import { TLPageId, TLShapeId } from '@tldraw/tlschema'
import type { Editor } from '../Editor'

export function deriveShapeIdsInCurrentPage(editor: Editor) {
	const history = editor.store.query.filterHistory('shape')
	let lastPageId: TLPageId | undefined

	return computed<Set<TLShapeId>>('_shapeIdsInCurrentPage', (prevValue, lastComputedEpoch) => {
		const pageId = editor.getCurrentPageId()
		const diffs = history.getDiffSince(lastComputedEpoch)

		// Shape history covers ancestry changes without subscribing to every shape record.
		return unsafe__withoutCapture(() => {
			if (isUninitialized(prevValue) || pageId !== lastPageId || diffs === RESET_VALUE) {
				lastPageId = pageId
				const ids = new Set<TLShapeId>()
				for (const id of editor.store.query.ids('shape').get()) {
					if (editor.getAncestorPageId(id) === pageId) ids.add(id)
				}
				return ids
			}

			const changed = new Set<TLShapeId>()
			for (const diff of diffs) {
				for (const shape of Object.values(diff.added)) changed.add(shape.id)
				for (const shape of Object.values(diff.removed)) changed.add(shape.id)
				for (const [from, to] of Object.values(diff.updated)) {
					if (from.parentId !== to.parentId) changed.add(to.id)
				}
			}

			const builder = new IncrementalSetConstructor(prevValue)
			for (const id of changed) {
				const inPage = editor.getAncestorPageId(id) === pageId
				if (inPage === prevValue.has(id)) continue
				if (inPage) builder.add(id)
				else builder.remove(id)

				// A remote parent can arrive or disappear without a diff for any of its children.
				for (const child of editor.getSortedChildIdsForParent(id)) changed.add(child)
			}

			const result = builder.get()
			return result ? withDiff(result.value, result.diff) : prevValue
		})
	})
}
