import { DOMSerializer, Node } from '@tiptap/pm/model'
import { createShapeId, toRichText } from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from '../../../test/TestEditor'
import {
	getTipTapDefaultExtensions,
	renderHtmlFromRichText,
	renderPlaintextFromRichText,
} from './richText'

it('reuses HTML when a shape moves and releases it when the text changes', () => {
	const editor = new TestEditor()
	const id = createShapeId()
	const original = toRichText('original')
	const serialize = vi.spyOn(DOMSerializer.prototype, 'serializeFragment')
	try {
		editor.createShape({ id, type: 'text', props: { richText: original } })
		const html = renderHtmlFromRichText(editor, original)
		editor.updateShape({ id, type: 'text', x: 100 })
		serialize.mockClear()
		expect(renderHtmlFromRichText(editor, original)).toBe(html)
		expect(serialize).not.toHaveBeenCalled()

		const edited = toRichText('edited')
		editor.store.mergeRemoteChanges(() => {
			editor.updateShape({ id, type: 'text', props: { richText: edited } })
		})
		serialize.mockClear()
		expect(renderHtmlFromRichText(editor, original)).toBe(html)
		expect(serialize).toHaveBeenCalled()

		renderHtmlFromRichText(editor, edited)
		editor.deleteShape(id)
		serialize.mockClear()
		renderHtmlFromRichText(editor, edited)
		expect(serialize).toHaveBeenCalled()
	} finally {
		serialize.mockRestore()
		editor.dispose()
	}
})

it('drops plain text rendered between two edits in the same batch', () => {
	const editor = new TestEditor()
	const id = createShapeId()
	const intermediate = toRichText('intermediate')
	const visit = vi.spyOn(Node.prototype, 'nodesBetween')
	try {
		editor.createShape({ id, type: 'text' })
		editor.run(() => {
			editor.updateShape({ id, type: 'text', props: { richText: intermediate } })
			renderPlaintextFromRichText(editor, intermediate)
			visit.mockClear()
			expect(renderPlaintextFromRichText(editor, intermediate)).toBe('intermediate')
			expect(visit).not.toHaveBeenCalled()
			editor.updateShape({ id, type: 'text', props: { richText: toRichText('final') } })
		})
		visit.mockClear()
		expect(renderPlaintextFromRichText(editor, intermediate)).toBe('intermediate')
		expect(visit).toHaveBeenCalled()
	} finally {
		visit.mockRestore()
		editor.dispose()
	}
})

it('uses each editor’s extensions when rendering the same document', () => {
	const first = new TestEditor()
	const extensions = getTipTapDefaultExtensions().filter(
		(extension) => extension.name !== 'textDirection'
	)
	const second = new TestEditor({
		options: { text: { ...first.getTextOptions(), tipTapConfig: { extensions } } },
	})
	try {
		const text = toRichText('shared')
		expect(renderHtmlFromRichText(first, text)).toContain('dir="auto"')
		expect(renderHtmlFromRichText(second, text)).toBe('<p>shared</p>')
	} finally {
		first.dispose()
		second.dispose()
	}
})
