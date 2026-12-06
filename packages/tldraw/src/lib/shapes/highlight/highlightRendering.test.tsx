import { act } from '@testing-library/react'
import { createShapeId } from '@tldraw/editor'
import { renderTldrawComponentWithEditor } from '../../../test/testutils/renderTldrawComponent'
import { Tldraw } from '../../Tldraw'
import { createDrawSegments } from '../../utils/test-helpers'
import * as svg from '../shared/freehand/svg'

async function renderHighlight() {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} />,
		{ waitForPatterns: false }
	)
	const id = createShapeId()
	const points = [
		{ x: 0, y: 0 },
		{ x: 100, y: 50 },
	]
	await act(async () => {
		editor.createShape({ id, type: 'highlight', props: { segments: createDrawSegments([points]) } })
	})

	function layers() {
		const paths = rendered.container.querySelectorAll(`[data-shape-id="${id}"] path`)
		expect(paths).toHaveLength(2)
		return Array.from(paths)
	}

	return { editor, id, points, layers }
}

it('extends both highlight layers and preserves their different opacities', async () => {
	const { editor, id, points, layers } = await renderHighlight()
	const before = layers()[0].getAttribute('d')
	expect(before).toBeTruthy()

	const segments = createDrawSegments([[...points, { x: 200, y: 0 }]])
	await act(async () => {
		editor.updateShape({ id, type: 'highlight', props: { segments } })
	})

	const paths = layers()
	const after = paths[0].getAttribute('d')
	expect(after).toBeTruthy()
	expect(after).not.toBe(before)
	expect(paths[1].getAttribute('d')).toBe(after)
	expect(paths.map((p) => p.getAttribute('opacity')).sort()).toEqual(['0.35', '0.82'])
})

it('updates both stroke widths when the theme changes without editing the shape', async () => {
	const { editor, layers } = await renderHighlight()
	const width = Number(layers()[0].getAttribute('stroke-width'))
	expect(width).toBeGreaterThan(0)

	const theme = editor.getCurrentTheme()
	await act(async () => {
		editor.updateTheme({ ...theme, fontSize: theme.fontSize * 2 })
	})

	for (const path of layers()) {
		expect(Number(path.getAttribute('stroke-width'))).toBeCloseTo(width * 2)
	}
})

it('shares the current path across layers and rebuilds the previous revision on undo', async () => {
	const { editor, id, points, layers } = await renderHighlight()
	const original = layers()[0].getAttribute('d')
	editor.markHistoryStoppingPoint()
	const buildPath = vi.spyOn(svg, 'getSvgPathFromStrokePoints')
	try {
		await act(async () => {
			const segments = createDrawSegments([[...points, { x: 200, y: 0 }]])
			editor.updateShape({ id, type: 'highlight', props: { segments } })
		})
		expect(buildPath).toHaveBeenCalledTimes(1)

		await act(async () => {
			editor.undo()
		})
		expect(buildPath).toHaveBeenCalledTimes(2)
		expect(layers().map((path) => path.getAttribute('d'))).toEqual([original, original])
	} finally {
		buildPath.mockRestore()
	}
})
