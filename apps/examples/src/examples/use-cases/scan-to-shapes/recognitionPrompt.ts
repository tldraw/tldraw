import {
	SCAN_COLORS,
	SCAN_DASHES,
	SCAN_GEO_KINDS,
	type ScanBox,
	type ScanColor,
	type ScanDash,
	type ScanElement,
	type ScanGeoKind,
	type ScanPoint,
	type ScanRecognition,
} from './scanTypes'

// This file is also loaded by the dev server (see scan-recognizer-plugin.ts), so it must not
// import anything that needs a browser.

/** The model reports positions on this scale, whatever the size of the image it was sent. */
const COORDINATE_RANGE = 1000

export const RECOGNITION_PROMPT = `You are reading a photo of a whiteboard, a sheet of paper, or a similar surface that someone drew and wrote on by hand. Report what is drawn so it can be rebuilt as editable shapes.

Coordinates are integers from 0 to ${COORDINATE_RANGE}, measured across the whole image: x runs from the left edge (0) to the right edge (${COORDINATE_RANGE}), y from the top edge (0) to the bottom edge (${COORDINATE_RANGE}). Boxes are [left, top, right, bottom] and should hug the ink tightly.

First report "surface": the box around the part of the surface that can be written on, just inside its frame, border or edge. Everything outside it is ignored, so leave out the frame itself, the wall or desk around it, and anything holding it. If the surface fills the whole image, use [0, 0, ${COORDINATE_RANGE}, ${COORDINATE_RANGE}].

Then report each of these once, in reading order:

- "shape": a closed outline such as a box, circle or diamond. Set "geo" to the closest of ${SCAN_GEO_KINDS.join(', ')} (a rounded box is a rectangle, a circle or oval is an ellipse). "box" bounds the outline. Put any writing inside the outline in "text"; do not report it again as separate text. Set "filled" to true only if the inside is colored in.
- "note": a sticky note or other colored piece of paper stuck to the surface. "box" bounds the paper, "text" is what is written on it, "color" is the color of the paper.
- "text": free-standing writing that is not inside a shape or note and is not the label of a connector. Keep lines that belong together (a heading, a paragraph, a list) as one element with line breaks, and split writing that is clearly separate into separate elements. "box" bounds the ink.
- "connector": a line or arrow. "start" and "end" are the two ends of the stroke itself. "via" is a point on the stroke about halfway along. "from" and "to" are the ids of the elements the start and end touch or clearly point at, or null. Set "arrowheadStart" and "arrowheadEnd" for each end that has an arrowhead. If the connector has a label, put it in "text" and bound that writing with "textBox".

Rules:

- Transcribe writing exactly as written. Keep line breaks as "\\n". Do not fix spelling, expand abbreviations or add punctuation. If a word is hard to read, give your best reading.
- "color" is the color of the ink (or of the paper, for a note), chosen from ${SCAN_COLORS.join(', ')}.
- "dash" is solid unless the stroke is clearly dashed or dotted.
- Leave out anything that is not drawn or written on the surface: the frame, the room, hands, pens, reflections, smudges and erased marks.
- Leave out sketches, doodles and symbols that are not one of the kinds above. They are kept separately as freehand ink, so forcing them into a shape makes the result worse.
- Give every element a short unique "id" such as "e1".

Call report_elements with everything you found.`

export const RECOGNITION_TOOL = {
	name: 'report_elements',
	description: 'Report the writing surface and every element found on it.',
	input_schema: {
		type: 'object',
		properties: {
			surface: boxSchema('[left, top, right, bottom] of the writable surface, inside any frame.'),
			elements: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						id: { type: 'string' },
						kind: { type: 'string', enum: ['shape', 'note', 'text', 'connector'] },
						geo: { type: 'string', enum: SCAN_GEO_KINDS, description: 'Shapes only.' },
						box: boxSchema('[left, top, right, bottom]. Shapes, notes and text.'),
						text: { type: 'string' },
						color: { type: 'string', enum: SCAN_COLORS },
						filled: { type: 'boolean', description: 'Shapes only.' },
						dash: { type: 'string', enum: SCAN_DASHES },
						start: pointSchema('Connectors only. [x, y] of one end of the stroke.'),
						end: pointSchema('Connectors only. [x, y] of the other end of the stroke.'),
						via: pointSchema('Connectors only. [x, y] of a point halfway along the stroke.'),
						from: { type: ['string', 'null'], description: 'Connectors only.' },
						to: { type: ['string', 'null'], description: 'Connectors only.' },
						arrowheadStart: { type: 'boolean' },
						arrowheadEnd: { type: 'boolean' },
						textBox: boxSchema('Connectors only. [left, top, right, bottom] of the label.'),
					},
					required: ['id', 'kind'],
				},
			},
		},
		required: ['surface', 'elements'],
	},
}

