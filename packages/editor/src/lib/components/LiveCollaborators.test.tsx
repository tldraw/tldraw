import { act, render } from '@testing-library/react'
import { createUserId, InstancePresenceRecordType } from '@tldraw/tlschema'
import { Profiler } from 'react'
import { vi } from 'vitest'
import { EditorProvider } from '../hooks/useEditor'
import { EditorComponentsProvider } from '../hooks/useEditorComponents'
import { Box } from '../primitives/Box'
import { TestEditor } from '../test/TestEditor'
import { LiveCollaborators } from './LiveCollaborators'

let editor: TestEditor

beforeEach(() => {
	editor = new TestEditor()
	editor.updateViewportScreenBounds(new Box(0, 0, 500, 500))
})

afterEach(() => editor.dispose())

function renderCursors() {
	const peer = InstancePresenceRecordType.create({
		userId: createUserId('peer'),
		userName: 'Peer',
		currentPageId: editor.getCurrentPageId(),
		cursor: { type: 'default', x: 600, y: 50, rotation: 0 },
	})
	const onRender = vi.fn()
	const { getByText, queryByText } = render(
		<EditorProvider editor={editor}>
			<EditorComponentsProvider>
				<Profiler id="cursors" onRender={onRender}>
					<LiveCollaborators />
				</Profiler>
			</EditorComponentsProvider>
		</EditorProvider>
	)
	act(() => {
		editor.store.put([peer])
	})
	return { peer, onRender, getByText, queryByText }
}

it('only renders on camera changes when cursor visibility or visible scale changes', () => {
	const { onRender, getByText, queryByText } = renderCursors()
	expect(queryByText('Peer')).toBeNull()
	onRender.mockClear()
	act(() => {
		editor.setCamera({ x: 0, y: 0, z: 2 })
	})
	expect(onRender).not.toHaveBeenCalled()

	act(() => {
		editor.setCamera({ x: -500, y: 0, z: 2 })
	})
	expect(getByText('Peer').parentElement!.style.transform).toContain('scale(0.5)')
	act(() => {
		editor.setCamera({ x: -500, y: 0, z: 1 })
	})
	expect(getByText('Peer').parentElement!.style.transform).toContain('scale(1)')

	onRender.mockClear()
	act(() => {
		editor.setCamera({ x: -450, y: 0, z: 1 })
	})
	expect(onRender).not.toHaveBeenCalled()
})

it('shows a peer moving into view and removes them when they leave without a camera change', () => {
	const { peer, queryByText } = renderCursors()
	expect(queryByText('Peer')).toBeNull()
	act(() => {
		editor.store.put([{ ...peer, cursor: { ...peer.cursor!, x: 100 } }])
	})
	expect(queryByText('Peer')).not.toBeNull()
	act(() => {
		editor.store.remove([peer.id])
	})
	expect(queryByText('Peer')).toBeNull()
})
