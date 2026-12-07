import type { PixelComponent } from './inkExtraction'
import type { ScanBox, ScanGeoKind, ScanPoint } from './scanTypes'

/**
 * The ink in a photo, and which of it has been accounted for. Every ink pixel ends up either
 * claimed by a recognized element or traced as a freehand stroke, so nothing is drawn twice and
 * nothing is lost.
 */
export interface InkLedger {
	width: number
	height: number
	ink: Uint8Array
	claimed: Uint8Array
	/** Scratch space for flood fills: 0 means unvisited. */
	visited: Int32Array
}

export function createInkLedger(width: number, height: number, ink: Uint8Array): InkLedger {
	const n = width * height
	return { width, height, ink, claimed: new Uint8Array(n), visited: new Int32Array(n) }
}

// How far a hand-drawn outline may stray from the ideal one, as a fraction of the shape's size.
// The looser shapes are compared against an ellipse, which they only roughly follow.
const OUTLINE_TOLERANCE: Record<ScanGeoKind, number> = {
	rectangle: 0.08,
	ellipse: 0.08,
	diamond: 0.08,
	triangle: 0.08,
	hexagon: 0.11,
	cloud: 0.14,
	star: 0.3,
}

/**
 * Move a roughly placed shape onto the outline it was meant to describe. The recognizer is off by
 * a few percent of the image, which is enough to leave a shape visibly beside its ink.
 */
export function fitShape(ledger: InkLedger, geo: ScanGeoKind, box: ScanBox): ScanBox {
	if (geo === 'rectangle') return fitBox(ledger, box)
	if (geo === 'ellipse' || geo === 'diamond') return fitCurve(ledger, geo, box)
	return fitExtent(ledger, box)
}

/**
 * Fit an ellipse or diamond by least squares to the ink near where the recognizer put it. Both
 * outlines are linear in the right unknowns, so each pass is one 4x4 solve; each pass looks in a
 * narrower band around the previous answer, which sheds the label and any arrows touching it.
 */
function fitCurve(ledger: InkLedger, geo: 'ellipse' | 'diamond', box: ScanBox): ScanBox {
	const { width, height, ink } = ledger
	let fitted = box
	for (const fraction of [0.15, 0.08, 0.04]) {
		const [left, top, right, bottom] = fitted
		const limit = Math.max(width, height) * 0.03
		const tolerance = clamp(Math.min(right - left, bottom - top) * fraction, 3, limit)
		const cx = (left + right) / 2
		const cy = (top + bottom) / 2

		const ata = new Float64Array(16)
		const atb = new Float64Array(4)
		const row = [0, 0, 0, 0]
		let count = 0
		const x0 = Math.max(0, Math.floor(left - tolerance))
		const x1 = Math.min(width - 1, Math.ceil(right + tolerance))
		const y0 = Math.max(0, Math.floor(top - tolerance))
		const y1 = Math.min(height - 1, Math.ceil(bottom + tolerance))
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				if (!ink[y * width + x]) continue
				if (Math.abs(outlineDistance(geo, fitted, x + 0.5, y + 0.5)) > tolerance) continue
				const px = x + 0.5 - cx
				const py = y + 0.5 - cy
				if (geo === 'ellipse') {
					// A x^2 + B y^2 + C x + D y = 1
					row[0] = px * px
					row[1] = py * py
					row[2] = px
					row[3] = py
				} else {
					// |x - ox| / a + |y - oy| / b = 1, one straight edge per quadrant
					row[0] = Math.abs(px)
					row[1] = Math.abs(py)
					row[2] = -Math.sign(px)
					row[3] = -Math.sign(py)
				}
				for (let i = 0; i < 4; i++) {
					atb[i] += row[i]
					for (let j = 0; j < 4; j++) ata[i * 4 + j] += row[i] * row[j]
				}
				count++
			}
		}
		if (count < 24) break
		const solution = solve4(ata, atb)
		if (!solution || solution[0] <= 0 || solution[1] <= 0) break

		let ox: number
		let oy: number
		let a: number
		let b: number
		if (geo === 'ellipse') {
			const [A, B, C, D] = solution
			ox = -C / (2 * A)
			oy = -D / (2 * B)
			const k = 1 + A * ox * ox + B * oy * oy
			a = Math.sqrt(k / A)
			b = Math.sqrt(k / B)
		} else {
			a = 1 / solution[0]
			b = 1 / solution[1]
			ox = solution[2] * a
			oy = solution[3] * b
		}
		const next: ScanBox = [cx + ox - a, cy + oy - b, cx + ox + a, cy + oy + b]
		// A fit that jumps further than the band it was computed from has latched onto
		// something else.
		if (!next.every((value, i) => Math.abs(value - fitted[i]) <= tolerance * 2)) break
		fitted = next
	}
	return fitted
}