function boxSchema(description: string) {
	return { type: 'array', items: { type: 'integer' }, minItems: 4, maxItems: 4, description }
}

function pointSchema(description: string) {
	return { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2, description }
}

/**
 * Turn the model's answer into a recognition positioned in image pixels. Anything malformed is
 * dropped rather than rejected, because the ink it described is kept as freehand strokes either
 * way.
 */
export function parseRecognition(raw: unknown, width: number, height: number): ScanRecognition {
	const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
	const surface = toBox(record.surface, width, height)
	// A surface that fills the image rules nothing out.
	const isWholeImage =
		surface !== null &&
		surface[2] - surface[0] > width * 0.97 &&
		surface[3] - surface[1] > height * 0.97
	return {
		elements: parseRecognizedElements(record.elements, width, height),
		surface: isWholeImage ? null : surface,
	}
}

export function parseRecognizedElements(raw: unknown, width: number, height: number) {
	const elements: ScanElement[] = []
	if (!Array.isArray(raw)) return elements
	const usedIds = new Set<string>()

	for (const item of raw) {
		if (!item || typeof item !== 'object') continue
		const record = item as Record<string, unknown>

		let id = typeof record.id === 'string' && record.id ? record.id : `e${elements.length + 1}`
		while (usedIds.has(id)) id += '_'
		usedIds.add(id)

		const text = typeof record.text === 'string' ? record.text.trim() : ''
		const color = oneOf<ScanColor>(record.color, SCAN_COLORS)
		const dash = oneOf<ScanDash>(record.dash, SCAN_DASHES) ?? 'solid'

		switch (record.kind) {
			case 'shape': {
				const box = toBox(record.box, width, height)
				if (!box) break
				elements.push({
					kind: 'shape',
					id,
					geo: oneOf<ScanGeoKind>(record.geo, SCAN_GEO_KINDS) ?? 'rectangle',
					box,
					text,
					color: color ?? 'black',
					filled: record.filled === true,
					dash,
				})
				break
			}
			case 'note': {
				const box = toBox(record.box, width, height)
				if (!box) break
				elements.push({ kind: 'note', id, box, text, color: color ?? 'yellow' })
				break
			}
			case 'text': {
				const box = toBox(record.box, width, height)
				if (!box || !text) break
				elements.push({ kind: 'text', id, box, text, color: color ?? 'black' })
				break
			}
			case 'connector': {
				const start = toPoint(record.start, width, height)
				const end = toPoint(record.end, width, height)
				if (!start || !end) break
				elements.push({
					kind: 'connector',
					id,
					start,
					end,
					via: toPoint(record.via, width, height),
					from: typeof record.from === 'string' ? record.from : null,
					to: typeof record.to === 'string' ? record.to : null,
					arrowheadStart: record.arrowheadStart === true,
					arrowheadEnd: record.arrowheadEnd === true,
					text,
					textBox: toBox(record.textBox, width, height),
					color: color ?? 'black',
					dash,
				})
				break
			}
		}
	}

	return elements
}

function toBox(value: unknown, width: number, height: number): ScanBox | null {
	if (!isNumberList(value, 4)) return null
	const sx = width / COORDINATE_RANGE
	const sy = height / COORDINATE_RANGE
	const left = clamp(Math.min(value[0], value[2]) * sx, 0, width)
	const right = clamp(Math.max(value[0], value[2]) * sx, 0, width)
	const top = clamp(Math.min(value[1], value[3]) * sy, 0, height)
	const bottom = clamp(Math.max(value[1], value[3]) * sy, 0, height)
	if (right - left < 2 || bottom - top < 2) return null
	return [left, top, right, bottom]
}

function toPoint(value: unknown, width: number, height: number): ScanPoint | null {
	if (!isNumberList(value, 2)) return null
	return [
		clamp((value[0] * width) / COORDINATE_RANGE, 0, width),
		clamp((value[1] * height) / COORDINATE_RANGE, 0, height),
	]
}

function isNumberList(value: unknown, length: number): value is number[] {
	return (
		Array.isArray(value) &&
		value.length === length &&
		value.every((n) => typeof n === 'number' && Number.isFinite(n))
	)
}

function oneOf<T extends string>(value: unknown, options: readonly T[]): T | null {
	return options.includes(value as T) ? (value as T) : null
}

function clamp(n: number, min: number, max: number) {
	return Math.max(min, Math.min(max, n))
}
