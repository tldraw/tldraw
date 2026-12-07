import type { PixelComponent } from './inkExtraction'

export interface TracedPath {
	/** Points along the centre of the stroke, in image pixels. */
	points: { x: number; y: number }[]
	isClosed: boolean
}

export interface TracedComponent {
	paths: TracedPath[]
	strokeWidth: number
	/** Indices of the component's pixels in the full image, for sampling its color. */
	pixels: number[]
}

// The eight neighbors in clockwise order starting from north, as Zhang-Suen numbers them.
const DX = [0, 1, 1, 1, 0, -1, -1, -1]
const DY = [-1, -1, 0, 1, 1, 1, 0, -1]

/**
 * Turn one connected blob of ink into the pen strokes that would redraw it: thin the blob to a
 * one-pixel skeleton, then walk the skeleton from end to end, splitting it wherever strokes cross.
 */
export function traceComponent(
	labels: Int32Array,
	imageWidth: number,
	component: PixelComponent
): TracedComponent {
	// One pixel of padding so neighbor lookups never leave the grid.
	const w = component.maxX - component.minX + 3
	const h = component.maxY - component.minY + 3
	const grid = new Uint8Array(w * h)
	const pixels: number[] = []
	const active: number[] = []
	for (let y = component.minY; y <= component.maxY; y++) {
		for (let x = component.minX; x <= component.maxX; x++) {
			const source = y * imageWidth + x
			if (labels[source] !== component.id) continue
			const local = (y - component.minY + 1) * w + (x - component.minX + 1)
			grid[local] = 1
			pixels.push(source)
			active.push(local)
		}
	}

	const skeleton = thin(grid, w, active)
	// Thinning eats half a stroke width off each end, so area = width * (length + width). The
	// final pixel comes off because thresholding a soft edge fattens every stroke slightly.
	const length = skeleton.length
	const strokeWidth = Math.max(1, (Math.sqrt(length * length + 4 * pixels.length) - length) / 2 - 1)
	const offsetX = component.minX - 1 + 0.5
	const offsetY = component.minY - 1 + 0.5

	const paths = walkSkeleton(grid, w, skeleton, strokeWidth).map(({ cells, isClosed }) => ({
		isClosed,
		points: simplify(
			smooth(
				cells.map((cell) => ({ x: (cell % w) + offsetX, y: Math.floor(cell / w) + offsetY })),
				isClosed
			),
			0.6
		),
	}))

	return { paths, strokeWidth, pixels }
}

/** Zhang-Suen thinning. Returns the cells left on the skeleton; `grid` is thinned in place. */
function thin(grid: Uint8Array, w: number, cells: number[]) {
	const offsets = DX.map((dx, i) => DY[i] * w + dx)
	let remaining = cells
	let changed = true
	while (changed) {
		changed = false
		for (let pass = 0; pass < 2; pass++) {
			const removed: number[] = []
			const kept: number[] = []
			for (const cell of remaining) {
				const p2 = grid[cell + offsets[0]]
				const p3 = grid[cell + offsets[1]]
				const p4 = grid[cell + offsets[2]]
				const p5 = grid[cell + offsets[3]]
				const p6 = grid[cell + offsets[4]]
				const p7 = grid[cell + offsets[5]]
				const p8 = grid[cell + offsets[6]]
				const p9 = grid[cell + offsets[7]]
				const neighbors = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
				const transitions =
					(!p2 && p3 ? 1 : 0) +
					(!p3 && p4 ? 1 : 0) +
					(!p4 && p5 ? 1 : 0) +
					(!p5 && p6 ? 1 : 0) +
					(!p6 && p7 ? 1 : 0) +
					(!p7 && p8 ? 1 : 0) +
					(!p8 && p9 ? 1 : 0) +
					(!p9 && p2 ? 1 : 0)
				const isRemovable =
					neighbors >= 2 &&
					neighbors <= 6 &&
					transitions === 1 &&
					(pass === 0
						? !(p2 && p4 && p6) && !(p4 && p6 && p8)
						: !(p2 && p4 && p8) && !(p2 && p6 && p8))
				if (isRemovable) removed.push(cell)
				else kept.push(cell)
			}
			for (const cell of removed) grid[cell] = 0
			if (removed.length > 0) changed = true
			remaining = kept
		}
	}
	return remaining
}

