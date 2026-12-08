import {
	BindingOnChangeOptions,
	BindingOnCreateOptions,
	BindingOnShapeChangeOptions,
	BindingOnShapeIsolateOptions,
	BindingUtil,
	Editor,
	Geometry2dFilters,
	TLArrowBinding,
	TLArrowBindingProps,
	TLArrowShape,
	TLParentId,
	TLShape,
	TLShapeId,
	Vec,
	approximately,
	arrowBindingMigrations,
	arrowBindingProps,
	getIndexBetween,
	intersectLineSegmentCircle,
} from '@tldraw/editor'
import { TLArcInfo } from '../../shapes/arrow/arrow-types'
import { getArrowInfo } from '../../shapes/arrow/getArrowInfo'
import { getArrowBindings, removeArrowBinding } from '../../shapes/arrow/shared'

/**
 * @public
 */
export class ArrowBindingUtil extends BindingUtil<TLArrowBinding> {
	static override type = 'arrow'

	static override props = arrowBindingProps
	static override migrations = arrowBindingMigrations

	override getDefaultProps(): Partial<TLArrowBindingProps> {
		return {
			isPrecise: false,
			isExact: false,
			normalizedAnchor: { x: 0.5, y: 0.5 },
			snap: 'none',
		}
	}

	override onAfterCreate({ binding }: BindingOnCreateOptions<TLArrowBinding>): void {
		arrowDidUpdate(this.editor, binding.fromId)
	}

	override onAfterChange({ bindingAfter }: BindingOnChangeOptions<TLArrowBinding>): void {
		arrowDidUpdate(this.editor, bindingAfter.fromId)
	}

	override onAfterChangeFromShape({
		shapeBefore,
		shapeAfter,
		reason,
	}: BindingOnShapeChangeOptions<TLArrowBinding>): void {
		if (didHierarchyChange(shapeBefore, shapeAfter, reason)) {
			arrowDidUpdate(this.editor, shapeAfter as TLArrowShape)
		}
	}

	override onAfterChangeToShape({
		binding,
		shapeBefore,
		shapeAfter,
		reason,
	}: BindingOnShapeChangeOptions<TLArrowBinding>): void {
		// When a bound geo shape's geo type changes (e.g. rectangle to triangle) its outline can move
		// out from under a precise anchor, leaving the arrow floating off the shape. Re-snap the anchor
		// to the new geometry.
		if (
			binding.props.isPrecise &&
			shapeBefore.type === 'geo' &&
			shapeAfter.type === 'geo' &&
			shapeBefore.props.geo !== shapeAfter.props.geo &&
			this.editor.isIn('select.idle') &&
			!this.editor.isReplayingHistory()
		) {
			updateBindingAnchorIfOutsideShape(this.editor, binding, shapeAfter)
		}

		if (didHierarchyChange(shapeBefore, shapeAfter, reason)) {
			reparentArrow(this.editor, binding.fromId)
		}
	}

	// when the arrow is isolated we need to update its (x,y) positions
	override onBeforeIsolateFromShape({
		binding,
	}: BindingOnShapeIsolateOptions<TLArrowBinding>): void {
		// during undo/redo the history diff already contains the arrow's correct
		// state, so adjusting the terminal here would corrupt the replay
		if (this.editor.isReplayingHistory()) return

		const arrow = this.editor.getShape<TLArrowShape>(binding.fromId)
		if (!arrow) return
		updateArrowTerminal({
			editor: this.editor,
			arrow,
			terminal: binding.props.terminal,
		})
	}
}

// Moving many bound shapes together would otherwise recheck every arrow on every pointer move.
function didHierarchyChange(
	before: TLShape,
	after: TLShape,
	reason: BindingOnShapeChangeOptions['reason']
) {
	return reason === 'ancestry' || before.parentId !== after.parentId || before.index !== after.index
}

