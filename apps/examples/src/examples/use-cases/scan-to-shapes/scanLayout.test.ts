import { describe, expect, it } from 'vitest'
import { extractInk, type ScanRaster } from './inkExtraction'
import { parseRecognition, parseRecognizedElements } from './recognitionPrompt'
import { layOutScan } from './scanLayout'
import type { ScanBox, ScanElement } from './scanTypes'

type Point = [number, number]
type Color = [number, number, number]

const BLACK: Color = [30, 30, 34]
const BLUE: Color = [40, 80, 200]
const GREEN: Color = [20, 140, 90]

/** A sheet of paper lit from the left, so the right edge is a good deal darker. */
function createPage(width: number, height: number): ScanRaster {
	const data = new Uint8ClampedArray(width * height * 4)
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const light = 245 - (x / width) * 60
			const i = (y * width + x) * 4
			data[i] = light
			data[i + 1] = light
			data[i + 2] = light - 6
			data[i + 3] = 255
		}
	}
	return { width, height, data }
}

/** Ink absorbs light, so a mark is drawn by darkening the paper rather than painting over it. */
function drawStroke(raster: ScanRaster, points: Point[], color: Color, thickness = 4) {
	const radius = thickness / 2
	for (let p = 1; p < points.length; p++) {
		const [ax, ay] = points[p - 1]
		const [bx, by] = points[p]
		const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2)
		for (let s = 0; s <= steps; s++) {
			const cx = ax + ((bx - ax) * s) / steps
			const cy = ay + ((by - ay) * s) / steps
			for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
				for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
					if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > radius) continue
					const i = (y * raster.width + x) * 4
					for (let c = 0; c < 3; c++) {
						raster.data[i + c] = Math.min(raster.data[i + c], color[c])
					}
				}
			}
		}
	}
}

function rectangle([left, top, right, bottom]: ScanBox): Point[] {
	return [
		[left, top],
		[right, top],
		[right, bottom],
		[left, bottom],
		[left, top],
	]
}

function diamond([left, top, right, bottom]: ScanBox): Point[] {
	const cx = (left + right) / 2
	const cy = (top + bottom) / 2
	return [
		[cx, top],
		[right, cy],
		[cx, bottom],
		[left, cy],
		[cx, top],
	]
}

function ellipse([left, top, right, bottom]: ScanBox): Point[] {
	const points: Point[] = []
	for (let step = 0; step <= 90; step++) {
		const angle = (step / 90) * Math.PI * 2
		points.push([
			(left + right) / 2 + (Math.cos(angle) * (right - left)) / 2,
			(top + bottom) / 2 + (Math.sin(angle) * (bottom - top)) / 2,
		])
	}
	return points
}

const RECTANGLE: ScanBox = [100, 100, 300, 220]
const ELLIPSE: ScanBox = [450, 100, 670, 220]
const DIAMOND: ScanBox = [450, 340, 670, 500]
const ARROW_START: Point = [314, 160]
const ARROW_END: Point = [436, 160]
const SCRIBBLE: Point[] = [
	[100, 420],
	[140, 460],
	[180, 420],
	[220, 460],
	[260, 420],
]
const WRITING: ScanBox = [120, 300, 280, 330]

function createDrawing() {
	const raster = createPage(800, 600)
	drawStroke(raster, rectangle(RECTANGLE), BLACK)
	drawStroke(raster, ellipse(ELLIPSE), BLUE)
	drawStroke(raster, diamond(DIAMOND), BLACK)
	// An arrow that stops just short of the shapes at both ends, as hand-drawn ones do.
	drawStroke(raster, [ARROW_START, ARROW_END], BLACK)
	drawStroke(raster, [[422, 150], ARROW_END, [422, 170]], BLACK)
	drawStroke(raster, SCRIBBLE, GREEN)
	// Stand-ins for a line of handwriting: separate little marks in a row.
	for (let x = WRITING[0] + 6; x < WRITING[2] - 6; x += 16) {
		drawStroke(
			raster,
			[
				[x, WRITING[1] + 4],
				[x + 8, WRITING[3] - 4],
			],
			BLACK,
			3
		)
	}
	return raster
}

