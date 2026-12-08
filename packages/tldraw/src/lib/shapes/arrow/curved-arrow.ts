import {
	Editor,
	Geometry2dFilters,
	Mat,
	PI,
	PI2,
	TLArrowShape,
	Vec,
	VecLike,
	centerOfCircleFromThreePoints,
	clockwiseAngleDist,
	counterClockwiseAngleDist,
	isSafeFloat,
	minBy,
} from '@tldraw/editor'
import { TLArcInfo, TLArrowInfo } from './arrow-types'
import {
	BoundShapeInfo,
	MIN_ARROW_LENGTH,
	TLArrowBindings,
	WAY_TOO_BIG_ARROW_BEND_FACTOR,
	clampArrowTerminalToMask,
	getArrowTerminalsInArrowSpace,
	getArrowheadOffsets,
	getBoundShapeInfoForTerminal,
	getBoundShapeRelationships,
} from './shared'
import { getInvalidArrowInfo, getStraightArrowInfo } from './straight-arrow'

export function getCurvedArrowInfo(
	editor: Editor,
	shape: TLArrowShape,
	bindings: TLArrowBindings,
	arrowStrokeWidth?: number
): TLArrowInfo {
	const { arrowheadEnd, arrowheadStart, bend, scale } = shape.props

	if (Math.abs(bend) > Math.abs(bend * (WAY_TOO_BIG_ARROW_BEND_FACTOR * scale))) {
		return getStraightArrowInfo(editor, shape, bindings, arrowStrokeWidth)
	}

	const { start, end } = getArrowTerminalsInArrowSpace(editor, shape, bindings)
	const middle = Vec.Med(start, end).add(Vec.Sub(end, start).uni().per().mul(-bend))
	if (Vec.Equals(start, end)) {
		return getInvalidArrowInfo(shape, bindings, start, end, middle)
	}

	const handleArc = getArcInfo(start, end, middle)
	if (
		handleArc.length === 0 ||
		handleArc.size === 0 ||
		!isSafeFloat(handleArc.length) ||
		!isSafeFloat(handleArc.size)
	) {
		return getStraightArrowInfo(editor, shape, bindings, arrowStrokeWidth)
	}

	const { center, radius } = handleArc
	const isClockwise = bend < 0
	const angleDist = isClockwise ? clockwiseAngleDist : counterClockwiseAngleDist
	const handleStartAngle = Vec.Angle(center, start)
	const handleEndAngle = Vec.Angle(center, end)
	const handleSpan = angleDist(handleStartAngle, handleEndAngle)

	const startShape = getBoundShapeInfoForTerminal(editor, bindings.start, arrowheadStart)
	const endShape = getBoundShapeInfoForTerminal(editor, bindings.end, arrowheadEnd)
	const arrowPageTransform = editor.getShapePageTransform(shape)
	const a = start.clone()
	const b = end.clone()

	function intersectTarget(side: 'start' | 'end', target: BoundShapeInfo | undefined) {
		if (!target || target.isExact) return

		const inverse = Mat.Inverse(target.transform)
		const toLocal = (point: VecLike) =>
			Mat.applyToPoint(inverse, arrowPageTransform.applyToPoint(point))
		const localStart = toLocal(a)
		const localEnd = toLocal(b)
		const localCenter = toLocal(center)
		const anchor = side === 'start' ? localStart : localEnd
		const filters = Geometry2dFilters.EXCLUDE_NON_STANDARD
		const intersections = target.geometry.intersectCircle(localCenter, radius, filters)
		const startAngle = localCenter.angle(localStart)
		const span = angleDist(startAngle, localCenter.angle(localEnd))

		// Closed shapes can cross the arc several times. Prefer the crossing closest to
		// the quarter point at this end. For open paths, take the first crossing.
		const preferred = span * (side === 'start' ? 0.25 : 0.75)
		let point = minBy(intersections, (p) => {
			const distance = angleDist(startAngle, localCenter.angle(p))
			if (distance > span) return Infinity
			return target.isClosed ? Math.abs(distance - preferred) : distance
		})

		if (!point) {
			if (target.isClosed) {
				point = target.geometry.nearestPoint(anchor, filters)
				if (!Vec.DistMin(point, anchor, 1)) return
			} else {
				point = anchor
			}
		}

		const terminal = side === 'start' ? a : b
		terminal.setTo(editor.getPointInShapeSpace(shape, target.transform.applyToPoint(point)))
		target.didIntersect = true
	}

	// The end intersection is measured along the arc remaining after clipping the start.
	intersectTarget('start', startShape)
	intersectTarget('end', endShape)
	clampArrowTerminalToMask(editor, a, start, arrowPageTransform, startShape)
	clampArrowTerminalToMask(editor, b, end, arrowPageTransform, endShape)

	const { offsetA, offsetB, minLength } = getArrowheadOffsets(
		editor,
		shape,
		arrowStrokeWidth,
		startShape?.didIntersect ? startShape : undefined,
		endShape?.didIntersect ? endShape : undefined
	)
	const startAngle = Vec.Angle(center, a)
	const endAngle = Vec.Angle(center, b)
	const span = angleDist(startAngle, endAngle)
	const length = span * radius
	const direction = isClockwise ? 1 : -1

	function pointAtOffset(point: Vec, angle: number, offset: number) {
		if (offset === 0) return point
		const offsetAngle = angle + span * ((offset / length) * direction)
		return Vec.From(center).add(Vec.FromAngle(offsetAngle).mul(radius))
	}

	let bodyStart = pointAtOffset(a, startAngle, offsetA)
	let bodyEnd = pointAtOffset(b, endAngle, -offsetB)
	if (Vec.DistMin(bodyStart, bodyEnd, minLength)) {
		// Reverse the offsets on short arrows, but keep the body inside the handle arc.
		const factor = offsetA !== 0 && offsetB !== 0 ? -1.5 : -2
		const minOffsetA = 0.1 - angleDist(handleStartAngle, startAngle) * radius
		const minOffsetB = 0.1 - angleDist(endAngle, handleEndAngle) * radius
		bodyStart = pointAtOffset(a, startAngle, Math.max(offsetA * factor, minOffsetA))
		bodyEnd = pointAtOffset(b, endAngle, -Math.max(offsetB * factor, minOffsetB))
	}

	// Overlapping targets can hide intersections or reverse the body arc.
	if (startShape && endShape && !startShape.isExact && !endShape.isExact) {
		const bodyStartAngle = Vec.Angle(center, bodyStart)
		const bodyEndAngle = Vec.Angle(center, bodyEnd)
		const bodySpan = angleDist(bodyStartAngle, bodyEndAngle)
		const bodyLength = bodySpan * radius
		const relationship = getBoundShapeRelationships(editor, startShape.shape.id, endShape.shape.id)

		if (relationship === 'double-bound' && bodyLength < 30) {
			bodyStart.setTo(start)
			bodyEnd.setTo(end)
		} else if (relationship === 'safe') {
			if (!startShape.didIntersect) bodyStart.setTo(start)
			if (
				!endShape.didIntersect ||
				angleDist(handleStartAngle, bodyStartAngle) > angleDist(handleStartAngle, bodyEndAngle)
			) {
				const fraction = Math.min(0.9, (MIN_ARROW_LENGTH * scale) / bodyLength)
				const angle = bodyStartAngle + bodySpan * (fraction * direction)
				bodyEnd.setTo(center).add(Vec.FromAngle(angle).mul(radius))
			}
		}
	}

	const from = Vec.Angle(center, bodyStart)
	const bodySpan = angleDist(from, Vec.Angle(center, bodyEnd))
	middle.setTo(center).add(Vec.FromAngle(from + bodySpan * (0.5 * direction)).mul(radius))
	if (bodySpan > handleSpan) {
		middle.rotWith(center, PI)
		const temp = bodyStart
		bodyStart = bodyEnd
		bodyEnd = temp
	}

	if (bodyStart.equals(bodyEnd)) {
		bodyStart.setTo(middle).addXY(1, 1)
		bodyEnd.setTo(middle).subXY(1, 1)
	}

	const bodyArc = getArcInfo(bodyStart, bodyEnd, middle)
	return {
		bindings,
		type: 'arc',
		start: { point: bodyStart, handle: start, arrowhead: arrowheadStart },
		end: { point: bodyEnd, handle: end, arrowhead: arrowheadEnd },
		middle,
		handleArc,
		bodyArc,
		isValid: bodyArc.length !== 0 && isFinite(bodyArc.center.x) && isFinite(bodyArc.center.y),
	}
}

function getArcInfo(a: VecLike, b: VecLike, c: VecLike): TLArcInfo {
	const center = centerOfCircleFromThreePoints(a, b, c) ?? Vec.Med(a, b)
	const radius = Vec.Dist(center, a)
	const sweepFlag = +Vec.Clockwise(a, c, b)
	const ab = Vec.Dist(a, b)
	const bc = Vec.Dist(b, c)
	const ca = Vec.Dist(c, a)
	const theta = Math.acos((bc * bc + ca * ca - ab * ab) / (2 * bc * ca)) * 2
	const largeArcFlag = +(PI > theta)
	const size = (PI2 - theta) * (sweepFlag ? 1 : -1)

	return { center, radius, size, length: size * radius, largeArcFlag, sweepFlag }
}
