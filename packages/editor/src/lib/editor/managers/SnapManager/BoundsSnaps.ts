import { computed } from '@tldraw/state'
import { TLShape, TLShapeId, VecModel } from '@tldraw/tlschema'
import { assertExists, dedupe, uniqueId } from '@tldraw/utils'
import {
	Box,
	SelectionCorner,
	SelectionEdge,
	flipSelectionHandleX,
	flipSelectionHandleY,
	isSelectionCorner,
} from '../../../primitives/Box'
import { Mat } from '../../../primitives/Mat'
import { rangeIntersection, rangesOverlap } from '../../../primitives/utils'
import { Vec, VecLike } from '../../../primitives/Vec'
import type { Editor } from '../../Editor'
import type { GapsSnapIndicator, PointsSnapIndicator, SnapData, SnapManager } from './SnapManager'

/**
 * When moving or resizing shapes, the bounds of the shape can snap to key geometry on other nearby
 * shapes. Customize how a shape snaps to others with {@link ShapeUtil.getBoundsSnapGeometry}.
 *
 * @public
 */
export interface BoundsSnapGeometry {
	/**
	 * Points that this shape will snap to. By default, this will be the corners and center of the
	 * shapes bounding box. To disable snapping to a specific point, use an empty array.
	 */
	points?: VecModel[]
}

/** @public */
export interface BoundsSnapPoint {
	id: string
	x: number
	y: number
	handle?: SelectionCorner
}

interface PointSnap {
	type: 'points'
	selection: VecModel
	target: VecModel
	nudge: number
}

interface GapSnap {
	type: 'gap'
	position: 'before' | 'center' | 'after'
	gap: Gap
	nudge: number
}

function getSnapEdges(bounds: Box): Record<SelectionEdge, [Vec, Vec]> {
	// Gap indicators need both ends of each edge in ascending order.
	const [topLeft, topRight, bottomRight, bottomLeft] = bounds.corners
	return {
		top: [topLeft, topRight],
		right: [topRight, bottomRight],
		bottom: [bottomLeft, bottomRight],
		left: [topLeft, bottomLeft],
	}
}

interface GapNode {
	id: TLShapeId
	pageBounds: Box
	edges: Record<SelectionEdge, [Vec, Vec]>
}

interface Gap {
	// e.g.
	//      start
	//      edge     │         breadth
	//               │       intersection
	//               ▼        [40,100]           end
	//                            │            │ edge
	// ┌───────────┐ │ 100,0      │            │
	// │           │ │            ▼            ▼
	// │           │ │
	// │  start    │ │            │     200,40 │ ┌───────────┐
	// │  node     │ │            │            │ │           │
	// │           │ ├────────────┼────────────┤ │  end      │
	// │           │ │            │            │ │  node     │
	// └───────────┘ │ 100,100    │            │ │           │
	//                                         │ │           │
	//                                 200,120 │ └───────────┘
	//
	//                       length 100
	//               ◄─────────────────────────►
	startNode: GapNode
	endNode: GapNode
	startEdge: [Vec, Vec]
	endEdge: [Vec, Vec]
	length: number
	breadthIntersection: [number, number]
}

const round = (x: number) => {
	// round numbers to avoid glitches for floating point rounding errors
	const decimalPlacesTolerance = 8
	return Math.round(x * 10 ** decimalPlacesTolerance) / 10 ** decimalPlacesTolerance
}

