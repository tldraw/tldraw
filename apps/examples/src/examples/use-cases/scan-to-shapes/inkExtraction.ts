import type { ScanBox, ScanColor } from './scanTypes'

/** RGBA pixels, as in `ImageData`. */
export interface ScanRaster {
	width: number
	height: number
	data: Uint8ClampedArray
}

export interface InkAnalysis {
	width: number
	height: number
	/** 1 where a pixel is ink, 0 elsewhere. */
	ink: Uint8Array
	/** The surface with the ink removed: RGB, three bytes per pixel. */
	background: Uint8Array
}

export interface PixelComponent {
	id: number
	minX: number
	minY: number
	maxX: number
	maxY: number
	area: number
}

export interface FilledRegion {
	box: ScanBox
	color: ScanColor
}

/**
 * Separate ink from the surface it is on. The surface is estimated per pixel by erasing every dark
 * mark thinner than a marker stroke, so uneven lighting, shadows and colored paper all count as
 * surface, and ink is whatever is clearly darker than the surface underneath it in any channel.
 */
export function extractInk(raster: ScanRaster): InkAnalysis {
	const { width: w, height: h, data } = raster
	const n = w * h

	// The radius has to exceed half the width of the thickest stroke, or the stroke's core
	// survives the erase and is read as surface.
	const radius = clamp(Math.round(Math.max(w, h) / 110), 6, 18)

	const background = new Uint8Array(n * 3)
	const darkness = new Uint8Array(n)
	for (let c = 0; c < 3; c++) {
		const channel = new Uint8Array(n)
		for (let i = 0; i < n; i++) channel[i] = data[i * 4 + c]
		const smooth = blur3(channel, w, h)
		const surface = closeChannel(smooth, w, h, radius)
		for (let i = 0; i < n; i++) {
			const bg = surface[i]
			background[i * 3 + c] = bg
			const d = ((bg - smooth[i]) * 255) / (bg + 24)
			if (d > darkness[i]) darkness[i] = d > 255 ? 255 : d
		}
	}

	const threshold = pickThreshold(darkness)
	const ink = hysteresis(darkness, w, h, threshold, threshold * 0.6)
	removeSpecks(ink, w, h, Math.max(6, Math.round((Math.max(w, h) / 400) ** 2)))

	return { width: w, height: h, ink, background }
}

/**
 * Find sticky notes and other patches of colored paper: areas where the surface itself is a
 * different color from the rest of the board.
 */
export function findFilledRegions({ width, height, background }: InkAnalysis): FilledRegion[] {
	const step = 4
	const gw = Math.floor(width / step)
	const gh = Math.floor(height / step)
	if (gw < 4 || gh < 4) return []

	const cells = new Uint8Array(gw * gh * 3)
	const histograms = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
	for (let gy = 0; gy < gh; gy++) {
		for (let gx = 0; gx < gw; gx++) {
			const source = ((gy * step + 2) * width + gx * step + 2) * 3
			const target = (gy * gw + gx) * 3
			for (let c = 0; c < 3; c++) {
				const v = background[source + c]
				cells[target + c] = v
				histograms[c][v]++
			}
		}
	}
	const board = histograms.map((histogram) => Math.max(1, median(histogram, gw * gh)))

	const balanced = (cell: number, c: number) => Math.min(1, cells[cell * 3 + c] / board[c])
	const mask = new Uint8Array(gw * gh)
	for (let i = 0; i < gw * gh; i++) {
		const r = balanced(i, 0)
		const g = balanced(i, 1)
		const b = balanced(i, 2)
		const max = Math.max(r, g, b)
		if (max > 0 && (max - Math.min(r, g, b)) / max > 0.14) mask[i] = 1
	}

	const { labels, components } = labelComponents(mask, gw, gh)
	const regions: FilledRegion[] = []
	for (const component of components) {
		const boxArea = (component.maxX - component.minX + 1) * (component.maxY - component.minY + 1)
		if (component.area < gw * gh * 0.004 || component.area / boxArea < 0.5) continue

		const sum = [0, 0, 0]
		for (let y = component.minY; y <= component.maxY; y++) {
			for (let x = component.minX; x <= component.maxX; x++) {
				const i = y * gw + x
				if (labels[i] !== component.id) continue
				for (let c = 0; c < 3; c++) sum[c] += balanced(i, c)
			}
		}
		regions.push({
			box: [
				component.minX * step,
				component.minY * step,
				(component.maxX + 1) * step,
				(component.maxY + 1) * step,
			],
			color: nearestScanColor(
				(sum[0] / component.area) * 255,
				(sum[1] / component.area) * 255,
				(sum[2] / component.area) * 255
			),
		})
	}
	return regions
}