/** What a recognizer would say about the drawing: right about what, a little off about where. */
function recognize(): ScanElement[] {
	const nudge = (box: ScanBox, by: number[]): ScanBox => [
		box[0] + by[0],
		box[1] + by[1],
		box[2] + by[2],
		box[3] + by[3],
	]
	return [
		{
			kind: 'shape',
			id: 'a',
			geo: 'rectangle',
			box: nudge(RECTANGLE, [7, -6, -8, 9]),
			text: '',
			color: 'black',
			filled: false,
			dash: 'solid',
		},
		{
			kind: 'shape',
			id: 'b',
			geo: 'ellipse',
			box: nudge(ELLIPSE, [-8, 7, 6, -7]),
			text: '',
			color: 'blue',
			filled: false,
			dash: 'solid',
		},
		{
			kind: 'shape',
			id: 'c',
			geo: 'diamond',
			box: nudge(DIAMOND, [9, 8, -7, -9]),
			text: '',
			color: 'black',
			filled: false,
			dash: 'solid',
		},
		{
			kind: 'connector',
			id: 'd',
			start: [ARROW_START[0] - 9, ARROW_START[1] + 5],
			end: [ARROW_END[0] + 8, ARROW_END[1] - 6],
			via: null,
			from: 'a',
			to: 'b',
			arrowheadStart: false,
			arrowheadEnd: true,
			text: '',
			textBox: null,
			color: 'black',
			dash: 'solid',
		},
		{ kind: 'text', id: 'e', box: nudge(WRITING, [-5, -6, 7, 5]), text: 'hello', color: 'black' },
	]
}

function expectBoxNear(actual: ScanBox, expected: ScanBox, tolerance: number) {
	for (let i = 0; i < 4; i++) {
		expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(tolerance)
	}
}

describe('extractInk', () => {
	it('finds the marks and ignores uneven lighting', () => {
		const raster = createPage(800, 600)
		expect(extractInk(raster).ink.some((value) => value === 1)).toBe(false)

		drawStroke(raster, rectangle(RECTANGLE), BLACK)
		const { ink } = extractInk(raster)
		const at = (x: number, y: number) => ink[y * raster.width + x]
		// On the stroke, in the lit corner and in the dim one.
		expect(at(100, 160)).toBe(1)
		expect(at(300, 160)).toBe(1)
		// Off the stroke, inside the shape and far to the dim side of it.
		expect(at(200, 160)).toBe(0)
		expect(at(760, 560)).toBe(0)
	})
})

describe('layOutScan', () => {
	it('snaps recognized shapes onto their outlines', () => {
		const layout = layOutScan(createDrawing(), { elements: recognize(), surface: null })
		const [rectangleShape, ellipseShape, diamondShape] = layout.shapes
		expectBoxNear(rectangleShape.box, RECTANGLE, 2)
		expectBoxNear(ellipseShape.box, ELLIPSE, 2)
		expectBoxNear(diamondShape.box, DIAMOND, 2)
	})

	it('follows a connector to the real ends of its stroke', () => {
		const [connector] = layOutScan(createDrawing(), {
			elements: recognize(),
			surface: null,
		}).connectors
		expect(
			Math.hypot(connector.start[0] - ARROW_START[0], connector.start[1] - ARROW_START[1])
		).toBeLessThanOrEqual(4)
		expect(
			Math.hypot(connector.end[0] - ARROW_END[0], connector.end[1] - ARROW_END[1])
		).toBeLessThanOrEqual(4)
	})

	it('tightens a block of writing to its ink', () => {
		const [text] = layOutScan(createDrawing(), { elements: recognize(), surface: null }).texts
		expectBoxNear(text.box, [125, 303, 279, 327], 3)
	})

	it('keeps a label on its connector only when it is written on the stroke', () => {
		const elements = recognize().filter((element) => element.kind !== 'text')
		const connector = elements.find((element) => element.kind === 'connector')!

		// Written a long way below the arrow: text of its own, where it was written.
		Object.assign(connector, { text: 'hello', textBox: WRITING })
		const detached = layOutScan(createDrawing(), { elements, surface: null })
		expect(detached.connectors[0].element.text).toBe('')
		expect(detached.connectors[0].labelPosition).toBe(null)
		expect(detached.texts.map((text) => [text.id, text.text])).toEqual([['d-label', 'hello']])

		// Written across the middle of the arrow: its label.
		Object.assign(connector, { text: 'yes', textBox: [350, 150, 400, 170] })
		const attached = layOutScan(createDrawing(), { elements, surface: null })
		expect(attached.connectors[0].element.text).toBe('yes')
		expect(attached.connectors[0].labelPosition).toBeCloseTo(0.5, 1)
		expect(attached.texts).toEqual([])
	})

	it('keeps only the unrecognized ink as strokes', () => {
		const layout = layOutScan(createDrawing(), { elements: recognize(), surface: null })
		expect(layout.recognizedInk).toBeGreaterThan(0.8)
		expect(layout.strokes.length).toBeGreaterThan(0)
		for (const stroke of layout.strokes) {
			expect(stroke.color).toBe('green')
			for (const point of stroke.points) {
				expect(point.x).toBeGreaterThan(90)
				expect(point.x).toBeLessThan(270)
				expect(point.y).toBeGreaterThan(410)
				expect(point.y).toBeLessThan(470)
			}
		}
	})

	it('ignores ink outside the writing surface, and ink that crosses its edge', () => {
		const raster = createDrawing()
		const surface: ScanBox = [40, 40, 760, 560]
		// A frame around the surface, and something poking in over the frame from outside.
		drawStroke(raster, rectangle([34, 34, 766, 566]), BLACK, 8)
		drawStroke(
			raster,
			[
				[790, 300],
				[730, 300],
			],
			BLACK,
			6
		)

		const withSurface = layOutScan(raster, { elements: recognize(), surface })
		for (const stroke of withSurface.strokes) expect(stroke.color).toBe('green')
		expect(withSurface.strokes.length).toBeGreaterThan(0)

		const withoutSurface = layOutScan(raster, { elements: recognize(), surface: null })
		expect(withoutSurface.strokes.some((stroke) => stroke.color === 'black')).toBe(true)
	})

	it('traces everything as strokes when nothing is recognized', () => {
		const layout = layOutScan(createDrawing(), { elements: [], surface: null })
		expect(layout.recognizedInk).toBe(0)
		// The three outlines, the arrow, the scribble and the marks of writing.
		expect(new Set(layout.strokes.map((stroke) => stroke.group)).size).toBeGreaterThanOrEqual(6)
		const closed = layout.strokes.filter((stroke) => stroke.isClosed)
		expect(closed.length).toBe(3)
	})
})