function collectGaps(along: GapNode[], across: GapNode[], direction: 'horizontal' | 'vertical') {
	const horizontal = direction === 'horizontal'
	const active = new Set<{
		node: GapNode
		start: number
		end: number
		min: number
		max: number
	}>()
	const backward: Record<TLShapeId, Gap[]> = {}

	// Sweep perpendicular to the gaps. Once a shape ends at or before the sweep
	// line, it can't overlap any later shape.
	for (const node of across) {
		const { minX, maxX, minY, maxY } = node.pageBounds
		const current = horizontal
			? { node, start: minX, end: maxX, min: minY, max: maxY }
			: { node, start: minY, end: maxY, min: minX, max: maxX }

		for (const other of active) {
			if (other.max <= current.min) {
				active.delete(other)
				continue
			}
			// A zero-width or zero-height shape may start exactly on the other edge.
			if (other.min >= current.max) continue

			const otherFirst = other.start < current.start
			const start = otherFirst ? other : current
			const end = otherFirst ? current : other
			const length = end.start - start.end
			if (length <= 0) continue

			const gaps = (backward[end.node.id] ??= [])
			gaps.push({
				startNode: start.node,
				endNode: end.node,
				startEdge: horizontal ? start.node.edges.right : start.node.edges.bottom,
				endEdge: horizontal ? end.node.edges.left : end.node.edges.top,
				length,
				breadthIntersection: [current.min, Math.min(current.max, other.max)],
			})
		}
		active.add(current)
	}

	// Equal-distance snaps use the first match. Visit ends and then starts in axis
	// order to preserve the original tie order without sorting every gap.
	const forward: Record<TLShapeId, Gap[]> = {}
	for (const end of along) {
		const gaps = backward[end.id]
		if (!gaps) continue
		for (const gap of gaps) {
			const outgoing = (forward[gap.startNode.id] ??= [])
			outgoing.push(gap)
		}
		gaps.length = 0
	}
	const all: Gap[] = []
	for (const start of along) {
		const gaps = forward[start.id]
		if (!gaps) continue
		for (const gap of gaps) {
			all.push(gap)
			backward[gap.endNode.id].push(gap)
		}
	}
	return { all, forward, backward }
}

function findAdjacentGaps(
	gaps: ReturnType<typeof collectGaps>,
	shapeId: TLShapeId,
	gapLength: number,
	direction: 'forward' | 'backward',
	intersection: [number, number]
): Gap[] {
	const adjacent = gaps[direction]
	const length = round(gapLength)
	const matches = new Set<Gap>()
	const visited = new Map<TLShapeId, [number, number][]>()
	const pending = [{ shapeId, intersection }]

	while (pending.length) {
		const { shapeId, intersection } = pending.pop()!
		const candidates = adjacent[shapeId]
		if (!candidates) continue

		// Paths can rejoin with different breadths. A wider path may reach more gaps.
		const previous = visited.get(shapeId)
		if (previous?.some(([min, max]) => min <= intersection[0] && max >= intersection[1])) continue
		if (previous) previous.push(intersection)
		else visited.set(shapeId, [intersection])

		const next = []
		for (const gap of candidates) {
			if (round(gap.length) !== length) continue
			const [min, max] = gap.breadthIntersection
			// A line can collapse both breadths to the same point.
			const samePoint = min === max && min === intersection[0] && min === intersection[1]
			if (!samePoint && !rangesOverlap(min, max, intersection[0], intersection[1])) continue

			matches.add(gap)
			next.push({
				shapeId: direction === 'forward' ? gap.endNode.id : gap.startNode.id,
				intersection: rangeIntersection(min, max, intersection[0], intersection[1])!,
			})
		}
		// Preserve the order of overlapping guides when following branches on the stack.
		pending.push(...next.reverse())
	}

	return Array.from(matches)
}

function sameEdge(a: [VecLike, VecLike], b: [VecLike, VecLike]) {
	return (
		a === b ||
		(round(a[0].x) === round(b[0].x) &&
			round(a[0].y) === round(b[0].y) &&
			round(a[1].x) === round(b[1].x) &&
			round(a[1].y) === round(b[1].y))
	)
}

function dedupeGapSnaps(snaps: GapsSnapIndicator[]) {
	// Longer guides can contain both edges of a shorter guide in separate gaps.
	snaps.sort((a, b) => b.gaps.length - a.gaps.length)
	return snaps.filter((snap, i) => {
		for (let j = 0; j < i; j++) {
			const other = snaps[j]
			if (other.direction !== snap.direction) continue
			if (
				snap.gaps.every(
					(gap) =>
						other.gaps.some((g) => sameEdge(gap.startEdge, g.startEdge)) &&
						other.gaps.some((g) => sameEdge(gap.endEdge, g.endEdge))
				)
			) {
				return false
			}
		}
		return true
	})
}

/** @public */
export class BoundsSnaps {
	readonly editor: Editor
	constructor(readonly manager: SnapManager) {
		this.editor = manager.editor
	}

	@computed private getSnapPointsCache() {
		const { editor } = this
		return editor.store.createComputedCache<BoundsSnapPoint[], TLShape>('snapPoints', (shape) => {
			const pageTransform = editor.getShapePageTransform(shape.id)
			const boundsSnapGeometry = editor.getShapeUtil(shape).getBoundsSnapGeometry(shape)
			const snapPoints =
				boundsSnapGeometry.points ?? editor.getShapeGeometry(shape).bounds.cornersAndCenter

			return snapPoints.map((point, i) => {
				const { x, y } = Mat.applyToPoint(pageTransform, point)
				return { x, y, id: `${shape.id}:${i}` }
			})
		})
	}

