import { linesIntersect } from '../intersect'
import { pointInPolygon } from '../utils'
import { Vec, VecLike } from '../Vec'
import { Geometry2d, Geometry2dOptions } from './Geometry2d'

/** @public */
export class Polyline2d extends Geometry2d {
	private _points: Vec[]

	constructor(config: Omit<Geometry2dOptions, 'isFilled' | 'isClosed'> & { points: Vec[] }) {
		super({ isClosed: false, isFilled: false, ...config })
		const { points } = config
		this._points = points

		if (points.length < 2) {
			throw new Error('Polyline2d: points must be an array of at least 2 points')
		}
	}

	getVertices() {
		return this._points
	}

	nearestPoint(point: VecLike): Vec {
		const { vertices } = this
		const nearest = new Vec(vertices[0].x, vertices[0].y)
		distanceToPolyline(this, point, nearest)
		return nearest
	}

	override hitTestPoint(point: VecLike, margin = 0, hitInside = false): boolean {
		return this.distanceToPoint(point, hitInside) <= margin
	}

	override distanceToPoint(point: VecLike, hitInside = false): number {
		let distance = distanceToPolyline(this, point)
		if (Number.isNaN(distance)) distance = Infinity
		if (this.isClosed && (this.isFilled || hitInside) && pointInPolygon(point, this.vertices)) {
			return -distance
		}
		return distance
	}

	hitTestLineSegment(A: VecLike, B: VecLike, distance = 0): boolean {
		const { vertices, isClosed } = this
		const limit = isClosed ? vertices.length : vertices.length - 1
		if (limit <= 0) return false

		// A point query measures distance to the outline, even inside a filled polygon.
		// A line query tests crossings and the distance of each vertex to AB (#10556).
		if (Vec.Equals(A, B)) return distanceToPolyline(this, A) <= distance

		let startDistance = Vec.DistanceToLineSegment(A, B, vertices[0])
		for (let i = 0; i < limit; i++) {
			const end = i + 1 < vertices.length ? vertices[i + 1] : vertices[0]
			const endDistance = Vec.DistanceToLineSegment(A, B, end)
			if (linesIntersect(A, B, vertices[i], end)) {
				if (distance >= 0) return true
			} else if (!Number.isFinite(startDistance) && !Number.isFinite(endDistance)) {
				throw Error('nearest point not found')
			} else if (startDistance <= distance || endDistance <= distance) {
				return true
			}
			startDistance = endDistance
		}
		return false
	}

	getSvgPathData(): string {
		const { vertices } = this
		if (vertices.length < 2) return ''
		return vertices.reduce((acc, vertex, i) => {
			if (i === 0) return `M ${vertex.x} ${vertex.y}`
			return `${acc} L ${vertex.x} ${vertex.y}`
		}, '')
	}
}

// When supplied, nearest is both the initial candidate and the output. Polylines keep
// their first vertex on a tie, while Béziers choose the first projected point.
export function distanceToPolyline(line: Polyline2d, point: VecLike, nearest?: Vec) {
	const { vertices, isClosed } = line
	// An invalid projection must miss even when the hit margin is Infinity.
	let bestDist2 = nearest ? Vec.Dist2(point, nearest) : NaN
	const limit = isClosed ? vertices.length : vertices.length - 1
	for (let i = 0; i < limit; i++) {
		const start = vertices[i]
		const end = i + 1 < vertices.length ? vertices[i + 1] : vertices[0]
		const dx = end.x - start.x
		const dy = end.y - start.y
		const len2 = dx * dx + dy * dy
		const t = len2 === 0 ? 0 : ((point.x - start.x) * dx + (point.y - start.y) * dy) / len2

		// Reconstructing an endpoint as start + delta can round an exact hit into a miss.
		let x: number, y: number
		if (t <= 0) {
			x = start.x
			y = start.y
		} else if (t >= 1) {
			x = end.x
			y = end.y
		} else {
			x = start.x + dx * t
			y = start.y + dy * t
		}
		const ex = point.x - x
		const ey = point.y - y
		const dist2 = ex * ex + ey * ey
		if (dist2 < bestDist2 || (!nearest && Number.isNaN(bestDist2))) {
			bestDist2 = dist2
			nearest?.set(x, y)
		}
	}
	return Math.sqrt(bestDist2)
}