/** Solve a 4x4 linear system by Gaussian elimination. Returns null if it is singular. */
function solve4(matrix: Float64Array, vector: Float64Array) {
	const m = Array.from({ length: 4 }, (_, i) => [
		matrix[i * 4],
		matrix[i * 4 + 1],
		matrix[i * 4 + 2],
		matrix[i * 4 + 3],
		vector[i],
	])
	for (let column = 0; column < 4; column++) {
		let pivot = column
		for (let r = column + 1; r < 4; r++) {
			if (Math.abs(m[r][column]) > Math.abs(m[pivot][column])) pivot = r
		}
		if (Math.abs(m[pivot][column]) < 1e-9) return null
		;[m[column], m[pivot]] = [m[pivot], m[column]]
		for (let r = 0; r < 4; r++) {
			if (r === column) continue
			const factor = m[r][column] / m[column][column]
			for (let c = column; c < 5; c++) m[r][c] -= factor * m[column][c]
		}
	}
	return m.map((r, i) => r[4] / r[i])
}

/**
 * For outlines with no simple equation (stars, clouds), take the extent of the ink around the
 * edge of the box, trimmed so a stray stroke poking out does not stretch it.
 */
function fitExtent(ledger: InkLedger, box: ScanBox): ScanBox {
	const { width, height, ink } = ledger
	const [left, top, right, bottom] = box
	const size = Math.min(right - left, bottom - top)
	const margin = clamp(size * 0.15, 6, Math.max(width, height) * 0.03)
	const inner = size * 0.25
	const xs: number[] = []
	const ys: number[] = []
	const x0 = Math.max(0, Math.floor(left - margin))
	const x1 = Math.min(width - 1, Math.ceil(right + margin))
	const y0 = Math.max(0, Math.floor(top - margin))
	const y1 = Math.min(height - 1, Math.ceil(bottom + margin))
	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			if (!ink[y * width + x]) continue
			const isInside =
				x > left + inner && x < right - inner && y > top + inner && y < bottom - inner
			if (isInside) continue
			xs.push(x)
			ys.push(y)
		}
	}
	if (xs.length < 24) return box
	xs.sort((a, b) => a - b)
	ys.sort((a, b) => a - b)
	const low = Math.floor(xs.length * 0.01)
	const high = Math.ceil(xs.length * 0.99) - 1
	return [xs[low], ys[low], xs[high] + 1, ys[high] + 1]
}

/**
 * Fit a rectangle one side at a time: count ink along lines parallel to the side and take the
 * strong line nearest to where the recognizer put it.
 */
function fitBox(ledger: InkLedger, box: ScanBox): ScanBox {
	let fitted = box
	// The second, tighter pass re-measures each side against the corrected neighbors.
	for (const fraction of [0.15, 0.08]) {
		const [left, top, right, bottom] = fitted
		const size = Math.min(right - left, bottom - top)
		const margin = clamp(size * fraction, 6, Math.max(ledger.width, ledger.height) * 0.03)
		const next: ScanBox = [
			fitSide(ledger, left, top, bottom, margin, true),
			fitSide(ledger, top, left, right, margin, false),
			fitSide(ledger, right, top, bottom, margin, true),
			fitSide(ledger, bottom, left, right, margin, false),
		]
		if (next[2] - next[0] >= 4 && next[3] - next[1] >= 4) fitted = next
	}
	return fitted
}

