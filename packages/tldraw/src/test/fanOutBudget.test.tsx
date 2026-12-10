import { act } from '@testing-library/react'
import { Editor, TLShapeId, toRichText } from '@tldraw/editor'
import { addFlushObserver } from '@tldraw/state'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

// Every effect downstream of a changed signal is visited and checked on each change, even when
// equality cutoff stops it re-running, so an effect per shape on a shared signal makes a hover
// cost grow with the board. This test counts the effects each operation visits and fails when
// the count grows with the number of shapes or passes its budget. To fix a failure, find the
// per-shape readers it names: compare per shape with `editor.isShapeHovered(id)` and the other
// keyed methods rather than `getHoveredShapeId() === id`, and read store queries once, not per
// shape.

function visitedDuring(fn: () => void) {
	const visited = new Map<string, number>()
	const stop = addFlushObserver((_atoms, effects) => {
		for (const effect of effects) {
			const name = effect.name.replace(/shape:[\w-]+/g, 'shape:*')
			visited.set(name, (visited.get(name) ?? 0) + 1)
		}
	})
	try {
		act(fn)
	} finally {
		stop()
	}
	return visited
}

const total = (visited: Map<string, number>) => [...visited.values()].reduce((a, b) => a + b, 0)
const describeVisited = (visited: Map<string, number>) =>
	[...visited]
		.sort((a, b) => b[1] - a[1])
		.map(([name, count]) => `${count} × ${name}`)
		.join('\n')

async function mountBoard(cells: number) {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} />,
		{ waitForPatterns: true }
	)
	act(() => {
		for (let c = 0; c < cells; c++) {
			const x = c * 400
			editor.createShapes([
				{ type: 'geo', x, y: 0, props: { richText: toRichText('geo ' + c) } },
				{ type: 'note', x, y: 200, props: { richText: toRichText('note ' + c) } },
				{ type: 'text', x, y: 400, props: { richText: toRichText('text ' + c) } },
				{ type: 'arrow', x, y: 600, props: { end: { x: 100, y: 0 }, richText: toRichText('a') } },
				{ type: 'frame', x, y: 800, props: { w: 200, h: 100 } },
				{ type: 'image', x, y: 1000, props: { w: 100, h: 100 } },
			])
			const pair = [
				{ type: 'geo' as const, x, y: 1200 },
				{ type: 'geo' as const, x: x + 150, y: 1200 },
			]
			editor.createShapes(pair)
			const ids = editor
				.getCurrentPageShapesSorted()
				.slice(-2)
				.map((s) => s.id)
			editor.groupShapes(ids, { select: false })
		}
		editor.selectNone()
		editor.zoomToFit()
	})
	return { editor, rendered }
}

// Today these visit 12–14 effects. Raise the budget only with a reason.
const BUDGET = 40

interface Operation {
	setUp(editor: Editor, geos: TLShapeId[]): () => void
	// Why this operation still grows with the board. The test is expected to fail until that's
	// fixed, and then fails until this is removed.
	knownGrowth?: string
}

const operations: Record<string, Operation> = {
	'change the hovered shape': {
		setUp(editor, [a, b]) {
			editor.setHoveredShape(a)
			return () => editor.setHoveredShape(b)
		},
	},
	'select a shape': {
		setUp:
			(editor, [a]) =>
			() =>
				editor.select(a),
	},
	'start editing a shape': {
		setUp(editor, [a]) {
			editor.select(a)
			return () => editor.setEditingShape(a)
		},
	},
	'mark a shape for erasing': {
		setUp:
			(editor, [a]) =>
			() =>
				editor.setErasingShapes([a]),
	},
	'stop editing a shape': {
		setUp(editor, [a]) {
			editor.select(a)
			editor.setEditingShape(a)
			return () => editor.setEditingShape(null)
		},
		knownGrowth:
			"each RichTextLabel's isDragging reactor and each FrameLabelInput read the whole instance state, and the shape write reaches every shape's zoom threshold reader",
	},
	'pan the camera': {
		setUp: (editor) => () => {
			const { x, y, z } = editor.getCamera()
			editor.setCamera({ x: x + 10, y, z })
		},
		knownGrowth: 'every shape reads the efficient zoom level and its own transform',
	},
	'zoom the camera': {
		setUp: (editor) => () => editor.zoomIn(),
		knownGrowth: 'every shape reads the efficient zoom level and its own transform',
	},
}

async function measure(cells: number, operation: Operation) {
	const { editor, rendered } = await mountBoard(cells)
	const geos = editor
		.getCurrentPageShapes()
		.filter((s) => s.type === 'geo' && s.parentId === editor.getCurrentPageId())
		.map((s) => s.id)
	let run!: () => void
	act(() => {
		run = operation.setUp(editor, geos)
	})
	try {
		return visitedDuring(run)
	} finally {
		// Unmounting stops the text editor's DOM flush timer, which throws in jsdom if it fires.
		act(() => rendered.unmount())
	}
}

for (const [name, operation] of Object.entries(operations)) {
	const test = operation.knownGrowth ? it.fails : it
	test(`${name}: visited effects stay within budget and don't grow with the board`, async () => {
		const small = await measure(2, operation)
		const large = await measure(12, operation)
		// Name the effects that scale with the board when this fails.
		expect(total(large), describeVisited(large)).toBe(total(small))
		expect(total(large), describeVisited(large)).toBeLessThanOrEqual(BUDGET)
	})
}
