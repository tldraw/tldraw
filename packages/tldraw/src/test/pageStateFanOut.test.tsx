import { act } from '@testing-library/react'
import { Editor, getComputedInstance, toRichText } from '@tldraw/editor'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

// Hover, selection and editing state all live in the page state record, so anything that reads
// it is visited on every pointer move. A shape that compares a page state id with its own
// (`getHoveredShapeId() === id`) adds a reader per shape; use `editor.isShapeHovered(id)` and
// the other keyed methods instead. This test fails when the reader count grows with the board.

function effectsReachedFromPageState(editor: Editor) {
	const root = getComputedInstance(editor, 'getCurrentPageState')
	const seen = new Set<unknown>()
	const effects: string[] = []
	const stack = [root]
	while (stack.length) {
		;(stack.pop() as any).children.visit((child: any) => {
			if (seen.has(child)) return
			seen.add(child)
			if (child.__isEffectScheduler) effects.push(child.name)
			else stack.push(child)
		})
	}
	return effects
}

async function mountBoard(cells: number) {
	const { editor } = await renderTldrawComponentWithEditor(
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
	return editor
}

it('page state readers do not grow with the number of shapes', async () => {
	const small = effectsReachedFromPageState(await mountBoard(2))
	const large = effectsReachedFromPageState(await mountBoard(12))
	const extra = large.filter((name, i) => name !== small[i])
	expect({ small: small.length, large: large.length, firstExtra: extra.slice(0, 5) }).toEqual({
		small: small.length,
		large: small.length,
		firstExtra: [],
	})
})