function fitSide(
	ledger: InkLedger,
	position: number,
	from: number,
	to: number,
	margin: number,
	isVertical: boolean
) {
	const { width, height, ink } = ledger
	const lo = Math.max(0, Math.floor(position - margin))
	const hi = Math.min((isVertical ? width : height) - 1, Math.ceil(position + margin))
	// Stay clear of the corners, where the adjacent sides would be counted as part of this one.
	const inset = Math.min(margin, (to - from) * 0.25)
	const a = Math.max(0, Math.round(from + inset))
	const b = Math.min((isVertical ? height : width) - 1, Math.round(to - inset))
	if (hi <= lo || b <= a) return position

	const counts = new Float32Array(hi - lo + 1)
	for (let p = lo; p <= hi; p++) {
		let count = 0
		for (let q = a; q <= b; q++) {
			if (ink[isVertical ? q * width + p : p * width + q]) count++
		}
		counts[p - lo] = count
	}

	const smoothed = new Float32Array(counts.length)
	let max = 0
	for (let i = 0; i < counts.length; i++) {
		const before = counts[Math.max(0, i - 1)]
		const after = counts[Math.min(counts.length - 1, i + 1)]
		smoothed[i] = (before + counts[i] * 2 + after) / 4
		if (smoothed[i] > max) max = smoothed[i]
	}
	// Too little ink to be a side: an arrow shaft or a line of text crossing the strip.
	if (max < Math.max(3, (b - a) * 0.06)) return position

	let best = position
	let bestDistance = Infinity
	for (let i = 0; i < smoothed.length; i++) {
		if (smoothed[i] < max * 0.5) continue
		let j = i
		while (j + 1 < smoothed.length && smoothed[j + 1] >= max * 0.5) j++
		const centre = lo + (i + j) / 2 + 0.5
		if (Math.abs(centre - position) < bestDistance) {
			bestDistance = Math.abs(centre - position)
			best = centre
		}
		i = j
	}
	return best
}

/**
 * Claim the ink of a shape's outline, and optionally everything inside it. Ink close to the ideal
 * outline is claimed outright; ink a little further out is claimed only if it connects to that,
 * which follows a wobbly outline without swallowing arrows and neighbors that merely pass nearby.
 * Returns the bounds of the ink claimed from the inside, which is the shape's label.
 */
export function claimOutline(
	ledger: InkLedger,
	geo: ScanGeoKind,
	box: ScanBox,
	shouldClaimInterior: boolean
): ScanBox | null {
	const { width, height, ink, claimed } = ledger
	let interior: ScanBox | null = null
	const [left, top, right, bottom] = box
	const tolerance = Math.min(right - left, bottom - top) * OUTLINE_TOLERANCE[geo] + 3
	const reach = tolerance * 2

	const x0 = Math.max(0, Math.floor(left - reach))
	const x1 = Math.min(width - 1, Math.ceil(right + reach))
	const y0 = Math.max(0, Math.floor(top - reach))
	const y1 = Math.min(height - 1, Math.ceil(bottom + reach))

	const seeds: number[] = []
	const nearby = new Set<number>()
	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			const i = y * width + x
			if (!ink[i] || claimed[i]) continue
			const distance = outlineDistance(geo, box, x + 0.5, y + 0.5)
			if (Math.abs(distance) <= tolerance) {
				claimed[i] = 1
				seeds.push(i)
			} else if (Math.abs(distance) <= reach) {
				nearby.add(i)
			} else if (shouldClaimInterior && distance < 0) {
				claimed[i] = 1
				interior = union(interior, [x, y, x + 1, y + 1])
			}
		}
	}

	while (seeds.length > 0) {
		const i = seeds.pop()!
		const x = i % width
		const y = (i - x) / width
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				const nx = x + dx
				const ny = y + dy
				if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
				const j = ny * width + nx
				if (nearby.delete(j)) {
					claimed[j] = 1
					seeds.push(j)
				}
			}
		}
	}

	// Writing inside the shape that sits close to the outline was held back above in case it
	// was part of a neighbor. If the shape has a label, it is the label.
	if (shouldClaimInterior) {
		for (const i of nearby) {
			const x = i % width
			const y = (i - x) / width
			if (outlineDistance(geo, box, x + 0.5, y + 0.5) >= 0) continue
			claimed[i] = 1
			interior = union(interior, [x, y, x + 1, y + 1])
		}
	}
	return interior
}

