import { Vec, VecLike } from '../Vec'
import { Geometry2d } from './Geometry2d'

export class EdgeSnapshot {
	constructor(
		readonly start: Vec,
		readonly end: Vec,
		readonly dx: number,
		readonly dy: number
	) {}
}

/** @public */
export class Edge2d extends Geometry2d {
	private _start: Vec
	private _end: Vec
	private _dx: number
	private _dy: number
	private _len2: number

	constructor(config: { start: Vec; end: Vec }) {
		super({ ...config, isClosed: false, isFilled: false })
		const { start, end } = config

		this._start = start
		this._end = end

		if (config instanceof EdgeSnapshot) {
			this._dx = config.dx
			this._dy = config.dy
		} else {
			this._dx = end.x - start.x
			this._dy = end.y - start.y
		}
		this._len2 = this._dx * this._dx + this._dy * this._dy
	}

	override getLength() {
		return Math.sqrt(this._len2)
	}

	override getVertices(): Vec[] {
		return [this._start, this._end]
	}

	override nearestPoint(point: VecLike): Vec {
		// Inlined: Vec.NearestPointOnLineSegment(start, end, point)
		// Uses precomputed dx/dy/len2 and parametric t-clamping instead of Vec allocations.
		const { _start: start, _end: end, _dx: dx, _dy: dy, _len2: len2 } = this
		if (len2 === 0) return start

		const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / len2
		if (t <= 0) return start
		if (t >= 1) return end
		return new Vec(start.x + dx * t, start.y + dy * t)
	}

	override distanceToPoint(point: VecLike, _hitInside = false): number {
		return Math.sqrt(
			distanceToEdgeSquared(this._start, this._end, point, this._dx, this._dy, this._len2)
		)
	}

	getSvgPathData(first = true) {
		const { _start: start, _end: end } = this
		return `${first ? `M${start}` : ``} L${end}`
	}
}

// At either endpoint use its exact coordinates. Reconstructing the end as start + delta can
// round differently and turn an exact hit into a miss.
export function distanceToEdgeSquared(
	start: VecLike,
	end: VecLike,
	point: VecLike,
	dx: number,
	dy: number,
	len2 = dx * dx + dy * dy
) {
	if (len2 === 0) return Vec.Dist2(point, start)
	const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / len2
	if (t <= 0) return Vec.Dist2(point, start)
	if (t >= 1) return Vec.Dist2(point, end)
	const ex = point.x - (start.x + dx * t)
	const ey = point.y - (start.y + dy * t)
	return ex * ex + ey * ey
}