/**
 * A precise arrow binding stores its anchor as a normalized point (0–1) within the bound shape's
 * geometry bounds. If the shape's geometry changes (for example, when its geo type changes from a
 * rectangle to a triangle) the anchor can end up outside the new outline, making the arrow appear to
 * float off the shape. When that happens, move the anchor to the nearest point on the new geometry.
 */
function updateBindingAnchorIfOutsideShape(
	editor: Editor,
	binding: TLArrowBinding,
	boundShape: TLShape
) {
	const geometry = editor.getShapeGeometry(boundShape)
	// "Inside" only makes sense for closed geometry (e.g. an open line has no interior to fall out
	// of), so leave those bindings alone.
	if (!geometry.isClosed) return

	const { point, size } = geometry.bounds
	if (size.x === 0 || size.y === 0) return

	// The anchor's current position in the bound shape's local geometry space.
	const anchorPoint = Vec.Add(point, Vec.MulV(binding.props.normalizedAnchor, size))

	// If the anchor still lands on or inside the shape, there's nothing to do.
	if (geometry.hitTestPoint(anchorPoint, 0, true)) return

	// Otherwise re-snap it to the closest point on the new outline and store it back as a normalized
	// anchor.
	const nearest = geometry.nearestPoint(anchorPoint, Geometry2dFilters.EXCLUDE_LABELS)
	editor.updateBinding({
		id: binding.id,
		type: binding.type,
		props: {
			normalizedAnchor: {
				x: (nearest.x - point.x) / size.x,
				y: (nearest.y - point.y) / size.y,
			},
		},
	})
}

function reparentArrow(editor: Editor, arrowId: TLShapeId) {
	const arrow = editor.getShape<TLArrowShape>(arrowId)
	if (!arrow) return
	const { start, end } = getArrowBindings(editor, arrow)
	const startShape = start ? editor.getShape(start.toId) : undefined
	const endShape = end ? editor.getShape(end.toId) : undefined

	const parentPageId = editor.getAncestorPageId(arrow)
	if (!parentPageId) return

	let nextParentId: TLParentId
	if (startShape && endShape) {
		// If arrow has two bindings, parent it to the closest common ancestor of the
		// bound shapes. When one bound shape is a frame-like ancestor-or-self of the
		// other, use that frame-like shape itself instead of its parent.
		nextParentId =
			getCommonFrameLikeBindingAncestor(editor, startShape, endShape) ??
			editor.findCommonAncestor([startShape, endShape]) ??
			parentPageId
	} else {
		const target = startShape ?? endShape
		if (!target) return
		nextParentId = target.parentId === arrow.parentId ? arrow.parentId : parentPageId
	}

	if (nextParentId !== arrow.parentId) {
		editor.reparentShapes([arrowId], nextParentId)
	}

	const reparentedArrow = editor.getShape<TLArrowShape>(arrowId)
	if (!reparentedArrow) throw Error('no reparented arrow')

	const startSibling = editor.getShapeNearestSibling(reparentedArrow, startShape)
	const endSibling = editor.getShapeNearestSibling(reparentedArrow, endShape)

	let highestSibling = endSibling
	if (startSibling && (!endSibling || startSibling.index > endSibling.index)) {
		highestSibling = startSibling
	}
	if (!highestSibling) return

	const siblingIds = editor.getSortedChildIdsForParent(highestSibling.parentId)

	// Concurrent edits can leave several siblings at the same index. Skip all of them
	// so getIndexBetween always receives two distinct indices.
	let low = 0
	let high = siblingIds.length
	while (low < high) {
		const mid = Math.floor((low + high) / 2)
		if (editor.getShape(siblingIds[mid])!.index <= highestSibling.index) low = mid + 1
		else high = mid
	}

	// Bound arrows can share the gap above their targets. Moving one past another
	// would make them repeatedly reorder each other as their bindings update.
	if (reparentedArrow.index > highestSibling.index) {
		let i = low
		while (i < siblingIds.length) {
			const sibling = editor.getShape(siblingIds[i])!
			if (sibling.index > reparentedArrow.index) return
			if (sibling.type !== 'arrow') break
			i++
		}
		if (i === siblingIds.length) return
	}

	const nextIndex = low < siblingIds.length ? editor.getShape(siblingIds[low])!.index : undefined
	const finalIndex = getIndexBetween(highestSibling.index, nextIndex)

	if (finalIndex !== reparentedArrow.index) {
		editor.updateShapes([{ id: arrowId, type: 'arrow', index: finalIndex }])
	}
}