/**
 * The color of a set of ink pixels, corrected for the color of the surface under them. Pixels are
 * weighted by how dark they are so the washed-out edges of a stroke do not dilute its color.
 */
export function sampleInkColor(
	raster: ScanRaster,
	analysis: InkAnalysis,
	pixels: Iterable<number>
): ScanColor {
	const sum = [0, 0, 0]
	let total = 0
	for (const i of pixels) {
		const ratios = [0, 0, 0]
		let min = 1
		for (let c = 0; c < 3; c++) {
			const bg = analysis.background[i * 3 + c] || 1
			ratios[c] = Math.min(1, raster.data[i * 4 + c] / bg)
			if (ratios[c] < min) min = ratios[c]
		}
		const weight = (1 - min) ** 2
		for (let c = 0; c < 3; c++) sum[c] += ratios[c] * weight
		total += weight
	}
	if (total === 0) return 'black'
	return nearestScanColor((sum[0] / total) * 255, (sum[1] / total) * 255, (sum[2] / total) * 255)
}

export function nearestScanColor(r: number, g: number, b: number): ScanColor {
	const max = Math.max(r, g, b)
	const min = Math.min(r, g, b)
	if (max === 0) return 'black'
	const saturation = (max - min) / max
	if (saturation < 0.25) return max / 255 < 0.55 ? 'black' : 'grey'

	let hue: number
	if (max === r) hue = ((g - b) / (max - min)) * 60
	else if (max === g) hue = ((b - r) / (max - min)) * 60 + 120
	else hue = ((r - g) / (max - min)) * 60 + 240
	if (hue < 0) hue += 360

	// Pale, washed-out colors are highlighter or pastel paper rather than marker ink.
	const pale = saturation < 0.5 && max / 255 > 0.8
	if (hue < 18 || hue >= 335) return pale ? 'light-red' : 'red'
	if (hue < 42) return 'orange'
	if (hue < 70) return 'yellow'
	if (hue < 165) return pale ? 'light-green' : 'green'
	if (hue < 200) return 'light-blue'
	if (hue < 250) return pale ? 'light-blue' : 'blue'
	if (hue < 300) return pale ? 'light-violet' : 'violet'
	return 'light-violet'
}

/** Label 8-connected groups of set pixels. Labels start at 1; 0 means the pixel is not set. */
export function labelComponents(mask: Uint8Array, w: number, h: number) {
	const n = w * h
	const labels = new Int32Array(n)
	const components: PixelComponent[] = []
	const stack = new Int32Array(n)

	for (let start = 0; start < n; start++) {
		if (!mask[start] || labels[start]) continue
		const id = components.length + 1
		const component: PixelComponent = { id, minX: w, minY: h, maxX: 0, maxY: 0, area: 0 }
		let top = 0
		stack[top++] = start
		labels[start] = id
		while (top > 0) {
			const i = stack[--top]
			const x = i % w
			const y = (i - x) / w
			component.area++
			if (x < component.minX) component.minX = x
			if (x > component.maxX) component.maxX = x
			if (y < component.minY) component.minY = y
			if (y > component.maxY) component.maxY = y
			for (let dy = -1; dy <= 1; dy++) {
				const ny = y + dy
				if (ny < 0 || ny >= h) continue
				for (let dx = -1; dx <= 1; dx++) {
					const nx = x + dx
					if (nx < 0 || nx >= w) continue
					const j = ny * w + nx
					if (mask[j] && !labels[j]) {
						labels[j] = id
						stack[top++] = j
					}
				}
			}
		}
		components.push(component)
	}

	return { labels, components }
}

function removeSpecks(mask: Uint8Array, w: number, h: number, minArea: number) {
	const { labels, components } = labelComponents(mask, w, h)
	for (const component of components) {
		if (component.area >= minArea) continue
		for (let y = component.minY; y <= component.maxY; y++) {
			for (let x = component.minX; x <= component.maxX; x++) {
				const i = y * w + x
				if (labels[i] === component.id) mask[i] = 0
			}
		}
	}
}

