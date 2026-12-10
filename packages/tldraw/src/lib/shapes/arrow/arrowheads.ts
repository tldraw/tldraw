import {
	HALF_PI,
	PI,
	Vec,
	VecLike,
	clamp,
	exhaustiveSwitchError,
	intersectCircleCircle,
} from '@tldraw/editor'
import { TLArrowInfo } from './arrow-types'

export function getArrowheadPaths(info: TLArrowInfo, strokeWidth: number) {
	const paths = []
	for (const side of ['start', 'end'] as const) {
		const d = getArrowheadPathForType(info, side, strokeWidth)
		if (d) paths.push({ side, d, clip: info[side].arrowhead !== 'arrow' })
	}
	return paths
}

function getArrowheadBase(info: TLArrowInfo, side: 'start' | 'end', strokeWidth: number) {
	const tip = info[side].point
	switch (info.type) {
		case 'straight': {
			const opposite = side === 'end' ? info.start.point : info.end.point
			const length = clamp(Vec.Dist(opposite, tip) / 5, strokeWidth, strokeWidth * 3)
			return Vec.Nudge(tip, opposite, length)
		}
		case 'arc': {
			const { center, radius, sweepFlag } = info.handleArc
			const length = clamp(Math.abs(info.bodyArc.length) / 5, strokeWidth, strokeWidth * 3)
			const intersections = intersectCircleCircle(tip, length, center, radius)
			return intersections[(side === 'end') === !!sweepFlag ? 0 : 1]
		}
		case 'elbow': {
			const { points } = info.route
			const previous = side === 'end' ? points[points.length - 2] : points[1]
			const length = clamp(Vec.ManhattanDist(previous, tip) / 2, strokeWidth, strokeWidth * 3)
			return Vec.Nudge(tip, previous, length)
		}
		default:
			exhaustiveSwitchError(info, 'type')
	}
}

function xy(point: VecLike) {
	return `${point.x} ${point.y}`
}

/** @public */
export function getArrowheadPathForType(
	info: TLArrowInfo,
	side: 'start' | 'end',
	strokeWidth: number
): string | undefined {
	const { arrowhead, point: tip } = info[side]
	if (arrowhead === 'none') return
	const point = getArrowheadBase(info, side, strokeWidth)
	const base = Vec.IsNaN(point) ? tip : point

	switch (arrowhead) {
		case 'arrow':
		case 'triangle': {
			const left = Vec.RotWith(base, tip, PI / 6)
			const right = Vec.RotWith(base, tip, -PI / 6)
			return arrowhead === 'arrow'
				? `M ${xy(left)} L ${xy(tip)} L ${xy(right)}`
				: `M ${xy(left)} L ${xy(right)} L ${xy(tip)} Z`
		}
		case 'bar':
		case 'inverted': {
			const halfWidth = Vec.Rot(Vec.Sub(base, tip).div(2), HALF_PI)
			const left = Vec.Add(tip, halfWidth)
			const right = Vec.Sub(tip, halfWidth)
			return arrowhead === 'bar'
				? `M ${xy(left)} L ${xy(right)}`
				: `M ${xy(left)} L ${xy(base)} L ${xy(right)} Z`
		}
		case 'square': {
			const back = Vec.Lrp(tip, base, 0.85)
			const halfWidth = Vec.Rot(Vec.Sub(back, tip).div(2), HALF_PI)
			const left = Vec.Add(tip, halfWidth)
			const right = Vec.Sub(tip, halfWidth)
			const backLeft = Vec.Add(back, halfWidth)
			const backRight = Vec.Sub(back, halfWidth)
			return `M ${xy(left)} L ${xy(backLeft)} L ${xy(backRight)} L ${xy(right)} Z`
		}
		case 'diamond': {
			const point = Vec.Lrp(tip, base, 0.75)
			const left = Vec.RotWith(point, tip, PI / 4)
			const right = Vec.RotWith(point, tip, -PI / 4)
			const back = Vec.Lrp(left, right, 0.5)
			back.add(Vec.Sub(back, tip))
			return `M ${xy(back)} L ${xy(right)} ${xy(tip)} L ${xy(left)} Z`
		}
		case 'dot': {
			const center = Vec.Lrp(tip, base, 0.45)
			const r = Vec.Dist(center, tip)
			return `M ${center.x - r},${center.y}
  a ${r},${r} 0 1,0 ${r * 2},0
  a ${r},${r} 0 1,0 -${r * 2},0 `
		}
		case 'pipe':
			return ''
		default:
			exhaustiveSwitchError(arrowhead)
	}
}
