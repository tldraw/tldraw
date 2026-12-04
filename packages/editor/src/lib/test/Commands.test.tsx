import { act, render } from '@testing-library/react'
import { createTLStore, type Editor } from '@tldraw/core'
import { PageRecordType } from '@tldraw/tlschema'
import { TldrawEditor } from '../TldrawEditor'

// Commands and their key bindings work in an editor with no tldraw UI: the keyboard shortcuts
// plugin is one of the default plugins, not part of the UI.
describe('commands without the tldraw UI', () => {
	async function renderEditor() {
		let editor!: Editor
		const store = createTLStore({ shapeUtils: [], bindingUtils: [] })
		await act(async () => {
			render(<TldrawEditor store={store} onMount={(e) => void (editor = e)} />)
		})
		act(() => editor.updateInstanceState({ isFocused: true }))
		return editor
	}

	function press(init: KeyboardEventInit) {
		act(() => {
			document.body.dispatchEvent(
				new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
			)
		})
	}

	it('undoes and redoes from the keyboard', async () => {
		const editor = await renderEditor()
		const pageId = PageRecordType.createId('second')
		act(() => {
			editor.markHistoryStoppingPoint()
			editor.createPage({ id: pageId, name: 'Second' })
		})
		expect(editor.getPage(pageId)).toBeDefined()

		press({ key: 'z', code: 'KeyZ', ctrlKey: true })
		expect(editor.getPage(pageId)).toBeUndefined()

		press({ key: 'z', code: 'KeyZ', ctrlKey: true, shiftKey: true })
		expect(editor.getPage(pageId)).toBeDefined()
	})
})
