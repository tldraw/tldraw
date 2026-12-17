import {
	CanvasComments,
	CanvasCommentsSidebar,
	commentToolOverrides,
	commentTools,
	toggleCommentsSidebar,
	useCommentsSidebarOpen,
} from '@tldraw/commenting'
import { useEffect, useState } from 'react'
import {
	Editor,
	EditorProvider,
	TLComponents,
	Tldraw,
	TldrawUiButton,
	TldrawUiButtonLabel,
	commentSchemaRecords,
	defaultBindingUtils,
	defaultShapeUtils,
	useEditor,
	useLocalStore,
} from 'tldraw'
import { loadBoardFromRepo, saveBoardToRepo } from './bridge/board-file'
import { startCommentBridge } from './bridge/comment-bridge'
import { ScreenShapeUtil, createScreen } from './canvas/screen-shape'
import { commenting } from './people'
import { InspectorPanel } from './ui/inspector-panel'
import { LibraryPanel, SCREEN_DRAG_TYPE } from './ui/library-panel'

const shapeUtils = [ScreenShapeUtil]

// useLocalStore reloads whenever its options object changes, so it must be a stable reference.
const storeOptions = {
	persistenceKey: 'tldraw-prototype',
	shapeUtils: [...defaultShapeUtils, ...shapeUtils],
	bindingUtils: defaultBindingUtils,
	records: commentSchemaRecords,
}

function TopRight() {
	const editor = useEditor()
	const sidebarOpen = useCommentsSidebarOpen()
	const [status, setStatus] = useState<string | null>(null)

	return (
		<div className="top-right">
			{import.meta.env.DEV && (
				<TldrawUiButton
					type="normal"
					onClick={async () => {
						setStatus('Saving…')
						try {
							await saveBoardToRepo(editor)
							setStatus('Saved to boards/main.tldr')
						} catch (error) {
							setStatus(String(error))
						}
						setTimeout(() => setStatus(null), 2500)
					}}
				>
					<TldrawUiButtonLabel>{status ?? 'Save to repo'}</TldrawUiButtonLabel>
				</TldrawUiButton>
			)}
			<TldrawUiButton type="normal" onClick={() => toggleCommentsSidebar(editor)}>
				<TldrawUiButtonLabel>{sidebarOpen ? 'Hide comments' : 'Comments'}</TldrawUiButtonLabel>
			</TldrawUiButton>
		</div>
	)
}

const components: TLComponents = {
	InFrontOfTheCanvas: () => (
		<>
			<CanvasComments {...commenting} />
			<CanvasCommentsSidebar {...commenting} />
		</>
	),
	SharePanel: TopRight,
}

function seed(editor: Editor) {
	if (editor.getCurrentPageShapeIds().size > 0) return
	createScreen(editor, 'sign-in', { x: 0, y: 0 })
	createScreen(editor, 'dashboard', { x: 1600, y: 0 })
	createScreen(editor, 'onboarding', { x: 2700, y: 0 })
	editor.selectNone()
	editor.zoomToFit()
}

export default function App() {
	const [editor, setEditor] = useState<Editor | null>(null)
	const store = useLocalStore(storeOptions)

	useEffect(() => {
		if (!editor) return
		let cancelled = false
		loadBoardFromRepo(editor).then((loaded) => {
			if (!loaded && !cancelled) seed(editor)
		})
		const stopBridge = startCommentBridge(editor)
		return () => {
			cancelled = true
			stopBridge()
		}
	}, [editor])

	return (
		<div className="layout">
			{editor && (
				<EditorProvider editor={editor}>
					<LibraryPanel />
				</EditorProvider>
			)}
			<div
				className="layout__canvas"
				onDragOver={(event) => {
					if (event.dataTransfer.types.includes(SCREEN_DRAG_TYPE)) event.preventDefault()
				}}
				onDrop={(event) => {
					const screenId = event.dataTransfer.getData(SCREEN_DRAG_TYPE)
					if (!editor || !screenId) return
					event.preventDefault()
					createScreen(
						editor,
						screenId,
						editor.screenToPage({ x: event.clientX, y: event.clientY })
					)
				}}
			>
				<Tldraw
					store={store}
					shapeUtils={shapeUtils}
					tools={commentTools}
					overrides={[commentToolOverrides]}
					components={components}
					onMount={setEditor}
				/>
			</div>
			{editor && (
				<EditorProvider editor={editor}>
					<InspectorPanel />
				</EditorProvider>
			)}
		</div>
	)
}
