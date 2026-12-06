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
 * Expand shape and binding record diffs into the shapes whose page-space bounds (or anything
 * derived from them, like masked bounds) may have changed. Derived-bounds changes (arrows
 * following bound shapes, groups resizing with children, children moving or being clipped with
 * their ancestors) are tracked structurally, so callers recheck O(affected) shapes rather than
 * every shape on the page.
 *
 * Known limitation: a custom shape whose geometry reads other shapes outside the parent/child
 * and binding relationships, or reads other state, is not included when those change. Core
 * shapes only depend on other shapes via bindings (arrows) and parent/child relationships
 * (groups, frames).
 *
 * Its reads would capture a dependency per visited shape, so call it inside
 * `unsafe__withoutCapture`.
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

	for (const changes of bindingDiff) {
		for (const binding of Object.values(changes.added)) {
			dirty.add(binding.fromId)
			dirty.add(binding.toId)
		}
		for (const binding of Object.values(changes.removed)) {
			dirty.add(binding.fromId)
			dirty.add(binding.toId)
		}
		for (const [from, to] of Object.values(changes.updated)) {
			dirty.add(to.fromId)
			dirty.add(to.toId)
			dirty.add(from.fromId)
			dirty.add(from.toId)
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

		for (const binding of editor.getBindingsInvolvingShape(id)) {
			dirty.add(binding.fromId)
			dirty.add(binding.toId)
		}
	}

	return { dirty, removed }
}
