import { computed } from '@tldraw/state'
import { TLShapeId } from '@tldraw/tlschema'
import type { Editor } from '../Editor'
import { ShapeUtil } from '../shapes/ShapeUtil'

export function sameIds(a: Set<TLShapeId>, b: Set<TLShapeId>) {
	if (a === b) return true
	if (a.size !== b.size) return false
	for (const id of a) if (!b.has(id)) return false
	return true
}

export function visibleShapes(editor: Editor) {
	// Only custom culling rules need offscreen records. Keep their dependencies
	// live even when the camera and the spatial index haven't changed.
	const customIds = computed('shapes with custom culling', () => {
		const ids: TLShapeId[] = []
		for (const [type, util] of Object.entries(editor.shapeUtils)) {
			if (!util || util.canCull === ShapeUtil.prototype.canCull) continue
			const pageIds = editor.getCurrentPageShapeIds()
			const byType = editor.store.query.index('shape', 'type').get()
			for (const id of byType.get(type) ?? []) {
				if (pageIds.has(id)) ids.push(id)
			}
		}
		return ids
	})

	return computed(
		'visible shapes',
		() => {
			const visible = editor.getShapeIdsInsideBounds(editor.getViewportPageBounds())
			for (const id of customIds.get()) {
				if (visible.has(id)) continue
				const shape = editor.getShape(id)
				if (shape && !editor.getShapeUtil(shape).canCull(shape)) visible.add(id)
			}
			return visible
		},
		{ isEqual: sameIds }
	)
}

export function outside(page: Set<TLShapeId>, visible: Set<TLShapeId>) {
	if (page.size === visible.size) return new Set<TLShapeId>()
	const result = new Set(page)
	for (const id of visible) result.delete(id)
	return result
}