describe('parseRecognizedElements', () => {
	it('scales positions to image pixels and fills in defaults', () => {
		const elements = parseRecognizedElements(
			[
				{ id: 'e1', kind: 'shape', geo: 'ellipse', box: [100, 200, 300, 400], text: ' Hi ' },
				{ id: 'e2', kind: 'connector', start: [0, 0], end: [1000, 1000], from: 'e1', to: null },
			],
			2000,
			1000
		)
		expect(elements).toEqual([
			{
				kind: 'shape',
				id: 'e1',
				geo: 'ellipse',
				box: [200, 200, 600, 400],
				text: 'Hi',
				color: 'black',
				filled: false,
				dash: 'solid',
			},
			{
				kind: 'connector',
				id: 'e2',
				start: [0, 0],
				end: [2000, 1000],
				via: null,
				from: 'e1',
				to: null,
				arrowheadStart: false,
				arrowheadEnd: false,
				text: '',
				textBox: null,
				color: 'black',
				dash: 'solid',
			},
		])
	})

	it('reads the writing surface, unless it is the whole image', () => {
		expect(parseRecognition({ surface: [100, 100, 900, 800], elements: [] }, 2000, 1000)).toEqual({
			surface: [200, 100, 1800, 800],
			elements: [],
		})
		expect(parseRecognition({ surface: [0, 0, 1000, 1000], elements: [] }, 2000, 1000)).toEqual({
			surface: null,
			elements: [],
		})
		expect(parseRecognition(null, 2000, 1000)).toEqual({ surface: null, elements: [] })
	})

	it('drops what it cannot use', () => {
		const elements = parseRecognizedElements(
			[
				null,
				{ id: 'a', kind: 'shape' },
				{ id: 'b', kind: 'text', box: [0, 0, 100, 100], text: '' },
				{ id: 'c', kind: 'connector', start: [0, 0] },
				{ id: 'd', kind: 'mystery', box: [0, 0, 100, 100] },
				{ id: 'e', kind: 'note', box: [10, 10, 20, 20], color: 'chartreuse' },
			],
			1000,
			1000
		)
		expect(elements).toEqual([
			{ kind: 'note', id: 'e', box: [10, 10, 20, 20], text: '', color: 'yellow' },
		])
		expect(parseRecognizedElements('nonsense', 1000, 1000)).toEqual([])
	})
})
