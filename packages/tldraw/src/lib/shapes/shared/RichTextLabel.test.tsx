import { act } from '@testing-library/react'
import { createShapeId, toRichText } from '@tldraw/editor'
import { renderTldrawComponentWithEditor } from '../../../test/testutils/renderTldrawComponent'
import { Tldraw } from '../../Tldraw'

it('preserves label content across tool and selection changes until the text changes', async () => {
	const { editor, rendered } = await renderTldrawComponentWithEditor(
		(onMount) => <Tldraw hideUi onMount={onMount} />,
		{ waitForPatterns: true }
	)
	const id = createShapeId()
	act(() => {
		editor.createShape({ type: 'geo', id, props: { richText: toRichText('original') } })
	})
	const selector = `[data-shape-id="${id}"] .tl-rich-text p`
	const paragraph = await rendered.findByText('original', { selector })

	act(() => {
		editor.setCurrentTool('hand')
	})
	expect(rendered.getByText('original', { selector })).toBe(paragraph)
	expect(editor.getContainer().hasAttribute('data-select-tool-active')).toBe(false)

	act(() => {
		editor.setCurrentTool('select')
		editor.select(id)
	})
	expect(rendered.getByText('original', { selector })).toBe(paragraph)
	expect(editor.getContainer().hasAttribute('data-select-tool-active')).toBe(true)

	act(() => {
		editor.updateShape({ type: 'geo', id, props: { richText: toRichText('updated') } })
	})
	expect(rendered.getByText('updated', { selector })).toBeTruthy()
})