	getSnapPoints(shapeId: TLShapeId) {
		return this.getSnapPointsCache().get(shapeId) ?? []
	}

	// Points which belong to snappable shapes
	@computed private getSnappablePoints() {
		const snapPointsCache = this.getSnapPointsCache()
		const snappableShapes = this.manager.getSnappableShapes()
		const result: BoundsSnapPoint[] = []

		for (const shapeId of snappableShapes) {
			const snapPoints = snapPointsCache.get(shapeId)
			if (snapPoints) {
				result.push(...snapPoints)
			}
		}

		return result
	}

	@computed private getVisibleGaps() {
		const nodes = Array.from(this.manager.getSnappableShapes(), (id) => {
			const pageBounds = assertExists(this.editor.getShapePageBounds(id))
			return { id, pageBounds, edges: getSnapEdges(pageBounds) }
		})
		const byX = nodes.sort((a, b) => a.pageBounds.minX - b.pageBounds.minX)
		const byY = [...byX].sort((a, b) => a.pageBounds.minY - b.pageBounds.minY)
		return {
			horizontal: collectGaps(byX, byY, 'horizontal'),
			vertical: collectGaps(byY, byX, 'vertical'),
		}
	}

	snapTranslateShapes({
		lockedAxis,
		initialSelectionPageBounds,
		initialSelectionSnapPoints,
		dragDelta,
	}: {
		lockedAxis: 'x' | 'y' | null
		initialSelectionSnapPoints: BoundsSnapPoint[]
		initialSelectionPageBounds: Box
		dragDelta: Vec
	}): SnapData {
		const bounds = initialSelectionPageBounds.clone().translate(dragDelta)
		const points = initialSelectionSnapPoints.map((point) => Vec.Add(point, dragDelta))
		const targets = this.getSnappablePoints()
		const { horizontal, vertical } = this.getVisibleGaps()

		const findSnaps = (threshold: number) => {
			const { x, y } = collectPointSnaps(points, targets, threshold)
			x.collectGaps(horizontal.all, bounds)
			y.collectGaps(vertical.all, bounds)
			return { x, y }
		}

		const nearest = findSnaps(this.manager.getSnapThreshold())
		const nudge = new Vec(
			lockedAxis === 'x' ? 0 : nearest.x.getNudge(),
			lockedAxis === 'y' ? 0 : nearest.y.getNudge()
		)

		// A nudge on one axis can change which gaps overlap on the other.
		for (const point of points) point.add(nudge)
		bounds.translate(nudge)
		const { x, y } = findSnaps(0)
		const edges = getSnapEdges(bounds)
		const gapLines = dedupeGapSnaps([
			...x.getGapLines(horizontal, bounds, edges),
			...y.getGapLines(vertical, bounds, edges),
		])
		this.manager.setIndicators([...gapLines, ...x.getPointLines(), ...y.getPointLines()])
		return { nudge }
	}

