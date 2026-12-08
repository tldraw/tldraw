import { b64Vecs, createShapeId, type Editor, type Geometry2d, type TLDrawShape } from 'tldraw'
import type { SingleSample } from './measure'

function points(count: number, isPen: boolean, phase: number) {
	return Array.from({ length: count }, (_, i) => ({
		x: i * 2,
		y: 30 * Math.sin(i / 8 + phase),
		z: isPen ? 0.5 + 0.4 * Math.sin(i / 12) : 0.5,
	}))
}

export function createStrokes(editor: Editor, size: number, input: 'mouse' | 'pen') {
	const isPen = input === 'pen'
	const strokes = Array.from({ length: size }, (_, i) => ({
		id: createShapeId('stroke' + i),
		type: 'draw' as const,
		x: (i % 20) * 220,
		y: Math.floor(i / 20) * 100,
		props: {
			isPen,
			isComplete: true,
			segments: [
				{
					type: 'free' as const,
					path: b64Vecs.encodePoints(points(isPen ? 500 : 96, isPen, i / 10)),
				},
			],
		},
	}))
	editor.createShapes(strokes)
	editor.clearHistory()
	return strokes.map(({ id }) => id)
}

export function strokeHits(
	editor: Editor,
	size: number,
	input: 'mouse' | 'pen',
	pass: 'first' | 'repeat'
): SingleSample {
	const shapes = createStrokes(editor, size, input).map((id) => editor.getShape<TLDrawShape>(id)!)
	const util = editor.getShapeUtil('draw')
	let geometries: Geometry2d[]
	let hits = 0
	function query() {
		hits = 0
		for (const geometry of geometries) {
			const vertices = geometry.vertices
			if (geometry.hitTestPoint(vertices[vertices.length >> 1], 1)) hits++
		}
	}
	return {
		operationsPerSample: 1,
		setup() {
			// A cached editor geometry would turn every first pass after calibration into a repeat.
			geometries = shapes.map((shape) => util.getGeometry(shape))
			if (pass === 'repeat') query()
		},
		run: query,
		check() {
			if (hits !== size) throw Error('Expected a hit on every stroke')
		},
	}
}

export function rotatedBounds(editor: Editor, size: number): SingleSample {
	const ids = createStrokes(editor, size, 'mouse')
	const rotations = [0.3, 0.9].map((rotation) =>
		ids.map((id) => ({ id, type: 'draw' as const, rotation }))
	)
	const expected = rotations.map((changes) => {
		editor.updateShapes(changes)
		return ids.reduce((sum, id) => sum + editor.getShapePageBounds(id)!.w, 0)
	})
	let index = 1
	let width = 0
	return {
		operationsPerSample: 1,
		setup() {
			index = 1 - index
			editor.updateShapes(rotations[index])
			editor.clearHistory()
		},
		run() {
			width = 0
			for (const id of ids) width += editor.getShapePageBounds(id)!.w
		},
		check() {
			if (width !== expected[index] || expected[0] === expected[1])
				throw Error('Stale stroke bounds')
		},
	}
}

export function resizeStrokes(editor: Editor, size: number): SingleSample {
	const ids = createStrokes(editor, size, 'mouse')
	editor.setSelectedShapes(ids)
	const original = editor.getSelectionPageBounds()!
	const target = { x: original.x, y: original.y, w: original.w * 2, h: original.h * 2 }
	const shapes = ids.map((id) => editor.getShape<TLDrawShape>(id)!)
	let width = 0
	return {
		operationsPerSample: 1,
		setup() {
			editor.updateShapes(shapes)
			editor.clearHistory()
			editor.getSelectionPageBounds()
		},
		run() {
			editor.run(() => editor.resizeToBounds(ids, target))
			width = editor.getSelectionPageBounds()!.w
		},
		check() {
			if (
				Math.abs(width - target.w) > target.w * 0.01 ||
				ids.some((id) => {
					const { scaleX, scaleY } = editor.getShape<TLDrawShape>(id)!.props
					return scaleX !== 2 || scaleY !== 2
				})
			)
				throw Error('Expected all strokes to resize')
		},
	}
}
