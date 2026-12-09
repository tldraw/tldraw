import { TLShape, TLShapeId, TLShapePartial } from '@tldraw/tlschema'
import { compact, getIndicesBetween, groupBy, objectMapEntries, sortByIndex } from '@tldraw/utils'
import type { Editor } from '../editor/Editor'

/**
 * Reorders each parent's selected children independently, preserving their relative order.
 * Forward and backward moves stop at the next overlapping sibling unless `considerAllShapes` is set.
 *
 * @public
 */
export function getReorderingShapesChanges(
	editor: Editor,
	operation: 'toBack' | 'toFront' | 'forward' | 'backward',
	ids: TLShapeId[],
	opts?: { considerAllShapes?: boolean }
) {
	const shapes = compact(ids.map((id) => editor.getShape(id)))
	const byParent = groupBy(shapes, (shape) => shape.parentId)
	const changes: TLShapePartial[] = []

	for (const [parentId, selected] of objectMapEntries(byParent)) {
		const moving = new Set(selected)
		const children = compact(
			editor.getSortedChildIdsForParent(parentId).map((id) => editor.getShape(id))
		)
		if (moving.size === children.length) continue

		if (operation === 'toBack' || operation === 'toFront') {
			moveToEdge(operation, children, moving, changes)
		} else {
			const isTarget = opts?.considerAllShapes ? () => true : getOverlapChecker(editor, moving)
			moveOneStep(operation, children, moving, changes, isTarget)
		}
	}

	return changes
}

function getOverlapChecker(editor: Editor, moving: Set<TLShape>) {
	const bounds = compact(Array.from(moving, (shape) => editor.getShapePageBounds(shape)))
	return (shape: TLShape) => {
		const target = editor.getShapePageBounds(shape)
		return !!target && bounds.some((box) => box.includes(target))
	}
}

function moveToEdge(
	operation: 'toBack' | 'toFront',
	children: TLShape[],
	moving: Set<TLShape>,
	changes: TLShapePartial[]
) {
	// Keep the indices of selected siblings already at the requested edge.
	const toFront = operation === 'toFront'
	let i = toFront ? children.length - 1 : 0
	while (moving.has(children[i])) {
		moving.delete(children[i])
		i += toFront ? -1 : 1
	}
	if (!moving.size) return

	const gap = toFront ? i + 1 : i
	const indices = getIndicesBetween(children[gap - 1]?.index, children[gap]?.index, moving.size)
	const shapes = Array.from(moving).sort(sortByIndex)
	for (let k = 0; k < shapes.length; k++) {
		changes.push({ ...shapes[k], index: indices[k] })
	}
}

function moveOneStep(
	operation: 'forward' | 'backward',
	children: TLShape[],
	moving: Set<TLShape>,
	changes: TLShapePartial[],
	isTarget: (shape: TLShape) => boolean
) {
	const forward = operation === 'forward'
	const from = forward ? 0 : children.length - 1
	const step = forward ? 1 : -1
	let start: number | undefined
	for (let i = from; i >= 0 && i < children.length; i += step) {
		if (moving.has(children[i])) {
			start ??= i
			continue
		}
		if (start === undefined || !isTarget(children[i])) continue

		// Assign indices in stacking order, even when scanning backward. Preserve the
		// spacing left by non-overlapping siblings skipped within the selection.
		const gap = forward ? i + 1 : i
		const first = forward ? start : i + 1
		const count = Math.abs(i - start)
		const indices = getIndicesBetween(children[gap - 1]?.index, children[gap]?.index, count)
		for (let k = 0; k < count; k++) {
			const shape = children[first + k]
			if (moving.has(shape)) changes.push({ ...shape, index: indices[k] })
		}
		start = undefined
	}
}
