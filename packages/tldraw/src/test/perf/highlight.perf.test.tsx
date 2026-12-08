import { act } from '@testing-library/react'
import { createShapeId } from '@tldraw/editor'
import { Tldraw } from '../../lib/Tldraw'
import { createDrawSegments } from '../../lib/utils/test-helpers'
import { renderTldrawComponentWithEditor } from '../testutils/renderTldrawComponent'

// From packages/tldraw, run HIGHLIGHT_BENCH=1 pnpm test run highlight.perf --reporter=verbose
it.runIf(process.env.HIGHLIGHT_BENCH)('measures extending a mounted highlight', async () => {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} />,
		{ waitForPatterns: false }
	)
	const id = createShapeId()
	await act(async () => {
		editor.createShape({ id, type: 'highlight' })
	})

	// Encode outside the timed updates. Each edit gives both layers a fresh shape record.
	const points = Array.from({ length: 500 }, (_, x) => ({ x, y: 50 + 40 * Math.sin(x / 20) }))
	const strokes = points.map((_, i) => createDrawSegments([points.slice(0, i + 1)]))
	const paths = rendered.container.querySelectorAll(`[data-shape-id="${id}"] path`)
	expect(paths).toHaveLength(2)
	let previous = paths[0].getAttribute('d')
	const times = strokes.map((segments, i) => {
		const start = performance.now()
		act(() => {
			editor.updateShape({ id, type: 'highlight', props: { segments } })
		})
		const elapsed = performance.now() - start

		const path = paths[0].getAttribute('d')
		if (i >= 100 && (!path || path === previous || paths[1].getAttribute('d') !== path)) {
			throw Error(`Both layers must show the extended stroke at ${i + 1} points`)
		}
		previous = path
		return elapsed
	})

	// The first 100 updates warm up the editor.
	for (const start of [100, 400]) {
		const samples = times.slice(start, start + 100).sort((a, b) => a - b)
		const median = (samples[49] + samples[50]) / 2
		// eslint-disable-next-line no-console
		console.log(`${start + 1}–${start + 100} points: ${median.toFixed(3)} ms per update (median)`)
	}
})
