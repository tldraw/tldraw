import {
	b64Vecs,
	createShapeId,
	Editor,
	TLDefaultDashStyle,
	TLDefaultSizeStyle,
	TLGeoShape,
	TLShapeId,
	toRichText,
	Vec,
} from 'tldraw'
import type { FittedConnector, ScanLayout } from './scanLayout'
import type { ScanBox, ScanDash, ScanPoint } from './scanTypes'

export interface ScanPlacement {
	/** Page position of the photo's top left corner. */
	x: number
	y: number
	/** Page units per photo pixel. */
	scale: number
}

// tldraw's default text and stroke sizes in page units: the theme's base font size (16) and
// stroke width (2) multiplied by the per-size factors.
const TEXT_SIZES: [TLDefaultSizeStyle, number][] = [
	['s', 18],
	['m', 24],
	['l', 36],
	['xl', 44],
]
// How thick a medium draw shape renders at scale 1.
const DRAW_STROKE_WIDTH = 4.5
// Draw shapes smooth their points the way they smooth pointer input, which arrives every couple
// of units. Sparser points than that get their corners cut.
const POINT_SPACING = 2
const NOTE_SIZE = 200
const LINE_HEIGHT = 1.35
// The average advance of a character in the draw font, in ems.
const CHARACTER_WIDTH = 0.55

const DASHES: Record<ScanDash, TLDefaultDashStyle> = {
	solid: 'draw',
	dashed: 'dashed',
	dotted: 'dotted',
}

/**
 * Choose a scale that makes the handwriting come out at tldraw's medium text size, so the result
 * sits comfortably next to shapes drawn with the default tools however large the photo was.
 */
export function pickScanScale(layout: ScanLayout) {
	// Labels count as much as free-standing writing. A drawing often has a single heading and
	// a dozen labelled boxes, and sizing everything from the heading would shrink it.
	const fontHeights = [...layout.texts, ...layout.shapes, ...layout.notes].flatMap((element) => {
		const box = element.kind === 'text' ? element.box : element.labelBox
		return box ? [fontSize(box, element.text)] : []
	})
	if (fontHeights.length > 0) return clamp(24 / median(fontHeights), 0.3, 4)
	// With no writing to go by, make the typical stroke as thick as a medium pen. Long strokes
	// count for more: the width of a short one is mostly guesswork.
	const widths = layout.strokes.flatMap((stroke) => {
		let length = 0
		for (let i = 1; i < stroke.points.length; i++) {
			length += Math.hypot(
				stroke.points[i].x - stroke.points[i - 1].x,
				stroke.points[i].y - stroke.points[i - 1].y
			)
		}
		return new Array<number>(1 + Math.round(length / 8)).fill(stroke.width)
	})
	if (widths.length > 0) return clamp(DRAW_STROKE_WIDTH / median(widths), 0.3, 4)
	return 1
}