/** Signed distance from a point to a shape's ideal outline: negative inside. */
function outlineDistance(geo: ScanGeoKind, box: ScanBox, x: number, y: number) {
	const [left, top, right, bottom] = box
	const cx = (left + right) / 2
	const cy = (top + bottom) / 2
	const a = (right - left) / 2
	const b = (bottom - top) / 2

	switch (geo) {
		case 'rectangle': {
			const dx = Math.abs(x - cx) - a
			const dy = Math.abs(y - cy) - b
			if (dx <= 0 && dy <= 0) return Math.max(dx, dy)
			return Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
		}
		case 'diamond':
			return ((Math.abs(x - cx) / a + Math.abs(y - cy) / b - 1) * a * b) / Math.hypot(a, b)
		case 'triangle': {
			const corners: ScanPoint[] = [
				[cx, top],
				[right, bottom],
				[left, bottom],
			]
			let distance = Infinity
			let isInside = true
			for (let i = 0; i < 3; i++) {
				const [px, py] = corners[i]
				const [qx, qy] = corners[(i + 1) % 3]
				distance = Math.min(distance, segmentDistance(x, y, px, py, qx, qy))
				if ((qx - px) * (y - py) - (qy - py) * (x - px) < 0) isInside = false
			}
			return isInside ? -distance : distance
		}
		default:
			return (Math.hypot((x - cx) / a, (y - cy) / b) - 1) * Math.min(a, b)
	}
}

function segmentDistance(x: number, y: number, px: number, py: number, qx: number, qy: number) {
	const dx = qx - px
	const dy = qy - py
	const lengthSquared = dx * dx + dy * dy
	const t = lengthSquared === 0 ? 0 : clamp(((x - px) * dx + (y - py) * dy) / lengthSquared, 0, 1)
	return Math.hypot(x - (px + dx * t), y - (py + dy * t))
}

/** Claim every unclaimed ink pixel in a box. Returns the bounds of what was claimed, if any. */
export function claimBox(ledger: InkLedger, box: ScanBox, padding = 0): ScanBox | null {
	const { width, height, ink, claimed } = ledger
	const x0 = Math.max(0, Math.floor(box[0] - padding))
	const y0 = Math.max(0, Math.floor(box[1] - padding))
	const x1 = Math.min(width - 1, Math.ceil(box[2] + padding))
	const y1 = Math.min(height - 1, Math.ceil(box[3] + padding))
	let bounds: ScanBox | null = null
	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			const i = y * width + x
			if (!ink[i] || claimed[i]) continue
			claimed[i] = 1
			bounds = union(bounds, [x, y, x + 1, y + 1])
		}
	}
	return bounds
}

/**
 * Claim the ink of a block of writing and return its true bounds. Whole letters are claimed when
 * their centre falls in the recognizer's box, so a box that clips an ascender still takes the
 * letter; then anything left inside the box is claimed, which covers writing that touches a line.
 */