	snapResizeShapes({
		initialSelectionPageBounds,
		dragDelta,
		handle: originalHandle,
		isAspectRatioLocked,
		isResizingFromCenter,
	}: {
		// the page bounds when the pointer went down, before any dragging
		initialSelectionPageBounds: Box
		// how far the pointer has been dragged
		dragDelta: Vec

		handle: SelectionCorner | SelectionEdge
		isAspectRatioLocked: boolean
		isResizingFromCenter: boolean
	}): SnapData {
		const resize = (delta: Vec) => {
			const scale = isResizingFromCenter ? 2 : 1
			const result = Box.Resize(
				initialSelectionPageBounds,
				originalHandle,
				delta.x * scale,
				delta.y * scale,
				isAspectRatioLocked
			)
			if (isResizingFromCenter) result.box.center = initialSelectionPageBounds.center
			return result
		}

		const { box, scaleX, scaleY } = resize(dragDelta)
		let handle = originalHandle
		if (scaleX < 0) handle = flipSelectionHandleX(handle)
		if (scaleY < 0) handle = flipSelectionHandleY(handle)

		const targets = this.getSnappablePoints()
		const { x, y } = collectPointSnaps(
			getResizeSnapPointsForHandle(handle, box),
			targets,
			this.manager.getSnapThreshold()
		)
		const nudge = new Vec(
			handle === 'top' || handle === 'bottom' ? 0 : x.getNudge(),
			handle === 'left' || handle === 'right' ? 0 : y.getNudge()
		)

		if (isAspectRatioLocked && isSelectionCorner(handle) && nudge.len() !== 0) {
			// Follow the closer snap along the diagonal. Exact ties favor y.
			const sign = handle === 'bottom_left' || handle === 'top_right' ? -1 : 1
			const ratio = sign * initialSelectionPageBounds.aspectRatio
			if (x.hasSnap() && (!y.hasSnap() || Math.abs(nudge.x) < Math.abs(nudge.y))) {
				nudge.y = nudge.x / ratio
			} else {
				nudge.x = nudge.y * ratio
			}
		}

		// Only the dragged corners choose the nudge, but all corners can show guides.
		const snapped = resize(Vec.Add(dragDelta, nudge))
		const exact = collectPointSnaps(snapped.box.corners, targets, 0)
		this.manager.setIndicators([...exact.x.getPointLines(), ...exact.y.getPointLines()])
		return { nudge }
	}
}

function getResizeSnapPointsForHandle(handle: SelectionCorner | SelectionEdge, box: Box) {
	if (isSelectionCorner(handle)) return [box.getHandlePoint(handle)]
	const [topLeft, topRight, bottomRight, bottomLeft] = box.corners
	switch (handle) {
		case 'top':
			return [topLeft, topRight]
		case 'right':
			return [topRight, bottomRight]
		case 'bottom':
			return [bottomRight, bottomLeft]
		case 'left':
			return [topLeft, bottomLeft]
	}
}

function collectPointSnaps(points: VecModel[], targets: VecModel[], threshold: number) {
	const x = new AxisSnaps('x', threshold)
	const y = new AxisSnaps('y', threshold)
	for (const point of points) {
		for (const target of targets) {
			x.addPoint(point, target, target.x - point.x)
			y.addPoint(point, target, target.y - point.y)
		}
	}
	return { x, y }
}

class AxisSnaps {
	private readonly snaps: (PointSnap | GapSnap)[] = []
	private minOffset: number

	constructor(
		private readonly axis: 'x' | 'y',
		threshold: number
	) {
		this.minOffset = round(threshold)
	}

	hasSnap() {
		return this.snaps.length > 0
	}

	getNudge() {
		return this.snaps[0]?.nudge ?? 0
	}

	// Keep ties for the guides. The first match determines the direction of the nudge.
	private updateMinOffset(nudge: number) {
		const offset = round(Math.abs(nudge))
		if (offset < this.minOffset) {
			this.snaps.length = 0
			this.minOffset = offset
		}
		return offset === this.minOffset
	}

	addPoint(selection: VecModel, target: VecModel, nudge: number) {
		if (this.updateMinOffset(nudge)) this.snaps.push({ type: 'points', selection, target, nudge })
	}

	collectGaps(gaps: Gap[], bounds: Box) {
		const horizontal = this.axis === 'x'
		const min = horizontal ? bounds.minX : bounds.minY
		const max = horizontal ? bounds.maxX : bounds.maxY
		const mid = horizontal ? bounds.midX : bounds.midY
		const size = horizontal ? bounds.width : bounds.height
		const crossMin = horizontal ? bounds.minY : bounds.minX
		const crossMax = horizontal ? bounds.maxY : bounds.maxX

		for (const gap of gaps) {
			const [start, end] = gap.breadthIntersection
			if (!rangesOverlap(start, end, crossMin, crossMax)) continue

			if (gap.length > size) {
				const startEdge = horizontal ? gap.startEdge[0].x : gap.startEdge[0].y
				this.addGap(gap, 'center', startEdge + gap.length / 2 - mid)
			}

			const before = horizontal ? gap.startNode.pageBounds.minX : gap.startNode.pageBounds.minY
			const after = horizontal ? gap.endNode.pageBounds.maxX : gap.endNode.pageBounds.maxY
			this.addGap(gap, 'before', before - gap.length - max)
			this.addGap(gap, 'after', after + gap.length - min)
		}
	}