function walkSkeleton(grid: Uint8Array, w: number, skeleton: number[], strokeWidth: number) {
	const offsets = DX.map((dx, i) => DY[i] * w + dx)

	// A diagonal step is only a real connection when no orthogonal route joins the same two
	// cells. Without this a staircase reads as a chain of tiny triangles, each one a junction.
	const isLinked = (cell: number, direction: number) => {
		if (!grid[cell + offsets[direction]]) return false
		if (direction % 2 === 0) return true
		return !grid[cell + offsets[(direction + 7) % 8]] && !grid[cell + offsets[(direction + 1) % 8]]
	}
	const links = new Map<number, number[]>()
	for (const cell of skeleton) {
		const directions: number[] = []
		for (let d = 0; d < 8; d++) if (isLinked(cell, d)) directions.push(d)
		links.set(cell, directions)
	}
	const degree = (cell: number) => links.get(cell)!.length

	const walked = new Set<number>()
	const key = (cell: number, direction: number) => cell * 8 + direction
	const follow = (from: number, direction: number) => {
		const cells = [from]
		let current = from
		let heading = direction
		for (;;) {
			walked.add(key(current, heading))
			const next = current + offsets[heading]
			walked.add(key(next, (heading + 4) % 8))
			cells.push(next)
			if (degree(next) !== 2 || next === from) return cells
			heading = links.get(next)!.find((d) => d !== (heading + 4) % 8)!
			current = next
		}
	}

	const found: { cells: number[]; isClosed: boolean; startDegree: number; endDegree: number }[] = []
	for (const cell of skeleton) {
		if (degree(cell) === 2) continue
		if (degree(cell) === 0) {
			found.push({ cells: [cell, cell], isClosed: false, startDegree: 0, endDegree: 0 })
			continue
		}
		for (const direction of links.get(cell)!) {
			if (walked.has(key(cell, direction))) continue
			const cells = follow(cell, direction)
			found.push({
				cells,
				isClosed: false,
				startDegree: degree(cell),
				endDegree: degree(cells[cells.length - 1]),
			})
		}
	}
	// Whatever is left has no ends and no crossings, so it is a loop.
	for (const cell of skeleton) {
		if (degree(cell) !== 2) continue
		const direction = links.get(cell)![0]
		if (walked.has(key(cell, direction))) continue
		found.push({ cells: follow(cell, direction), isClosed: true, startDegree: 2, endDegree: 2 })
	}

	return found.filter(({ cells, startDegree, endDegree }) => {
		const isJunctionStart = startDegree > 2
		const isJunctionEnd = endDegree > 2
		// Thinning leaves whiskers on thick strokes and one-pixel bridges inside crossings.
		// Neither is something the pen drew.
		if (isJunctionStart && isJunctionEnd) return cells.length > 3
		if (isJunctionStart || isJunctionEnd) return cells.length > Math.max(3, strokeWidth * 1.5)
		return true
	})
}

function smooth(points: { x: number; y: number }[], isClosed: boolean) {
	if (points.length < 5) return points
	const last = points.length - 1
	return points.map((point, i) => {
		if (!isClosed && (i === 0 || i === last)) return point
		const before = points[i === 0 ? last - 1 : i - 1]
		const after = points[i === last ? 1 : i + 1]
		return { x: (before.x + point.x * 2 + after.x) / 4, y: (before.y + point.y * 2 + after.y) / 4 }
	})
}

/** Ramer-Douglas-Peucker, iteratively so long strokes cannot overflow the stack. */
function simplify(points: { x: number; y: number }[], tolerance: number) {
	if (points.length < 3) return points
	const keep = new Uint8Array(points.length)
	keep[0] = 1
	keep[points.length - 1] = 1
	const ranges: [number, number][] = [[0, points.length - 1]]
	while (ranges.length > 0) {
		const [first, last] = ranges.pop()!
		const a = points[first]
		const b = points[last]
		const dx = b.x - a.x
		const dy = b.y - a.y
		const length = Math.hypot(dx, dy)
		let worst = 0
		let worstIndex = -1
		for (let i = first + 1; i < last; i++) {
			const p = points[i]
			const distance =
				length === 0
					? Math.hypot(p.x - a.x, p.y - a.y)
					: Math.abs(dy * (p.x - a.x) - dx * (p.y - a.y)) / length
			if (distance > worst) {
				worst = distance
				worstIndex = i
			}
		}
		if (worst > tolerance) {
			keep[worstIndex] = 1
			ranges.push([first, worstIndex], [worstIndex, last])
		}
	}
	return points.filter((_, i) => keep[i])
}
