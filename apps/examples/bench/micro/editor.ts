import {
	Box,
	Vec,
	b64Vecs,
	createShapeId,
	kickoutOccludedShapes,
	type Editor,
	type TLShapeId,
	type TLShapePartial,
} from 'tldraw'
import type { SingleSample } from './measure'

export const shapeOperations = [
	'create shapes',
	'move shapes',
	'resize shapes',
	'delete shapes',
	'undo deletion',
	'redo deletion',
] as const

export function shapeSample(
	editor: Editor,
	size: number,
	op: (typeof shapeOperations)[number]
): SingleSample {
	const cols = Math.ceil(Math.sqrt(size))
	const shapes = Array.from({ length: size }, (_, i) => ({
		id: createShapeId('batch' + i),
		type: 'geo' as const,
		x: (i % cols) * 120,
		y: Math.floor(i / cols) * 120,
		props: { w: 100, h: 100 },
	}))
	const ids = shapes.map((s) => s.id)
	const moves = shapes.map(({ id, type, x, y }) => ({ id, type, x: x + 10, y: y + 10 }))
	const bounds = {
		x: 0,
		y: 0,
		w: 2 * (cols * 120 - 20),
		h: 2 * (Math.ceil(size / cols) * 120 - 20),
	}
	const operations = {
		'create shapes': () => editor.createShapes(shapes),
		'move shapes': () => editor.updateShapes(moves),
		'resize shapes': () => editor.run(() => editor.resizeToBounds(ids, bounds)),
		'delete shapes': () => editor.deleteShapes(ids),
		'undo deletion': () => editor.undo(),
		'redo deletion': () => editor.redo(),
	}
	return {
		operationsPerSample: 1,
		setup() {
			editor.deleteShapes([...editor.getCurrentPageShapeIds()])
			if (op !== 'create shapes') editor.createShapes(shapes)
			editor.clearHistory()
			if (op === 'undo deletion' || op === 'redo deletion') {
				editor.deleteShapes(ids)
				if (op === 'redo deletion') editor.undo()
			}
			// Resize writes per shape. Keep the board creation out of that history flush.
			if (op === 'resize shapes') editor.store._flushHistory()
			const empty = op === 'create shapes' || op === 'undo deletion'
			if (editor.getCurrentPageShapeIds().size !== (empty ? 0 : size))
				throw Error('Unexpected starting shape count')
		},
		run: operations[op],
		check() {
			const empty = op === 'delete shapes' || op === 'redo deletion'
			if (editor.getCurrentPageShapeIds().size !== (empty ? 0 : size))
				throw Error('Unexpected final shape count')
			if (empty) return
			const scale = op === 'resize shapes' ? 2 : 1
			const offset = op === 'move shapes' ? 10 : 0
			for (const initial of shapes) {
				const s = editor.getShape(initial.id)
				if (
					!s ||
					s.type !== 'geo' ||
					s.x !== initial.x * scale + offset ||
					s.y !== initial.y * scale + offset ||
					s.props.w !== 100 * scale ||
					s.props.h !== 100 * scale
				)
					throw Error('Unexpected geometry after ' + op)
			}
		},
	}
}

function scene(size: number) {
	let seed = 42
	function random() {
		seed = (seed * 9301 + 49297) % 233280
		return seed / 233280
	}
	return Array.from({ length: size }, (_, i): TLShapePartial => {
		const base = {
			id: createShapeId('scene' + i),
			x: random() * 3000,
			y: random() * 2500,
			rotation: random() * 0.4,
		}
		const w = 50 + random() * 150,
			h = 30 + random() * 120
		switch (i % 5) {
			case 0:
				return { ...base, type: 'arrow', props: { end: { x: w, y: h } } }
			case 1:
				return {
					...base,
					type: 'draw',
					props: {
						segments: [
							{
								type: 'free',
								path: b64Vecs.encodePoints(
									Array.from({ length: 6 }, () => ({ x: random() * w, y: random() * h, z: 0.5 }))
								),
							},
						],
					},
				}
			default:
				return { ...base, type: 'geo', props: { geo: i % 2 ? 'ellipse' : 'rectangle', w, h } }
		}
	})
}

export function cameraSample(editor: Editor, size: number, op: 'pan' | 'zoom'): SingleSample {
	const viewport = new Box(0, 0, 1280, 720)
	editor.updateViewportScreenBounds(viewport)
	editor.createShapes(scene(size))
	editor.clearHistory()
	if (editor.getCurrentPageShapeIds().size !== size) throw Error('Unexpected scene size')
	const path = Array.from({ length: 61 }, (_, i) => {
		const t = i / 60
		const z = op === 'pan' ? 1 : 0.4 * 4 ** t
		const cx = op === 'pan' ? 500 + 2000 * t : 1500
		const cy = op === 'pan' ? 600 + 1300 * t : 1250
		return { x: viewport.w / (2 * z) - cx, y: viewport.h / (2 * z) - cy, z }
	})
	const steps = path.slice(1)
	let initial: ReadonlySet<string>
	return {
		operationsPerSample: steps.length,
		setup() {
			editor.setCamera(path[0])
			initial = editor.getCulledShapes()
			editor.getRenderingShapes()
		},
		run() {
			for (const point of steps) {
				editor.setCamera(point)
				// Without a mounted canvas nothing else forces the lazy viewport computations.
				editor.getCulledShapes()
				editor.getRenderingShapes()
			}
		},
		check() {
			const actual = editor.getCamera(),
				end = steps[steps.length - 1]
			if (
				Math.abs(actual.x - end.x) > 0.01 ||
				Math.abs(actual.y - end.y) > 0.01 ||
				Math.abs(actual.z - end.z) > 0.001
			)
				throw Error('Camera missed the end of the path')
			const final = editor.getCulledShapes()
			if (initial.size === final.size && [...final].every((id) => initial.has(id)))
				throw Error('Visible shapes did not change')
		},
	}
}

