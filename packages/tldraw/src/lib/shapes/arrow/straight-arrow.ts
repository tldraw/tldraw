import { Editor, Geometry2dFilters, Mat, TLArrowShape, Vec, minBy } from '@tldraw/editor'
import { TLStraightArrowInfo } from './arrow-types'
import {
	BoundShapeInfo,
	MIN_ARROW_LENGTH,
	TLArrowBindings,
	clampArrowTerminalToMask,
	getArrowTerminalsInArrowSpace,
	getArrowheadOffsets,
	getBoundShapeInfoForTerminal,
	getBoundShapeRelationships,
} from './shared'

export function getStraightArrowInfo(
	editor: Editor,
	shape: TLArrowShape,
	bindings: TLArrowBindings,
	arrowStrokeWidth?: number
): TLStraightArrowInfo {
	const { arrowheadStart, arrowheadEnd, scale } = shape.props
	const { start, end } = getArrowTerminalsInArrowSpace(editor, shape, bindings)
	if (Vec.Equals(start, end)) {
		return getInvalidArrowInfo(shape, bindings, start, end, Vec.Med(start, end))
	}

	const startShape = getBoundShapeInfoForTerminal(editor, bindings.start, arrowheadStart)
	const endShape = getBoundShapeInfoForTerminal(editor, bindings.end, arrowheadEnd)
	const arrowPageTransform = editor.getShapePageTransform(shape)
	const a = start.clone()
	const b = end.clone()
	updateArrowheadPointWithBoundShape(b, start, arrowPageTransform, endShape)
	updateArrowheadPointWithBoundShape(a, end, arrowPageTransform, startShape)
	clampArrowTerminalToMask(editor, b, end, arrowPageTransform, endShape)
	clampArrowTerminalToMask(editor, a, start, arrowPageTransform, startShape)

	const relationship = getBoundShapeRelationships(editor, startShape?.shape.id, endShape?.shape.id)
	const handleDirection = Vec.Sub(end, start).uni()
	const shortLength = MIN_ARROW_LENGTH * scale

	// Overlapping targets can hide one or both intersections. Keep a short segment visible.
	if (
		relationship === 'safe' &&
		startShape &&
		endShape &&
		!startShape.isExact &&
		!endShape.isExact
	) {
		if (endShape.didIntersect && !startShape.didIntersect && startShape.isClosed) {
			a.setTo(b).add(Vec.Mul(handleDirection, shortLength))
		} else if (!endShape.didIntersect && endShape.isClosed) {
			b.setTo(a).sub(Vec.Mul(handleDirection, shortLength))
		}
	}

	const direction = Vec.Sub(b, a).uni()
	const didFlip = !Vec.Equals(direction, handleDirection)
	if (didFlip) direction.mul(-1)

	const { offsetA, offsetB, minLength } = getArrowheadOffsets(
		editor,
		shape,
		arrowStrokeWidth,
		relationship === 'double-bound' || relationship === 'start-contains-end'
			? undefined
			: startShape,
		relationship === 'double-bound' || relationship === 'end-contains-start' ? undefined : endShape
	)

	const offsetStart = Vec.Mul(direction, offsetA)
	const offsetEnd = Vec.Mul(direction, offsetB)
	if (Vec.DistMin(Vec.Add(a, offsetStart), Vec.Sub(b, offsetEnd), minLength)) {
		const factor = offsetA !== 0 && offsetB !== 0 ? -1.5 : -1
		offsetStart.mul(factor)
		offsetEnd.mul(factor)
	}
	a.add(offsetStart)
	b.sub(offsetEnd)

	// When the body reverses, keep the middle handle between the original handles.
	if (didFlip && startShape && endShape) {
		b.setTo(a).add(Vec.Mul(direction, shortLength))
	}

	const length = Vec.Dist(a, b)
	return {
		bindings,
		type: 'straight',
		start: { handle: start, point: a, arrowhead: arrowheadStart },
		end: { handle: end, point: b, arrowhead: arrowheadEnd },
		middle: didFlip ? Vec.Med(start, end) : Vec.Med(a, b),
		isValid: length > 0,
		length,
	}
}

export function getInvalidArrowInfo(
	shape: TLArrowShape,
	bindings: TLArrowBindings,
	start: Vec,
	end: Vec,
	middle: Vec
): TLStraightArrowInfo {
	return {
		bindings,
		type: 'straight',
		start: { handle: start, point: start, arrowhead: shape.props.arrowheadStart },
		end: { handle: end, point: end, arrowhead: shape.props.arrowheadEnd },
		middle,
		isValid: false,
		length: 0,
	}
}

function updateArrowheadPointWithBoundShape(
	point: Vec,
	opposite: Vec,
	arrowPageTransform: Mat,
	target?: BoundShapeInfo
) {
	if (!target || target.isExact) return

	const inverse = Mat.Inverse(target.transform)
	const from = Mat.applyToPoint(inverse, arrowPageTransform.applyToPoint(opposite))
	const to = Mat.applyToPoint(inverse, arrowPageTransform.applyToPoint(point))
	const filters = Geometry2dFilters.EXCLUDE_NON_STANDARD
	const intersections = target.geometry.intersectLineSegment(from, to, filters)
	let intersection = minBy(intersections, (p) => Vec.Dist2(p, from))

	if (!intersection) {
		// Accept a near miss within one pixel of the target.
		intersection = target.geometry.nearestPoint(to, filters)
		if (!Vec.DistMin(intersection, to, 1)) return
	}

	const pagePoint = target.transform.applyToPoint(intersection)
	point.setTo(Mat.applyToPoint(Mat.Inverse(arrowPageTransform), pagePoint))
	target.didIntersect = true
}
