import {
	claimAround,
	claimBox,
	claimFragmentsNear,
	claimOutline,
	claimText,
	createInkLedger,
	fitShape,
	inkAlongCurve,
	nearestFreeInk,
	traceConnector,
} from './elementFitting'
import {
	extractInk,
	findFilledRegions,
	labelComponents,
	sampleInkColor,
	type FilledRegion,
	type ScanRaster,
} from './inkExtraction'
import { traceComponent } from './inkTracing'
import type {
	ScanBox,
	ScanColor,
	ScanConnectorElement,
	ScanNoteElement,
	ScanPoint,
	ScanRecognition,
	ScanShapeElement,
	ScanTextElement,
} from './scanTypes'

/** A shape or note, with the bounds of the writing found inside it. */
export type Labelled<T> = T & { labelBox: ScanBox | null }

export interface FittedConnector {
	element: ScanConnectorElement
	start: ScanPoint
	end: ScanPoint
	via: ScanPoint | null
	/** How far along the stroke its label sits, from 0 to 1. */
	labelPosition: number | null
}

export interface InkStroke {
	points: { x: number; y: number }[]
	isClosed: boolean
	width: number
	color: ScanColor
	/** Strokes that share a group were one connected blob of ink. */
	group: number
}

/** Everything found in a photo, positioned in the photo's pixels. */
export interface ScanLayout {
	width: number
	height: number
	shapes: Labelled<ScanShapeElement>[]
	notes: Labelled<ScanNoteElement>[]
	texts: ScanTextElement[]
	connectors: FittedConnector[]
	strokes: InkStroke[]
	/** How much of the ink the recognized elements account for, from 0 to 1. */
	recognizedInk: number
}

const MAX_STROKES = 4000

/**
 * Combine what the recognizer said is in the photo with where the ink actually is. Recognized
 * elements are snapped onto their ink and claim it; ink that nothing claims is traced into
 * freehand strokes.
 */