export function claimText(
	ledger: InkLedger,
	free: { labels: Int32Array; components: PixelComponent[] },
	box: ScanBox
): ScanBox {
	const { width, claimed } = ledger
	const [left, top, right, bottom] = box
	const padding = clamp((bottom - top) * 0.15, 4, 16)
	let bounds: ScanBox | null = null

	for (const component of free.components) {
		const cx = (component.minX + component.maxX + 1) / 2
		const cy = (component.minY + component.maxY + 1) / 2
		if (cx < left - padding || cx > right + padding) continue
		if (cy < top - padding || cy > bottom + padding) continue
		// A blob much bigger than the box is something else that the writing happens to touch.
		if (component.maxX - component.minX > (right - left) * 1.3 + padding) continue
		if (component.maxY - component.minY > (bottom - top) * 1.3 + padding) continue

		let hasFreeInk = false
		for (let y = component.minY; y <= component.maxY; y++) {
			for (let x = component.minX; x <= component.maxX; x++) {
				const i = y * width + x
				if (free.labels[i] !== component.id || claimed[i]) continue
				claimed[i] = 1
				hasFreeInk = true
			}
		}
		if (hasFreeInk) {
			bounds = union(bounds, [
				component.minX,
				component.minY,
				component.maxX + 1,
				component.maxY + 1,
			])
		}
	}

	return union(bounds, claimBox(ledger, box, 2)) ?? box
}

/**
 * Follow a line or arrow through the ink from one end to the other. Returns the pixels along it,
 * or null if the two ends are not joined by ink (a dashed stroke, or a misplaced end).
 */
export function traceConnector(ledger: InkLedger, start: ScanPoint, end: ScanPoint) {
	const longSide = Math.max(ledger.width, ledger.height)
	const from = nearestFreeInk(ledger, start, Math.max(10, longSide * 0.03))
	const to = nearestFreeInk(ledger, end, Math.max(10, longSide * 0.03))
	if (from !== null && to !== null && from !== to) {
		const cells = shortestInkPath(ledger, [from], new Set([to]), start, end)
		if (cells) return cells
	}
	// The nearest ink to an end can belong to something else, such as the outline of the shape
	// the stroke stops just short of. Try again from all the ink around each end.
	const radius = clamp(longSide * 0.02, 10, 32)
	const sources = freeInkNear(ledger, start, radius)
	const targets = new Set(freeInkNear(ledger, end, radius))
	for (const source of sources) targets.delete(source)
	if (sources.length === 0 || targets.size === 0) return null
	const cells = shortestInkPath(ledger, sources, targets, start, end)
	if (!cells) return null
	// That path runs between the nearest pair of pixels in the two neighborhoods, so it stops
	// short of the stroke's real ends by up to the search radius.
	const head = strokeBeyond(ledger, cells, true, start, radius)
	const tail = strokeBeyond(ledger, cells, false, end, radius)
	return [...head.reverse(), ...cells, ...tail]
}

/**
 * The rest of a stroke past one end of a path along it: the ink that carries on in the direction
 * the path was heading, as far as `radius` from `centre`. Heading matters at an arrowhead, where
 * the barbs are further away through the ink than the tip is, but lead backwards.
 */
function strokeBeyond(
	ledger: InkLedger,
	cells: number[],
	isStart: boolean,
	centre: ScanPoint,
	radius: number
) {
	const { width, height, ink, claimed, visited } = ledger
	const origin = isStart ? cells[0] : cells[cells.length - 1]
	const behind = isStart
		? cells[Math.min(8, cells.length - 1)]
		: cells[Math.max(0, cells.length - 9)]
	const ox = origin % width
	const oy = (origin - ox) / width
	const bx = behind % width
	const by = (behind - bx) / width
	const length = Math.hypot(ox - bx, oy - by)
	if (length === 0) return []
	const ux = (ox - bx) / length
	const uy = (oy - by) / length

	for (const cell of cells) visited[cell] = cell + 1
	const queue = [origin]
	let best = origin
	let bestAdvance = 1
	for (let head = 0; head < queue.length; head++) {
		const i = queue[head]
		const x = i % width
		const y = (i - x) / width
		const advance = (x - ox) * ux + (y - oy) * uy
		if (advance > bestAdvance) {
			bestAdvance = advance
			best = i
		}
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				const nx = x + dx
				const ny = y + dy
				if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
				const j = ny * width + nx
				if (visited[j] || !ink[j] || claimed[j]) continue
				if ((nx + 0.5 - centre[0]) ** 2 + (ny + 0.5 - centre[1]) ** 2 > radius * radius) continue
				visited[j] = i + 1
				queue.push(j)
			}
		}
	}

	const beyond: number[] = []
	for (let cell = best; cell !== origin; cell = visited[cell] - 1) beyond.push(cell)
	beyond.reverse()
	for (const cell of cells) visited[cell] = 0
	for (const cell of queue) visited[cell] = 0
	return beyond
}

