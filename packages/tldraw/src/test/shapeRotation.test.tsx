import { act } from '@testing-library/react'
import { createShapeId } from '@tldraw/editor'
import { vi } from 'vitest'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

it.each(['bookmark', 'embed'] as const)(
	'renders a %s again only when its parent rotates',
	async (type) => {
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => <Tldraw hideUi onMount={onMount} />,
			{ waitForPatterns: false }
		)
		// A shape renders after the reactive update that asks it to, not inside the act that made the
		// change: wait for it, or "not rendered" holds only because the render hasn't run yet, and the
		// first render of a new shape lands after the spy starts.
		const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))
		const id = createShapeId()
		act(() => {
			editor.createShape({ id, type: 'frame' })
			editor.createShape({ type, parentId: id })
		})
		await settle()

		const render = vi.spyOn(editor.getShapeUtil(type), 'component')
		try {
			act(() => {
				editor.updateShape({ id, type: 'frame', x: 50 })
			})
			await settle()
			expect(render).not.toHaveBeenCalled()

			act(() => {
				editor.updateShape({ id, type: 'frame', rotation: 1 })
			})
			await settle()
			expect(render).toHaveBeenCalled()
		} finally {
			render.mockRestore()
		}
	}
)