export function layOutScan(raster: ScanRaster, { elements, surface }: ScanRecognition): ScanLayout {
	const { width, height } = raster
	const analysis = extractInk(raster)

	// A frame, a hand or the wall behind the board all have edges that pass for ink. Pull the
	// surface in a little so its own frame falls outside, then forget everything out there.
	let bounds: ScanBox | null = null
	if (surface) {
		const inset = Math.max(3, Math.min(surface[2] - surface[0], surface[3] - surface[1]) * 0.015)
		bounds = [
			Math.max(0, Math.ceil(surface[0] + inset)),
			Math.max(0, Math.ceil(surface[1] + inset)),
			Math.min(width, Math.floor(surface[2] - inset)),
			Math.min(height, Math.floor(surface[3] - inset)),
		]
		for (let y = 0; y < height; y++) {
			const isRowInside = y >= bounds[1] && y < bounds[3]
			for (let x = 0; x < width; x++) {
				if (!isRowInside || x < bounds[0] || x >= bounds[2]) analysis.ink[y * width + x] = 0
			}
		}
	}
	const ledger = createInkLedger(width, height, analysis.ink)
	const longSide = Math.max(width, height)

	// Fit every shape before anything claims ink, so shapes that share a side (cells of a table)
	// can each find it.
	const shapes = elements
		.filter((element) => element.kind === 'shape')
		.map((element) => ({ ...element, box: fitShape(ledger, element.geo, element.box) }))
	const regions = findFilledRegions(analysis)
	const notes = elements
		.filter((element) => element.kind === 'note')
		.map((element) => fitNote(element, regions))

	// Connectors claim first. They are followed through the ink from end to end, which needs
	// the stroke intact: a shape's outline or a block of writing claimed earlier would take a
	// bite out of any stroke that touches it.
	const strokeReach = clamp(longSide * 0.006, 5, 12)
	const arrowheadReach = clamp(longSide * 0.05, 24, 60)
	const connectors: FittedConnector[] = []
	const detachedLabels: ScanTextElement[] = []
	for (let element of elements) {
		if (element.kind !== 'connector') continue
		const cells = traceConnector(ledger, element.start, element.end)

		// A label is drawn on its arrow, so writing only counts as one if it is on the stroke.
		// Writing the recognizer filed under a connector from further away stays where it was
		// written, as text of its own.
		let labelPosition: number | null = null
		if (element.text && element.textBox) {
			const path = cells
				? cells.map((cell) => pixelCentre(cell, width))
				: curvePoints(element.start, element.via, element.end)
			const nearest = nearestOnPath(path, boxCentre(element.textBox))
			const textHeight = element.textBox[3] - element.textBox[1]
			if (nearest.distance <= Math.max(textHeight * 1.5, longSide * 0.02)) {
				labelPosition = clamp(nearest.position, 0.1, 0.9)
			} else {
				detachedLabels.push({
					kind: 'text',
					id: `${element.id}-label`,
					box: element.textBox,
					text: element.text,
					color: element.color,
				})
				element = { ...element, text: '', textBox: null }
			}
		}

		// Arrowheads first: once the shaft is claimed, the barbs are cut off from the tip.
		const tips: number[] = []
		for (const [hasHead, cell, point] of [
			[element.arrowheadStart, cells?.[0], element.start],
			[element.arrowheadEnd, cells?.[cells.length - 1], element.end],
		] as const) {
			const tip = cell ?? nearestFreeInk(ledger, point, arrowheadReach)
			if (hasHead && tip !== null) tips.push(tip)
		}
		for (const tip of tips) claimAround(ledger, [tip], arrowheadReach)

		if (cells) {
			claimAround(ledger, cells, strokeReach)
			const first = cells[0]
			const last = cells[cells.length - 1]
			connectors.push({
				element,
				start: pixelCentre(first, width),
				end: pixelCentre(last, width),
				via: pixelCentre(cells[cells.length >> 1], width),
				labelPosition,
			})
		} else {
			const via = element.via ?? midpoint(element.start, element.end)
			const seeds = inkAlongCurve(ledger, element.start, via, element.end, strokeReach)
			claimAround(ledger, seeds, strokeReach)
			connectors.push({
				element,
				start: element.start,
				end: element.end,
				via: element.via,
				labelPosition,
			})
		}

		// Barbs drawn as separate flicks of the pen often stop short of the shaft. They are
		// looked for a little further out than the head itself, since a scrap has to fit inside
		// the radius whole to be taken.
		for (const tip of tips) claimFragmentsNear(ledger, tip, arrowheadReach * 1.5)
	}

	const labelledShapes = shapes.map((shape) => ({
		...shape,
		labelBox: claimOutline(ledger, shape.geo, shape.box, shape.text !== ''),
	}))
	const labelledNotes = notes.map((note) => ({
		...note,
		labelBox: note.text ? claimBox(ledger, note.box) : null,
	}))

	const free = labelComponents(unclaimedInk(ledger.ink, ledger.claimed), width, height)
	const texts = [...elements.filter((element) => element.kind === 'text'), ...detachedLabels].map(
		(element) => ({ ...element, box: claimText(ledger, free, element.box) })
	)
	for (const { element } of connectors) {
		if (element.text && element.textBox) claimText(ledger, free, element.textBox)
	}

	let inkTotal = 0
	let inkClaimed = 0
	for (let i = 0; i < ledger.ink.length; i++) {
		if (!ledger.ink[i]) continue
		inkTotal++
		if (ledger.claimed[i]) inkClaimed++
	}

	// Claiming leaves crumbs along the edges of what it took. Anything smaller than a dot on an
	// "i" is one of those, not something that was drawn.
	const minArea = Math.max(12, Math.round((longSide / 300) ** 2))
	const leftover = labelComponents(unclaimedInk(ledger.ink, ledger.claimed), width, height)
	const strokes: InkStroke[] = []
	const components = leftover.components
		.filter((component) => component.area >= minArea)
		// Unrecognized ink that runs into the edge of the surface is something crossing that
		// edge from outside: a sliver of the frame, or a finger holding the board.
		.filter(
			(component) =>
				!bounds ||
				(component.minX > bounds[0] &&
					component.minY > bounds[1] &&
					component.maxX < bounds[2] - 1 &&
					component.maxY < bounds[3] - 1)
		)
		.sort((a, b) => b.area - a.area)
	for (const component of components) {
		if (strokes.length >= MAX_STROKES) break
		const traced = traceComponent(leftover.labels, width, component)
		const color = sampleInkColor(raster, analysis, traced.pixels)
		for (const path of traced.paths) {
			strokes.push({ ...path, width: traced.strokeWidth, color, group: component.id })
		}
	}

	return {
		width,
		height,
		shapes: labelledShapes,
		notes: labelledNotes,
		texts,
		connectors,
		strokes,
		recognizedInk: inkTotal === 0 ? 0 : inkClaimed / inkTotal,
	}
}

