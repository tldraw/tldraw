import { linesIntersect } from '../intersect'
import { pointInPolygon } from '../utils'
import { Vec, VecLike } from '../Vec'
import { distanceToEdgeSquared, Edge2d, EdgeSnapshot } from './Edge2d'
import { Geometry2d, Geometry2dOptions } from './Geometry2d'

interface SegmentSnapshot {
	points: Vec[]
	deltas: Float64Array
}

/** @public */
export class Polyline2d extends Geometry2d {
	private _points: Vec[]
	private _segments?: Edge2d[]
	private _snapshot?: SegmentSnapshot

	constructor(config: Omit<Geometry2dOptions, 'isFilled' | 'isClosed'> & { points: Vec[] }) {
		super({ isClosed: false, isFilled: false, ...config })
		const { points } = config
		this._points = points

		if (points.length < 2) {
			throw new Error('Polyline2d: points must be an array of at least 2 points')
		}
	}

	// Keep references to the original endpoints and a copy of the deltas, just as Edge2d
	// would. Replacing a vertex and moving an existing Vec have different effects.
	private getSegmentSnapshot() {
		if (this._segments || hasCustomSegments(this)) return
		if (this._snapshot) return this._snapshot

		const points = this.vertices.slice()
		if (points.length < 2) return
		if (this.isClosed) points.push(points[0])

		const deltas = new Float64Array((points.length - 1) * 2)
		for (let i = 0; i < points.length - 1; i++) {
			const start = points[i]
			const end = points[i + 1]
			if (!start || !end) return
			deltas[2 * i] = end.x - start.x
			deltas[2 * i + 1] = end.y - start.y
		}
		this._snapshot = { points, deltas }
		return this._snapshot
	}

	// eslint-disable-next-line tldraw/no-setter-getter
	protected get segments() {
		if (this._segments) return this._segments

		this._segments = []
		if (this._snapshot) {
			const { points, deltas } = this._snapshot
			for (let i = 0; i < points.length - 1; i++) {
				const edge = new EdgeSnapshot(points[i], points[i + 1], deltas[2 * i], deltas[2 * i + 1])
				this._segments.push(new Edge2d(edge))
			}
			this._snapshot = undefined
		} else {
			const { vertices } = this
			for (let i = 0; i < vertices.length - 1; i++) {
				this._segments.push(new Edge2d({ start: vertices[i], end: vertices[i + 1] }))
			}
			if (this.isClosed) {
				this._segments.push(new Edge2d({ start: vertices[vertices.length - 1], end: vertices[0] }))
			}
		}
		return this._segments
	}

	override getLength() {
		const snapshot = this.getSegmentSnapshot()
		if (!snapshot) {
			return this.segments.reduce((acc, segment) => acc + segment.length, 0)
		}
		const { deltas } = snapshot
		let length = 0
		for (let i = 0; i < deltas.length; i += 2) {
			const dx = deltas[i]
			const dy = deltas[i + 1]
			length += Math.sqrt(dx * dx + dy * dy)
		}
		return length
	}

	getVertices() {
		return this._points
	}

	nearestPoint(A: VecLike): Vec {
		// Inlined: for each segment, Edge2d.nearestPoint(A) + Vec.Dist2(result, A), pick closest.
		// Inlines the per-segment nearest-point math to avoid N Edge2d.nearestPoint Vec allocations;
		// only allocates a single Vec at the end for the best result.
		const { vertices } = this
		let bestX = vertices[0].x
		let bestY = vertices[0].y
		let bestDist2 = (A.x - bestX) * (A.x - bestX) + (A.y - bestY) * (A.y - bestY)

		const limit = this.isClosed ? vertices.length : vertices.length - 1
		for (let i = 0; i < limit; i++) {
			const start = vertices[i]
			const end = vertices[(i + 1) % vertices.length]
			const dx = end.x - start.x
			const dy = end.y - start.y
			const len2 = dx * dx + dy * dy

			let nx: number, ny: number
			if (len2 === 0) {
				nx = start.x
				ny = start.y
			} else {
				const t = ((A.x - start.x) * dx + (A.y - start.y) * dy) / len2
				if (t <= 0) {
					nx = start.x
					ny = start.y
				} else if (t >= 1) {
					nx = end.x
					ny = end.y
				} else {
					nx = start.x + dx * t
					ny = start.y + dy * t
				}
			}

			const ex = A.x - nx
			const ey = A.y - ny
			const d2 = ex * ex + ey * ey
			if (d2 < bestDist2) {
				bestX = nx
				bestY = ny
				bestDist2 = d2
			}
		}

		return new Vec(bestX, bestY)
	}

	override hitTestPoint(point: VecLike, margin = 0, hitInside = false): boolean {
		return this.distanceToPoint(point, hitInside) <= margin
	}

	override distanceToPoint(point: VecLike, hitInside = false): number {
		let minDist = Infinity
		const snapshot = this.getSegmentSnapshot()
		if (!snapshot) {
			const { segments } = this
			for (let i = 0; i < segments.length; i++) {
				const d = segments[i].distanceToPoint(point)
				if (d < minDist) minDist = d
			}
		} else {
			minDist = distanceToSegments(snapshot, point)
		}
		if (this.isClosed && (this.isFilled || hitInside) && pointInPolygon(point, this.vertices)) {
			return -minDist
		}
		return minDist
	}

	hitTestLineSegment(A: VecLike, B: VecLike, distance = 0): boolean {
		const snapshot = this.getSegmentSnapshot()
		if (!snapshot || !Number.isFinite(distance)) {
			const { segments } = this
			for (let i = 0, n = segments.length; i < n; i++) {
				if (segments[i].hitTestLineSegment(A, B, distance)) return true
			}
			return false
		}
		const { points } = snapshot

		// A point query measures distance to each edge. A line query tests crossings and the
		// distance of each vertex to AB, even when AB passes closer to an edge (#10556).
		if (Vec.Equals(A, B)) return distanceToSegments(snapshot, A) <= distance

		let previous = Vec.DistanceToLineSegment(A, B, points[0])
		for (let i = 1; i < points.length; i++) {
			const current = Vec.DistanceToLineSegment(A, B, points[i])
			if (linesIntersect(A, B, points[i - 1], points[i])) {
				if (distance >= 0) return true
			} else if (!Number.isFinite(previous) && !Number.isFinite(current)) {
				throw Error('nearest point not found')
			} else if (previous <= distance || current <= distance) {
				return true
			}
			previous = current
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

// The protected getter is an extension point. A subclass can supply edges unrelated to its
// vertices, including through an intermediate base class.
function hasCustomSegments(polyline: Polyline2d) {
	let prototype: object = polyline
	while (prototype !== Polyline2d.prototype) {
		if (Object.hasOwn(prototype, 'segments')) return true
		prototype = Object.getPrototypeOf(prototype)
	}
	return false
}

function distanceToSegments({ points, deltas }: SegmentSnapshot, point: VecLike) {
	let minDist2 = Infinity
	for (let i = 0; i < points.length - 1; i++) {
		const d = distanceToEdgeSquared(
			points[i],
			points[i + 1],
			point,
			deltas[2 * i],
			deltas[2 * i + 1]
		)
		if (d < minDist2) minDist2 = d
	}
	return Math.sqrt(minDist2)
}
