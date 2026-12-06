import { act } from '@testing-library/react'
import { createShapeId, toRichText } from '@tldraw/editor'
import { renderTldrawComponentWithEditor } from '../../../test/testutils/renderTldrawComponent'
import { Tldraw } from '../../Tldraw'

it('preserves label content across tool and selection changes until the text changes', async () => {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} />,
		{ waitForPatterns: false }
	)
	const id = createShapeId()
	act(() => {
		editor.createShape({ type: 'geo', id, props: { richText: toRichText('original') } })
	})
	const label = rendered.container.querySelector(`[data-shape-id="${id}"] .tl-rich-text`)!
	const paragraph = label.querySelector('p')!
	expect(paragraph.textContent).toBe('original')

	act(() => {
		editor.setCurrentTool('hand')
	})
	expect(label.querySelector('p')).toBe(paragraph)
	expect(editor.getContainer().hasAttribute('data-select-tool-active')).toBe(false)

	act(() => {
		editor.setCurrentTool('select')
		editor.select(id)
	})
	expect(label.querySelector('p')).toBe(paragraph)
	expect(editor.getContainer().hasAttribute('data-select-tool-active')).toBe(true)

	act(() => {
		editor.updateShape({ type: 'geo', id, props: { richText: toRichText('updated') } })
	})
	expect(label.textContent).toBe('updated')
})
