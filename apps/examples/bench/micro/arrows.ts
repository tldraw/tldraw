import { createShapeId, getArrowInfo, react, type Editor, type TLShapeId } from 'tldraw'
import { createBatch } from './measure'

export function connectPairs(editor: Editor, pairs: [TLShapeId, TLShapeId][]) {
	const arrows = pairs.map((_, i) => createShapeId('arrow' + i))
	editor.createShapes(arrows.map((id) => ({ id, type: 'arrow' })))
	editor.createBindings(
		pairs.flatMap(([start, end], i) =>
			(['start', 'end'] as const).map((terminal) => ({
				type: 'arrow' as const,
				fromId: arrows[i],
				toId: terminal === 'start' ? start : end,
				props: { terminal, isExact: true, isPrecise: true, normalizedAnchor: { x: 0.5, y: 0.5 } },
			}))
		)
	)
	editor.clearHistory()
	return arrows
}

function moveBoundShape(editor: Editor, id: TLShapeId, arrows: TLShapeId[], expectedCount: number) {
	const ends = new Map(
		editor.getBindingsToShape(id, 'arrow').map((b) => [b.fromId, b.props.terminal])
	)
	if (ends.size !== expectedCount) throw Error('Unexpected number of bound arrows')

	// Keep every arrow observed as it would be on a mounted canvas. Scanning the graph
	// after each move would hide whether invalidation actually reached the other arrows.
	let sum = 0
	for (const arrow of arrows) {
		const terminal = ends.get(arrow)
		let previous = 0
		editor.disposables.add(
			react('observe arrow', () => {
				const info = getArrowInfo(editor, arrow)
				if (!info) throw Error('Missing arrow geometry')
				if (!terminal) return
				const x = info[terminal].handle.x
				sum += x - previous
				previous = x
			})
		)
	}

	const moves = [10, 0].map((x) => ({ id, type: 'geo' as const, x }))
	return createBatch([60 * ends.size, 50 * ends.size], (i) => {
		editor.updateShape(moves[i])
		return sum
	})
}

export function moveHub(editor: Editor, spokes: number, graph: 'star' | 'two rings') {
	const hub = createShapeId('hub')
	const props = { w: 100, h: 100 }
	editor.createShape({ id: hub, type: 'geo', props })
	function ring(name: string, radius: number) {
		const shapes = Array.from({ length: spokes }, (_, i) => {
			const angle = (2 * Math.PI * i) / spokes
			return {
				id: createShapeId(name + i),
				type: 'geo' as const,
				x: Math.round(radius * Math.cos(angle)),
				y: Math.round(radius * Math.sin(angle)),
				props,
			}
		})
		editor.createShapes(shapes)
		return shapes.map((s) => s.id)
	}
	const radius = Math.max(400, spokes * 25)
	const inner = ring('inner', radius)
	const pairs: [TLShapeId, TLShapeId][] = inner.map((id) => [hub, id])
	if (graph === 'two rings') {
		const outer = ring('outer', radius * 2)
		for (let i = 0; i < spokes; i++) {
			const next = (i + 1) % spokes
			pairs.push([inner[i], inner[next]], [inner[i], outer[i]], [outer[i], outer[next]])
		}
	}
	return moveBoundShape(editor, hub, connectPairs(editor, pairs), spokes)
}

export function moveInRing(editor: Editor, size: number) {
	const nodes = Array.from({ length: size / 2 }, (_, i) => createShapeId('node' + i))
	editor.createShapes(
		nodes.map((id, i) => ({
			id,
			type: 'geo',
			x: (i % 10) * 200,
			y: Math.floor(i / 10) * 200,
			props: { w: 100, h: 100 },
		}))
	)
	// Connect each node to the next two in a ring. The network grows while the
	// moved shape always has two incoming and two outgoing arrows.
	const arrows = connectPairs(
		editor,
		nodes.flatMap((id, i) =>
			[1, 2].map((step): [TLShapeId, TLShapeId] => [id, nodes[(i + step) % nodes.length]])
		)
	)
	return moveBoundShape(editor, nodes[0], arrows, 4)
}

export function stackPairs(editor: Editor, size: number) {
	const boxes = Array.from({ length: 2 * size }, (_, i) => createShapeId('box' + i))
	editor.createShapes(
		boxes.map((id, i) => ({
			id,
			type: 'geo',
			x: i * 200,
			props: { w: 100, h: 100 },
		}))
	)
	const arrows = connectPairs(
		editor,
		Array.from({ length: size }, (_, i) => [boxes[2 * i], boxes[2 * i + 1]])
	)
	const ids = [...arrows, ...boxes]
	// Translating an arrow without either endpoint selected can detach its bindings.
	editor.setSelectedShapes(ids)
	// Each bound pair spans 300 units. Alternate gaps so every stack moves the pairs.
	return createBatch([310 * (size - 1), 320 * (size - 1)], (i) => {
		editor.stackShapes(ids, 'horizontal', i ? 20 : 10)
		return editor.getShape(boxes[boxes.length - 2])!.x
	})
}
