import { act, render } from '@testing-library/react'
import { createUserId, InstancePresenceRecordType } from '@tldraw/tlschema'
import { Profiler } from 'react'
import { vi } from 'vitest'
import { EditorProvider } from '../hooks/useEditor'
import { EditorComponentsProvider } from '../hooks/useEditorComponents'
import { Box } from '../primitives/Box'
import { TestEditor } from '../test/TestEditor'
import { LiveCollaborators } from './LiveCollaborators'

it('skips zoom renders for offscreen cursors and rescales them when visible again', () => {
	const editor = new TestEditor()
	try {
		editor.updateViewportScreenBounds(new Box(0, 0, 500, 500))
		editor.store.put([
			InstancePresenceRecordType.create({
				userId: createUserId('peer'),
				userName: 'Peer',
				currentPageId: editor.getCurrentPageId(),
				cursor: { type: 'default', x: 600, y: 50, rotation: 0 },
			}),
		])
		const onRender = vi.fn()
		const { queryByText } = render(
			<EditorProvider editor={editor}>
				<EditorComponentsProvider>
					<Profiler id="cursors" onRender={onRender}>
						<LiveCollaborators />
					</Profiler>
				</EditorComponentsProvider>
			</EditorProvider>
		)
		expect(queryByText('Peer')).toBeNull()
		onRender.mockClear()
		act(() => {
			editor.setCamera({ x: 0, y: 0, z: 2 })
		})
		expect(onRender).not.toHaveBeenCalled()

		act(() => {
			editor.setCamera({ x: -500, y: 0, z: 2 })
		})
		const cursor = queryByText('Peer')!.parentElement!
		expect(cursor.style.transform).toContain('scale(0.5)')
		act(() => {
			editor.setCamera({ x: -500, y: 0, z: 1 })
		})
		expect(cursor.style.transform).toContain('scale(1)')
	} finally {
		editor.dispose()
	}
})