// A marker skips, and a thin stroke over a bright patch can fall below the bar for ink for a
// pixel or two. A path may step across a break this many pixels wide.
const MAX_GAP = 3

function shortestInkPath(
	ledger: InkLedger,
	sources: number[],
	targets: Set<number>,
	start: ScanPoint,
	end: ScanPoint
) {
	const { width, height, ink, claimed, visited } = ledger

	// Search only around the two ends, so a missing stroke cannot be "found" by wandering off
	// through the rest of the drawing.
	const span = Math.hypot(end[0] - start[0], end[1] - start[1])
	const slack = Math.max(40, span * 0.5)
	const x0 = Math.max(0, Math.floor(Math.min(start[0], end[0]) - slack))
	const x1 = Math.min(width - 1, Math.ceil(Math.max(start[0], end[0]) + slack))
	const y0 = Math.max(0, Math.floor(Math.min(start[1], end[1]) - slack))
	const y1 = Math.min(height - 1, Math.ceil(Math.max(start[1], end[1]) + slack))

	// `visited` holds the pixel each pixel was reached from, plus one. Sources point at
	// themselves.
	const queue = [...sources]
	for (const source of sources) visited[source] = source + 1
	let found = -1
	for (let head = 0; head < queue.length && found < 0; head++) {
		const i = queue[head]
		const x = i % width
		const y = (i - x) / width
		for (let dy = -MAX_GAP; dy <= MAX_GAP && found < 0; dy++) {
			for (let dx = -MAX_GAP; dx <= MAX_GAP; dx++) {
				const nx = x + dx
				const ny = y + dy
				if (nx < x0 || ny < y0 || nx > x1 || ny > y1) continue
				const j = ny * width + nx
				if (visited[j] || !ink[j] || claimed[j]) continue
				visited[j] = i + 1
				queue.push(j)
				if (targets.has(j)) {
					found = j
					break
				}
			}
		}
	}

	let cells: number[] | null = null
	if (found >= 0) {
		cells = [found]
		for (;;) {
			const last = cells[cells.length - 1]
			const previous = visited[last] - 1
			if (previous === last) break
			cells.push(previous)
		}
		cells.reverse()
		if (cells.length > span * 3 + 40) cells = null
	}
	for (const i of queue) visited[i] = 0
	return cells
}

function freeInkNear(ledger: InkLedger, [px, py]: ScanPoint, radius: number) {
	const { width, height, ink, claimed } = ledger
	const cells: number[] = []
	const x0 = Math.max(0, Math.floor(px - radius))
	const x1 = Math.min(width - 1, Math.ceil(px + radius))
	const y0 = Math.max(0, Math.floor(py - radius))
	const y1 = Math.min(height - 1, Math.ceil(py + radius))
	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			const i = y * width + x
			if (!ink[i] || claimed[i]) continue
			if ((x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2 <= radius * radius) cells.push(i)
		}
	}
	return cells
}

