import type { RecordsDiff } from '@tldraw/store'
import { TLBinding, TLShape, TLShapeId, isPageId } from '@tldraw/tlschema'
import type { Editor } from '../../Editor'

/** @internal */
export interface ShapesWithDirtyBounds {
	/** Existing or just-added shapes to recheck. */
	dirty: ReadonlySet<TLShapeId>
	/** Shapes that a diff removed. One may also be in `dirty` if a later diff re-added it. */
	removed: ReadonlySet<TLShapeId>
}

/**
 * Follow ancestors, descendants and bindings that can affect page-space or masked
 * bounds. Custom geometry that depends on unrelated records or external state can
 * stay stale until the shape changes or the cache rebuilds.
 *
 * @internal
 */
export function getShapesWithDirtyBounds(
	editor: Editor,
	shapeDiff: RecordsDiff<TLShape>[],
	bindingDiff: RecordsDiff<TLBinding>[]
): ShapesWithDirtyBounds {
	const removed = new Set<TLShapeId>()
	const transformChanged = new Set<TLShapeId>()
	const dirty = new Set<TLShapeId>()

	for (const changes of shapeDiff) {
		for (const shape of Object.values(changes.added)) {
			transformChanged.add(shape.id)
			dirty.add(shape.id)
		}

		for (const shape of Object.values(changes.removed)) {
			removed.add(shape.id)
			// A remote deletion can leave descendants at their last indexed position.
			transformChanged.add(shape.id)
			if (!isPageId(shape.parentId)) dirty.add(shape.parentId)
		}

		for (const [from, to] of Object.values(changes.updated)) {
			transformChanged.add(to.id)
			dirty.add(to.id)
			// On reparent, the old ancestor chain needs rechecking too
			if (from.parentId !== to.parentId && !isPageId(from.parentId)) {
				dirty.add(from.parentId)
			}
		}
	}

	function addEndpoints(binding: TLBinding) {
		dirty.add(binding.fromId)
		dirty.add(binding.toId)
	}

	for (const changes of bindingDiff) {
		for (const binding of Object.values(changes.added)) addEndpoints(binding)
		for (const binding of Object.values(changes.removed)) addEndpoints(binding)
		for (const [from, to] of Object.values(changes.updated)) {
			addEndpoints(from)
			addEndpoints(to)
		}
	}

	// Set iteration visits newly added descendants too. Their records can stay
	// unchanged even though an ancestor moved them or changed their page.
	for (const id of transformChanged) {
		for (const childId of editor.getSortedChildIdsForParent(id)) {
			transformChanged.add(childId)
			dirty.add(childId)
		}
	}

	// A change in derived bounds can resize groups and move bound arrows, but
	// it doesn't move descendants. Only expand downwards for transform changes above.
	for (const id of dirty) {
		const record = editor.store.unsafeGetWithoutCapture(id)
		if (record && !isPageId(record.parentId)) {
			dirty.add(record.parentId)
		}

		for (const binding of editor.getBindingsInvolvingShape(id)) addEndpoints(binding)
	}

	return { dirty, removed }
}