/** A sticky note is a patch of colored surface, so its edges come from there, not from ink. */
function fitNote(note: ScanNoteElement, regions: FilledRegion[]): ScanNoteElement {
	let best: FilledRegion | null = null
	let bestOverlap = 0.3
	for (const region of regions) {
		const overlap = intersectionOverUnion(note.box, region.box)
		if (overlap > bestOverlap) {
			bestOverlap = overlap
			best = region
		}
	}
	return best ? { ...note, box: best.box } : note
}

function intersectionOverUnion(a: ScanBox, b: ScanBox) {
	const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0])
	const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
	if (w <= 0 || h <= 0) return 0
	const intersection = w * h
	const areaA = (a[2] - a[0]) * (a[3] - a[1])
	const areaB = (b[2] - b[0]) * (b[3] - b[1])
	return intersection / (areaA + areaB - intersection)
}

function unclaimedInk(ink: Uint8Array, claimed: Uint8Array) {
	const mask = new Uint8Array(ink.length)
	for (let i = 0; i < ink.length; i++) mask[i] = ink[i] && !claimed[i] ? 1 : 0
	return mask
}

function boxCentre(box: ScanBox): ScanPoint {
	return [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
}

/** Points along the curve from `start` to `end` that passes through `via` halfway. */
function curvePoints(start: ScanPoint, via: ScanPoint | null, end: ScanPoint) {
	const middle = via ?? midpoint(start, end)
	const cx = 2 * middle[0] - (start[0] + end[0]) / 2
	const cy = 2 * middle[1] - (start[1] + end[1]) / 2
	const points: ScanPoint[] = []
	for (let step = 0; step <= 24; step++) {
		const t = step / 24
		points.push([
			(1 - t) ** 2 * start[0] + 2 * (1 - t) * t * cx + t ** 2 * end[0],
			(1 - t) ** 2 * start[1] + 2 * (1 - t) * t * cy + t ** 2 * end[1],
		])
	}
	return points
}

function nearestOnPath(path: ScanPoint[], [x, y]: ScanPoint) {
	let distance = Infinity
	let index = 0
	for (let i = 0; i < path.length; i++) {
		const d = Math.hypot(path[i][0] - x, path[i][1] - y)
		if (d < distance) {
			distance = d
			index = i
		}
	}
	return { distance, position: path.length > 1 ? index / (path.length - 1) : 0.5 }
}

function pixelCentre(index: number, width: number): ScanPoint {
	const x = index % width
	return [x + 0.5, (index - x) / width + 0.5]
}

function midpoint(a: ScanPoint, b: ScanPoint): ScanPoint {
	return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
}

function clamp(n: number, min: number, max: number) {
	return Math.max(min, Math.min(max, n))
}