function getCommonFrameLikeBindingAncestor(
	editor: Editor,
	startShape: TLShape,
	endShape: TLShape
): TLShapeId | undefined {
	let ancestor: TLShape | undefined
	if (startShape.id === endShape.id) {
		ancestor = startShape
	} else if (editor.hasAncestor(startShape, endShape.id)) {
		ancestor = endShape
	} else if (editor.hasAncestor(endShape, startShape.id)) {
		ancestor = startShape
	}

	return ancestor && editor.isShapeFrameLike(ancestor) ? ancestor.id : undefined
}

function arrowDidUpdate(editor: Editor, arrowOrId: TLArrowShape | TLShapeId) {
	const arrow = typeof arrowOrId === 'string' ? editor.getShape<TLArrowShape>(arrowOrId) : arrowOrId
	if (!arrow) return

	const bindings = getArrowBindings(editor, arrow)
	for (const terminal of ['start', 'end'] as const) {
		const binding = bindings[terminal]
		if (!binding) continue
		const target = editor.getShape(binding.toId)
		if (!target || editor.getAncestorPageId(arrow) !== editor.getAncestorPageId(target)) {
			updateArrowTerminal({ editor, arrow, terminal, unbind: true })
		}
	}

	reparentArrow(editor, arrow.id)
}

/** @internal */
export function updateArrowTerminal({
	editor,
	arrow,
	terminal,
	unbind = false,
	useHandle = false,
}: {
	editor: Editor
	arrow: TLArrowShape
	terminal: 'start' | 'end'
	unbind?: boolean
	useHandle?: boolean
}) {
	const info = getArrowInfo(editor, arrow)
	if (!info) {
		throw new Error('expected arrow info')
	}

	const point = getValidTerminalPoint(
		useHandle ? info[terminal].handle : info[terminal].point,
		arrow.props[terminal]
	)
	let bend = arrow.props.bend
	if (info.type === 'arc') {
		const start =
			terminal === 'start' ? point : getValidTerminalPoint(info.start.handle, arrow.props.start)
		const end = terminal === 'end' ? point : getValidTerminalPoint(info.end.handle, arrow.props.end)
		bend = getBendAfterMovingTerminal(start, end, info.handleArc, bend)
	}

	editor.updateShape<TLArrowShape>({
		id: arrow.id,
		type: 'arrow',
		props: { [terminal]: { x: point.x, y: point.y }, bend },
	})
	if (unbind) removeArrowBinding(editor, arrow, terminal)
}

function getBendAfterMovingTerminal(
	start: Vec,
	end: Vec,
	{ center, radius }: TLArcInfo,
	bend: number
) {
	const direction = Vec.Sub(start, end)
	if (approximately(Vec.Len2(direction), 0)) return bend

	const midpoint = Vec.Med(start, end)
	const offset = direction
		.per()
		.uni()
		.mul(radius * 2 * Math.sign(bend))
	const target = Vec.Add(midpoint, offset)
	if (!Vec.IsFinite(center) || !Number.isFinite(radius) || !Vec.IsFinite(target)) return bend

	// A segment starting at the circle's center can cross its outline only once.
	const intersection = intersectLineSegmentCircle(center, target, center, radius)?.[0]
	if (!intersection) return bend

	const nextBend = Vec.Dist(midpoint, intersection) * Math.sign(bend)
	// Tiny rounding differences can trigger an endless cycle of binding updates.
	return approximately(nextBend, bend) ? bend : nextBend
}

function getValidTerminalPoint(
	point: { x: number; y: number },
	fallback: { x: number; y: number }
) {
	return Vec.From(Vec.IsFinite(point) ? point : fallback)
}