/** Claim the unclaimed ink within a few connected pixels of the given ones. */
export function claimAround(ledger: InkLedger, seeds: Iterable<number>, depth: number) {
	const { width, height, ink, claimed, visited } = ledger
	const queue: number[] = []
	for (const i of seeds) {
		if (visited[i]) continue
		visited[i] = 1
		queue.push(i)
	}
	for (let head = 0; head < queue.length; head++) {
		const i = queue[head]
		if (ink[i]) claimed[i] = 1
		if (visited[i] > depth) continue
		const x = i % width
		const y = (i - x) / width
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				const nx = x + dx
				const ny = y + dy
				if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
				const j = ny * width + nx
				if (visited[j] || !ink[j] || claimed[j]) continue
				visited[j] = visited[i] + 1
				queue.push(j)
			}
		}
	}
	for (const i of queue) visited[i] = 0
}

/**
 * Claim the scraps of unclaimed ink that lie wholly within `radius` of a pixel. Anything that
 * carries on past the radius is part of something larger, and is left alone.
 */
export function claimFragmentsNear(ledger: InkLedger, centre: number, radius: number) {
	const { width, height, ink, claimed, visited } = ledger
	const cx = centre % width
	const cy = (centre - cx) / width
	const isInside = (x: number, y: number) => (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius
	const seen: number[] = []

	for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, cy + radius); y++) {
		for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, cx + radius); x++) {
			const start = y * width + x
			if (!ink[start] || claimed[start] || visited[start] || !isInside(x, y)) continue

			const fragment = [start]
			visited[start] = 1
			let isContained = true
			for (let head = 0; head < fragment.length; head++) {
				const i = fragment[head]
				const px = i % width
				const py = (i - px) / width
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						const nx = px + dx
						const ny = py + dy
						if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
						const j = ny * width + nx
						if (!ink[j] || claimed[j] || visited[j]) continue
						if (!isInside(nx, ny)) {
							isContained = false
							continue
						}
						visited[j] = 1
						fragment.push(j)
					}
				}
			}
			seen.push(...fragment)
			if (isContained) for (const i of fragment) claimed[i] = 1
		}
	}
	for (const i of seen) visited[i] = 0
}

/** Unclaimed ink pixels within `radius` of a curve through three points. */
export function inkAlongCurve(
	ledger: InkLedger,
	start: ScanPoint,
	via: ScanPoint,
	end: ScanPoint,
	radius: number
) {
	const found = new Set<number>()
	const length =
		Math.hypot(via[0] - start[0], via[1] - start[1]) + Math.hypot(end[0] - via[0], end[1] - via[1])
	const steps = Math.max(2, Math.ceil(length / 2))
	// A quadratic curve that passes through `via` at its midpoint.
	const cx = 2 * via[0] - (start[0] + end[0]) / 2
	const cy = 2 * via[1] - (start[1] + end[1]) / 2
	for (let s = 0; s <= steps; s++) {
		const t = s / steps
		const x = (1 - t) ** 2 * start[0] + 2 * (1 - t) * t * cx + t ** 2 * end[0]
		const y = (1 - t) ** 2 * start[1] + 2 * (1 - t) * t * cy + t ** 2 * end[1]
		const i = nearestFreeInk(ledger, [x, y], radius)
		if (i !== null) found.add(i)
	}
	return found
}

export function nearestFreeInk(ledger: InkLedger, [px, py]: ScanPoint, radius: number) {
	const { width, height, ink, claimed } = ledger
	const x0 = Math.max(0, Math.floor(px - radius))
	const x1 = Math.min(width - 1, Math.ceil(px + radius))
	const y0 = Math.max(0, Math.floor(py - radius))
	const y1 = Math.min(height - 1, Math.ceil(py + radius))
	let best: number | null = null
	let bestDistance = radius * radius
	for (let y = y0; y <= y1; y++) {
		for (let x = x0; x <= x1; x++) {
			const i = y * width + x
			if (!ink[i] || claimed[i]) continue
			const distance = (x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2
			if (distance <= bestDistance) {
				bestDistance = distance
				best = i
			}
		}
	}
	return best
}

export function union(a: ScanBox | null, b: ScanBox | null): ScanBox | null {
	if (!a) return b
	if (!b) return a
	return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
}

function clamp(n: number, min: number, max: number) {
	return Math.max(min, Math.min(max, n))
}
