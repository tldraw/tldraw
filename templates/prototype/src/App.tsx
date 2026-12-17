import {
	CanvasComments,
	CanvasCommentsSidebar,
	commentToolOverrides,
	commentTools,
} from '@tldraw/commenting'
import { useEffect, useState } from 'react'
import {
	Editor,
	EditorProvider,
	TLComponents,
	DefaultFontStyle,
	Tldraw,
	commentSchemaRecords,
	defaultBindingUtils,
	defaultShapeUtils,
	useLocalStore,
} from 'tldraw'
import { loadBoardFromRepo } from './bridge/board-file'
import { startCommentBridge } from './bridge/comment-bridge'
import { DotBackground } from './canvas/dot-background'
import { ScreenShapeUtil, createScreen } from './canvas/screen-shape'
import { commenting } from './people'
import { getScreen } from './screens/registry'
import { InspectorPanel } from './ui/inspector-panel'
import { LibraryPanel, SCREEN_DRAG_TYPE, nextFreeSpot } from './ui/library-panel'
import { ToolBar, toolBarOverrides } from './ui/tool-bar'
import { TopBar } from './ui/top-bar'

const shapeUtils = [ScreenShapeUtil]

// useLocalStore reloads whenever its options object changes, so it must be a stable reference.
const storeOptions = {
	persistenceKey: 'tldraw-prototype',
	shapeUtils: [...defaultShapeUtils, ...shapeUtils],
	bindingUtils: defaultBindingUtils,
	records: commentSchemaRecords,
}

const components: TLComponents = {
	InFrontOfTheCanvas: () => (
		<>
			<CanvasComments {...commenting} />
			<CanvasCommentsSidebar {...commenting} />
		</>
	),
	Background: DotBackground,
	Toolbar: ToolBar,
	MenuPanel: null,
	MainMenu: null,
	PageMenu: null,
	ActionsMenu: null,
	QuickActions: null,
	StylePanel: null,
	HelpMenu: null,
	ZoomMenu: null,
	NavigationPanel: null,
	Minimap: null,
	DebugPanel: null,
	DebugMenu: null,
	SharePanel: null,
	HelperButtons: null,
}

function seed(editor: Editor) {
	if (editor.getCurrentPageShapeIds().size > 0) return
	createScreen(editor, 'sign-in', { x: 0, y: 0 })
	for (const screenId of ['dashboard', 'onboarding']) {
		const device = getScreen(screenId)?.device ?? 'desktop'
		createScreen(editor, screenId, nextFreeSpot(editor, device), device)
	}
	editor.selectNone()
	editor.zoomToFit()
}

export default function App() {
	const [editor, setEditor] = useState<Editor | null>(null)
	const store = useLocalStore(storeOptions)

	useEffect(() => {
		if (!editor) return
		editor.setStyleForNextShapes(DefaultFontStyle, 'sans')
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
					<TopBar />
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
					overrides={[commentToolOverrides, toolBarOverrides]}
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