/** Create shapes for everything in a layout. Returns the ids of the top-level shapes it made. */
export function createScanShapes(editor: Editor, layout: ScanLayout, placement: ScanPlacement) {
	const { scale } = placement
	const toPage = ([x, y]: ScanPoint) => ({ x: placement.x + x * scale, y: placement.y + y * scale })
	const created: TLShapeId[] = []
	const shapeIdsByElement = new Map<string, TLShapeId>()

	editor.run(() => {
		for (const shape of layout.shapes) {
			const [left, top, right, bottom] = shape.box
			const id = createShapeId()
			editor.createShape({
				id,
				type: 'geo',
				...toPage([left, top]),
				props: {
					geo: shape.geo,
					w: (right - left) * scale,
					h: (bottom - top) * scale,
					color: shape.color,
					fill: shape.filled ? 'solid' : 'none',
					dash: DASHES[shape.dash],
					size: labelSize(shape, scale),
					font: 'draw',
					richText: toRichText(shape.text),
				},
			})
			// A label that does not fit makes the shape grow, which would push it out of line
			// with everything around it. A smaller label is the lesser change.
			for (const smaller of ['m', 's'] as const) {
				const made = editor.getShape<TLGeoShape>(id)
				if (!made || made.props.growY === 0 || made.props.size === 's') break
				if (made.props.size !== smaller) {
					editor.updateShape({ id, type: 'geo', props: { size: smaller } })
				}
			}
			shapeIdsByElement.set(shape.id, id)
			created.push(id)
		}

		for (const note of layout.notes) {
			const [left, top, right, bottom] = note.box
			const side = Math.max(right - left, bottom - top) * scale
			const centre = toPage([(left + right) / 2, (top + bottom) / 2])
			const id = createShapeId()
			editor.createShape({
				id,
				type: 'note',
				x: centre.x - side / 2,
				y: centre.y - side / 2,
				props: {
					color: note.color,
					size: 'm',
					font: 'draw',
					scale: Math.max(0.2, side / NOTE_SIZE),
					richText: toRichText(note.text),
				},
			})
			shapeIdsByElement.set(note.id, id)
			created.push(id)
		}

		for (const text of layout.texts) {
			const [left, top, , bottom] = text.box
			const size = nearestSize(TEXT_SIZES, fontSize(text.box, text.text) * scale)
			const lineHeight = TEXT_SIZES.find(([name]) => name === size)![1] * LINE_HEIGHT
			// Centred on the ink, because handwriting and the font rarely agree on how tall a
			// line is.
			const middle = toPage([left, (top + bottom) / 2])
			const id = createShapeId()
			editor.createShape({
				id,
				type: 'text',
				x: middle.x,
				y: middle.y - (text.text.split('\n').length * lineHeight) / 2,
				props: {
					color: text.color,
					size,
					font: 'draw',
					textAlign: 'start',
					autoSize: true,
					richText: toRichText(text.text),
				},
			})
			shapeIdsByElement.set(text.id, id)
			created.push(id)
		}

		for (const connector of layout.connectors) {
			created.push(createConnector(editor, connector, toPage, shapeIdsByElement))
		}

		const strokeGroups = new Map<number, TLShapeId[]>()
		for (const stroke of layout.strokes) {
			const points = resample(
				stroke.points.map((point) => toPage([point.x, point.y])),
				POINT_SPACING
			)
			const x = Math.min(...points.map((point) => point.x))
			const y = Math.min(...points.map((point) => point.y))
			const id = createShapeId()
			editor.createShape({
				id,
				type: 'draw',
				x,
				y,
				props: {
					segments: [
						{
							type: 'free',
							path: b64Vecs.encodePoints(
								points.map((point) => ({ x: point.x - x, y: point.y - y })),
								2
							),
							dim: 2,
						},
					],
					color: stroke.color,
					size: 'm',
					// A draw shape's scale sets its stroke width without moving its points, which
					// lets the stroke be exactly as thick as the ink it replaces.
					scale: clamp((stroke.width * scale) / DRAW_STROKE_WIDTH, 0.15, 6),
					isComplete: true,
					isClosed: stroke.isClosed,
				},
			})
			const group = strokeGroups.get(stroke.group)
			if (group) group.push(id)
			else strokeGroups.set(stroke.group, [id])
		}
		// Strokes that crossed or touched were drawn as one thing, so they move as one thing.
		for (const ids of strokeGroups.values()) {
			if (ids.length === 1) {
				created.push(ids[0])
				continue
			}
			const groupId = createShapeId()
			editor.groupShapes(ids, { groupId, select: false })
			created.push(groupId)
		}
	})

	return created.filter((id) => editor.getShape(id))
}