export function snappingSample(
	editor: Editor,
	size: number,
	layout: 'row' | 'cached row' | 'grid' | 'diagonal'
): SingleSample {
	const columns = layout === 'grid' ? Math.ceil(Math.sqrt(size)) : size
	const targets = Array.from({ length: size }, (_, i) => ({
		id: createShapeId('target' + i),
		type: 'geo' as const,
		x: 30 * (1 + (i % columns)),
		y: 30 * (1 + (layout === 'diagonal' ? i : Math.floor(i / columns))),
		props: { w: 10, h: 10 },
	}))
	// Keep every target visible at the same zoom and snap threshold across board sizes.
	const extent = 30 * (columns + 1)
	editor.updateViewportScreenBounds(new Box(0, 0, extent, extent))
	editor.createShapes(targets)
	editor.clearHistory()
	if (editor.snaps.getSnappableShapes().size !== size) throw Error('Missing snap targets')

	const bounds = new Box(0, 30, 10, 10)
	const input = {
		lockedAxis: null,
		initialSelectionPageBounds: bounds,
		initialSelectionSnapPoints: bounds.cornersAndCenter.map((p, i) => ({
			id: String(i),
			x: p.x,
			y: p.y,
		})),
		dragDelta: new Vec(1, 0),
	}
	let nudge: Vec
	let offset = 0
	return {
		operationsPerSample: 1,
		setup() {
			offset = 1 - offset
			input.dragDelta.x = offset ? 1 : -1
			if (layout !== 'cached row') {
				// Invalidate the cached gaps without timing the edit itself.
				editor.run(() => editor.updateShape({ id: targets[0].id, type: 'geo', y: 30 + offset }), {
					history: 'ignore',
				})
			}
		},
		run() {
			nudge = editor.snaps.shapeBounds.snapTranslateShapes(input).nudge
		},
		check() {
			const indicators = editor.snaps.getIndicators()
			if (layout === 'diagonal') {
				if (
					nudge.x !== 0 ||
					nudge.y !== offset ||
					!indicators.length ||
					indicators.some((s) => s.type === 'gaps')
				)
					throw Error('Expected only point alignment with the first diagonal target')
				return
			}

			const firstY = layout === 'cached row' ? 30 : 30 + offset
			if (
				nudge.x !== -input.dragDelta.x ||
				nudge.y !== 0 ||
				!indicators.some(
					(s) =>
						s.type === 'gaps' &&
						s.direction === 'horizontal' &&
						s.gaps.length === columns &&
						s.gaps[0].endEdge[0].y === firstY
				)
			)
				throw Error('Expected an equal-spacing guide across the first row')
		},
	}
}

function setFixedFrameHeading(editor: Editor) {
	// jsdom has no Range.getClientRects. All frames in these scenes have the same title.
	editor.textMeasure.measureTextSpans = (text) => [{ text, box: new Box(0, 0, 48, 16) }]
}

export function createOnPage(editor: Editor, size: number): SingleSample {
	setFixedFrameHeading(editor)
	const frames = Array.from({ length: 20 }, (_, i) => ({
		id: createShapeId('frame' + i),
		type: 'frame' as const,
		x: i * 200,
		y: -200,
		props: { w: 150, h: 150 },
	}))
	editor.createShapes(frames)
	const additions = Array.from({ length: 200 }, (_, i) => ({
		id: createShapeId('added' + i),
		type: 'geo' as const,
		x: 10 + (i % 20) * 200,
		y: i < 20 ? -190 : i * 10,
	}))
	const addedIds = additions.map((s) => s.id)
	return {
		operationsPerSample: 1,
		setup() {
			editor.deleteShapes(addedIds)
			editor.clearHistory()
		},
		run() {
			editor.createShapes(additions)
		},
		check() {
			if (
				editor.getCurrentPageShapeIds().size !== size + additions.length ||
				addedIds.some(
					(id, i) => editor.getShape(id)?.parentId !== (frames[i]?.id ?? editor.getCurrentPageId())
				)
			)
				throw Error('Unexpected parents after creating shapes')
		},
	}
}

export function reparentFromFrame(editor: Editor, id: TLShapeId): SingleSample {
	setFixedFrameHeading(editor)
	const frame = createShapeId('frame')
	editor.createShape({ id: frame, type: 'frame', x: -500, props: { w: 200, h: 200 } })
	const children = [id]
	return {
		operationsPerSample: 1,
		setup() {
			editor.reparentShapes(children, frame)
			editor.getPageShapeOrder()
			editor.clearHistory()
		},
		run() {
			kickoutOccludedShapes(editor, children)
		},
		check() {
			const shape = editor.getShape(id)!
			if (shape.parentId !== editor.getCurrentPageId() || shape.x !== 0)
				throw Error('Expected the child to return to the page')
		},
	}
}