	private addGap(gap: Gap, position: GapSnap['position'], nudge: number) {
		if (!this.updateMinOffset(nudge)) return
		const snap: GapSnap = { type: 'gap', gap, position, nudge }

		if (position === 'center') {
			// Only the smallest overlapping center gap adds useful information.
			//                ┌───────────────┐
			//                │               │
			//                └──────┬────┬───┘
			//                       ┼    │
			//                 ┌─────┴┐   │
			//                 │      │   ┼
			//                 └─────┬┘   │
			//                       ┼    │
			//                   ┌───┴────┴───────┐
			//                   │                │  ◄────  i'm dragging this one
			//                   └───┬────┬───────┘
			//            ─────►     ┼    │
			//                 ┌─────┴┐   │                don't show these
			// show these      │      │   ┼                larger gaps since
			// smaller         └─────┬┘   │ ◄───────────── the smaller ones
			// gaps                  ┼    │                cover the same
			//              ─────►  ┌┴────┴─────┐          information
			//                      │           │
			//                      └───────────┘
			//
			// but we want to show all of these ones since the gap breadths don't overlap
			//            ┌─────────────┐
			//            │             │
			// ┌────┐     └───┬─────────┘
			// │    │         │
			// └──┬─┘         ┼
			//    ┼           │
			// ┌──┴───────────┴─┐
			// │                │ ◄───── i'm dragging this one
			// └──┬───────────┬─┘
			//    ┼           │
			// ┌──┴────┐      ┼
			// │       │      │
			// └───────┘    ┌─┴───────┐
			//              │         │
			//              └─────────┘
			for (let i = 0; i < this.snaps.length; i++) {
				const other = this.snaps[i]
				if (other.type !== 'gap' || other.position !== 'center') continue
				if (!rangesOverlap(...gap.breadthIntersection, ...other.gap.breadthIntersection)) continue
				if (gap.length < other.gap.length) this.snaps[i] = snap
				return
			}
		}

		this.snaps.push(snap)
	}

	getPointLines(): PointsSnapIndicator[] {
		const groups: Record<number, PointSnap[]> = {}
		for (const snap of this.snaps) {
			if (snap.type !== 'points') continue
			const key = round(snap.target[this.axis])
			const group = (groups[key] ??= [])
			group.push(snap)
		}
		return Object.values(groups).map((group) => ({
			id: uniqueId(),
			type: 'points',
			points: dedupe(
				group
					.map((snap) => Vec.From(snap.target))
					.concat(group.map((snap) => Vec.From(snap.selection))),
				Vec.Equals
			),
		}))
	}

	getGapLines(gaps: ReturnType<typeof collectGaps>, bounds: Box, edges: GapNode['edges']) {
		const horizontal = this.axis === 'x'
		const direction = horizontal ? 'horizontal' : 'vertical'
		const start = horizontal ? 'left' : 'top'
		const end = horizontal ? 'right' : 'bottom'
		const size = horizontal ? bounds.width : bounds.height
		const crossMin = horizontal ? bounds.minY : bounds.minX
		const crossMax = horizontal ? bounds.maxY : bounds.maxX
		const lines: GapsSnapIndicator[] = []

		for (const snap of this.snaps) {
			if (snap.type !== 'gap') continue
			const { startNode, endNode, startEdge, endEdge, length, breadthIntersection } = snap.gap
			const intersection = rangeIntersection(...breadthIntersection, crossMin, crossMax)!
			const spacing = snap.position === 'center' ? (length - size) / 2 : length
			let guide: GapsSnapIndicator['gaps'] =
				snap.position === 'before'
					? []
					: findAdjacentGaps(gaps, startNode.id, spacing, 'backward', intersection)

			switch (snap.position) {
				case 'before':
					guide.push(
						{ startEdge: edges[end], endEdge: startNode.edges[start] },
						{ startEdge, endEdge }
					)
					break
				case 'center':
					guide.push({ startEdge, endEdge: edges[start] }, { startEdge: edges[end], endEdge })
					break
				case 'after':
					guide.push(
						{ startEdge, endEdge },
						{ startEdge: endNode.edges[end], endEdge: edges[start] }
					)
					break
			}

			if (snap.position !== 'after') {
				// A branching guide can exceed the argument limit of push(...gaps).
				guide = guide.concat(findAdjacentGaps(gaps, endNode.id, spacing, 'forward', intersection))
			}

			lines.push({ type: 'gaps', direction, id: uniqueId(), gaps: guide })
		}
		return lines
	}
}