function createConnector(
	editor: Editor,
	{ element, start, end, via, labelPosition }: FittedConnector,
	toPage: (point: ScanPoint) => { x: number; y: number },
	shapeIdsByElement: Map<string, TLShapeId>
) {
	const from = toPage(start)
	const to = toPage(end)
	const origin = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y) }

	// tldraw bends an arrow by moving its midpoint sideways, to the right of the direction of
	// travel for a positive bend.
	let bend = 0
	const length = Math.hypot(to.x - from.x, to.y - from.y)
	if (via && length > 0) {
		const middle = toPage(via)
		const ux = (to.x - from.x) / length
		const uy = (to.y - from.y) / length
		const offset = (middle.x - (from.x + to.x) / 2) * -uy + (middle.y - (from.y + to.y) / 2) * ux
		// Nobody draws a perfectly straight line by hand; a slight wobble is not a curve.
		if (Math.abs(offset) > Math.max(6, length * 0.05)) bend = offset
	}

	const id = createShapeId()
	editor.createShape({
		id,
		type: 'arrow',
		x: origin.x,
		y: origin.y,
		props: {
			start: { x: from.x - origin.x, y: from.y - origin.y },
			end: { x: to.x - origin.x, y: to.y - origin.y },
			bend,
			color: element.color,
			dash: DASHES[element.dash],
			size: 'm',
			font: 'draw',
			arrowheadStart: element.arrowheadStart ? 'arrow' : 'none',
			arrowheadEnd: element.arrowheadEnd ? 'arrow' : 'none',
			richText: toRichText(element.text),
			// Written with the same pen as the arrow, where tldraw would default to black.
			labelColor: element.color,
			...(labelPosition === null ? {} : { labelPosition }),
		},
	})

	const terminals = [
		{ terminal: 'start' as const, point: from, target: element.from },
		{ terminal: 'end' as const, point: to, target: element.to },
	]
	for (const { terminal, point, target } of terminals) {
		const targetId = target ? shapeIdsByElement.get(target) : undefined
		const bounds = targetId ? editor.getShapePageBounds(targetId) : undefined
		if (!targetId || !bounds) continue

		// Anchor near where the stroke met the shape, so an arrow that left from a corner
		// still leaves from that corner. The anchor has to be inside the shape: tldraw draws a
		// bound arrow from anchor to anchor and trims it at each outline, and an anchor on or
		// outside the outline leaves nothing to trim.
		const edge = {
			x: clamp(point.x, bounds.minX, bounds.maxX),
			y: clamp(point.y, bounds.minY, bounds.maxY),
		}
		let anchor = bounds.center
		for (let t = 0.85; t > 0; t -= 0.15) {
			const candidate = Vec.Lrp(bounds.center, edge, t)
			if (editor.isPointInShape(targetId, candidate, { hitInside: true, margin: 0 })) {
				anchor = candidate
				break
			}
		}

		editor.createBindings([
			{
				fromId: id,
				toId: targetId,
				type: 'arrow',
				props: {
					terminal,
					normalizedAnchor: {
						x: (anchor.x - bounds.x) / bounds.w,
						y: (anchor.y - bounds.y) / bounds.h,
					},
					isExact: false,
					isPrecise: true,
				},
			},
		])
	}

	return id
}

/**
 * The font size at which writing, set in the draw font, takes up the space its ink did: the
 * largest size that fits the ink's box both ways. Height alone is not enough, because handwriting
 * is often taller and narrower than the font and would come out far too wide.
 *
 * How tall a line of ink is depends on its letters: "Review" stops at the baseline and "Ship?"
 * does not, and treating them alike would give two labels written the same size different sizes.
 */
function fontSize(box: ScanBox, text: string) {
	const lines = text.split('\n')
	const hasAscender = /[A-Zbdfhklt0-9!?]/.test(lines[0])
	const hasDescender = /[gjpqy,;]/.test(lines[lines.length - 1])
	const ems = (hasAscender ? 0.76 : 0.54) + (hasDescender ? 0.24 : 0)
	const byHeight = (box[3] - box[1]) / (ems + (lines.length - 1) * LINE_HEIGHT)
	const longestLine = Math.max(1, ...lines.map((line) => line.length))
	const byWidth = (box[2] - box[0]) / (longestLine * CHARACTER_WIDTH)
	return Math.min(byHeight, byWidth)
}

/**
 * The size for a shape's label. The scale already makes typical writing medium, and a geo shape's
 * size sets its outline as well as its label, so this only departs from medium for a label that
 * is unmistakably larger or smaller than the rest.
 */
function labelSize(shape: ScanLayout['shapes'][number], scale: number): TLDefaultSizeStyle {
	if (!shape.labelBox) return 'm'
	const ratio = (fontSize(shape.labelBox, shape.text) * scale) / 22
	return ratio > 1.45 ? 'l' : ratio < 0.7 ? 's' : 'm'
}

/** Points at even intervals along a polyline, keeping its first and last points. */
function resample(points: { x: number; y: number }[], spacing: number) {
	if (points.length < 2) return points
	const result = [points[0]]
	let carried = 0
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1]
		const b = points[i]
		const length = Math.hypot(b.x - a.x, b.y - a.y)
		let along = spacing - carried
		while (along < length) {
			const t = along / length
			result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
			along += spacing
		}
		carried = length - (along - spacing)
	}
	result.push(points[points.length - 1])
	return result
}

function nearestSize(sizes: [TLDefaultSizeStyle, number][], value: number) {
	let best = sizes[0]
	for (const size of sizes) {
		if (Math.abs(Math.log(size[1] / value)) < Math.abs(Math.log(best[1] / value))) best = size
	}
	return best[0]
}

/** The lower median, so that of a heading and a line of body text it picks the body text. */
function median(values: number[]) {
	const sorted = [...values].sort((a, b) => a - b)
	return sorted[(sorted.length - 1) >> 1]
}

function clamp(n: number, min: number, max: number) {
	return Math.max(min, Math.min(max, n))
}
