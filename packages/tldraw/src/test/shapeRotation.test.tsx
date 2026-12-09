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
		const id = createShapeId()
		act(() => {
			editor.createShape({ id, type: 'frame' })
			editor.createShape({ type, parentId: id })
		})

		const render = vi.spyOn(editor.getShapeUtil(type), 'component')
		try {
			act(() => {
				editor.updateShape({ id, type: 'frame', x: 50 })
			})
			expect(render).not.toHaveBeenCalled()

			act(() => {
				editor.updateShape({ id, type: 'frame', rotation: 1 })
			})
			expect(render).toHaveBeenCalled()
		} finally {
			render.mockRestore()
		}
	}
)
