import { Box, b64Vecs, createShapeId, type Editor, type TLShapePartial } from 'tldraw'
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
