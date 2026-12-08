import { act } from '@testing-library/react'
import { Box, Vec } from '@tldraw/editor'
import { createElement } from 'react'
import { Tldraw } from '../lib/Tldraw'
import { renderTldrawComponentWithEditor } from './testutils/renderTldrawComponent'

it.each([0, 300])(
	'preserves the page point through a comma click at viewport offset %i',
	async (x) => {
		const { editor } = await renderTldrawComponentWithEditor(
			(onMount) => createElement(Tldraw, { hideUi: true, onMount }),
			{ waitForPatterns: false }
		)
		await act(async () => {
			editor.focus()
			editor.updateViewportScreenBounds(new Box(x, 0, 800, 600))
			editor.dispatch({
				type: 'pointer',
				name: 'pointer_move',
				target: 'canvas',
				point: new Vec(x + 200, 200),
				pointerId: 1,
				button: 0,
				isPen: false,
				shiftKey: false,
				ctrlKey: false,
				altKey: false,
				metaKey: false,
				accelKey: false,
			})
			editor.emit('tick', 16)
		})
		const before = editor.inputs.getCurrentPagePoint().clone()
		expect(before).toMatchObject({ x: 200, y: 200 })
		for (const type of ['keydown', 'keyup']) {
			await act(async () => {
				document.body.dispatchEvent(
					new KeyboardEvent(type, { key: ',', code: 'Comma', bubbles: true })
				)
			})
			expect(editor.inputs.keys.has('Comma')).toBe(type === 'keydown')
			expect(editor.inputs.getCurrentPagePoint()).toMatchObject({ x: before.x, y: before.y })
		}
	}
)
