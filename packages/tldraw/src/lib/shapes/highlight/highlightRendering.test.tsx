import { act } from '@testing-library/react'
import { createShapeId } from '@tldraw/editor'
import { vi } from 'vitest'
import { renderTldrawComponentWithEditor } from '../../../test/testutils/renderTldrawComponent'
import { Tldraw } from '../../Tldraw'
import { createDrawSegments } from '../../utils/test-helpers'
import { getSvgPathFromStrokePoints } from '../shared/freehand/svg'

vi.mock('../shared/freehand/svg', { spy: true })

it('builds one path for both layers when a highlight grows', async () => {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} />,
		{ waitForPatterns: false }
	)
	const id = createShapeId()
	act(() => {
		editor.createShape({ type: 'highlight', id })
	})

	vi.mocked(getSvgPathFromStrokePoints).mockClear()
	const segments = createDrawSegments([
		[
			{ x: 0, y: 0 },
			{ x: 100, y: 50 },
		],
	])
	act(() => {
		editor.updateShape({ id, type: 'highlight', props: { segments } })
	})
	expect(getSvgPathFromStrokePoints).toHaveBeenCalledTimes(1)
	const paths = rendered.container.querySelectorAll(`[data-shape-id="${id}"] path`)
	expect(paths).toHaveLength(2)
	expect(paths[0].getAttribute('d')).toBe(paths[1].getAttribute('d'))
})