function blur3(source: Uint8Array, w: number, h: number) {
	const horizontal = new Uint8Array(w * h)
	for (let y = 0; y < h; y++) {
		const row = y * w
		for (let x = 0; x < w; x++) {
			const left = source[row + (x > 0 ? x - 1 : x)]
			const right = source[row + (x < w - 1 ? x + 1 : x)]
			horizontal[row + x] = (left + source[row + x] + right) / 3
		}
	}
	const result = new Uint8Array(w * h)
	for (let y = 0; y < h; y++) {
		const above = (y > 0 ? y - 1 : y) * w
		const below = (y < h - 1 ? y + 1 : y) * w
		for (let x = 0; x < w; x++) {
			result[y * w + x] =
				(horizontal[above + x] + horizontal[y * w + x] + horizontal[below + x]) / 3
		}
	}
	return result
}

/** Morphological closing: grow the bright areas over thin dark marks, then shrink them back. */
function closeChannel(source: Uint8Array, w: number, h: number, radius: number) {
	const a = new Uint8Array(w * h)
	const b = new Uint8Array(w * h)
	const deque = new Int32Array(Math.max(w, h))
	for (let y = 0; y < h; y++) slideExtreme(source, a, y * w, 1, w, radius, true, deque)
	for (let x = 0; x < w; x++) slideExtreme(a, b, x, w, h, radius, true, deque)
	for (let y = 0; y < h; y++) slideExtreme(b, a, y * w, 1, w, radius, false, deque)
	for (let x = 0; x < w; x++) slideExtreme(a, b, x, w, h, radius, false, deque)
	return b
}

/** Sliding-window maximum or minimum along one row or column, in linear time. */
function slideExtreme(
	source: Uint8Array,
	target: Uint8Array,
	start: number,
	stride: number,
	length: number,
	radius: number,
	isMax: boolean,
	deque: Int32Array
) {
	let head = 0
	let tail = 0
	for (let i = 0; i < length + radius; i++) {
		if (i < length) {
			const v = source[start + i * stride]
			while (tail > head) {
				const last = source[start + deque[tail - 1] * stride]
				if (isMax ? last <= v : last >= v) tail--
				else break
			}
			deque[tail++] = i
		}
		const out = i - radius
		if (out >= 0) {
			while (deque[head] < out - radius) head++
			target[start + out * stride] = source[start + deque[head] * stride]
		}
	}
}

/**
 * Pick the darkness above which a pixel counts as ink, using Otsu's method on the pixels that are
 * not plainly surface. The clamp keeps a blank page from turning its paper grain into ink and a
 * faint pencil sketch from being thresholded away.
 */
function pickThreshold(darkness: Uint8Array) {
	const floor = 12
	const histogram = new Uint32Array(256)
	for (let i = 0; i < darkness.length; i++) histogram[darkness[i]]++

	let total = 0
	let sumAll = 0
	for (let t = floor; t < 256; t++) {
		total += histogram[t]
		sumAll += t * histogram[t]
	}
	if (total < 16) return 60

	let best = 60
	let bestVariance = -1
	let below = 0
	let sumBelow = 0
	for (let t = floor; t < 256; t++) {
		below += histogram[t]
		if (below === 0) continue
		const above = total - below
		if (above === 0) break
		sumBelow += t * histogram[t]
		const difference = sumBelow / below - (sumAll - sumBelow) / above
		const variance = below * above * difference * difference
		if (variance > bestVariance) {
			bestVariance = variance
			best = t
		}
	}
	return clamp(best, 36, 110)
}

/** Keep faint pixels only where they touch clearly dark ones, so thin strokes stay connected. */
function hysteresis(darkness: Uint8Array, w: number, h: number, high: number, low: number) {
	const n = w * h
	const ink = new Uint8Array(n)
	const stack = new Int32Array(n)
	let top = 0
	for (let i = 0; i < n; i++) {
		if (darkness[i] >= high) {
			ink[i] = 1
			stack[top++] = i
		}
	}
	while (top > 0) {
		const i = stack[--top]
		const x = i % w
		const y = (i - x) / w
		for (let dy = -1; dy <= 1; dy++) {
			const ny = y + dy
			if (ny < 0 || ny >= h) continue
			for (let dx = -1; dx <= 1; dx++) {
				const nx = x + dx
				if (nx < 0 || nx >= w) continue
				const j = ny * w + nx
				if (!ink[j] && darkness[j] >= low) {
					ink[j] = 1
					stack[top++] = j
				}
			}
		}
	}
	return ink
}

function median(histogram: Uint32Array, total: number) {
	let seen = 0
	for (let v = 0; v < histogram.length; v++) {
		seen += histogram[v]
		if (seen * 2 >= total) return v
	}
	return histogram.length - 1
}

function clamp(n: number, min: number, max: number) {
	return Math.max(min, Math.min(max, n))
}
