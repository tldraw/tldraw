import {
	CanvasComments,
	CanvasCommentsSidebar,
	CommentingContext,
	commentToolOverrides,
	commentTools,
	toggleCommentsSidebar,
	useCommentsSidebarOpen,
} from '@tldraw/commenting'
import '@tldraw/commenting/commenting.css'
import { useEffect, useMemo, useState } from 'react'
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
	useValue,
} from 'tldraw'
import { DEFAULT_BRAND_ID, getBrandKit } from './brand/brand-kits'
import { brandToTheme, syncBrandTheme } from './brand/brand-theme'
import { generateFromPrompt } from './generate/generate'
import { PEOPLE, currentUserId, resolveAuthor } from './people'
import { registerClientGuard, setPageShared } from './review/client-view'
import { Header } from './ui/header'
import { Inspector } from './ui/inspector'
import { ReviewBadges } from './ui/review-badges'

function useCommentingContext(): CommentingContext {
	const userId = useValue('user', () => currentUserId.get(), [])
	return useMemo(
		() => ({
			currentUserId: userId,
			resolveAuthor,
			getMentionSuggestions: (query: string) =>
				Object.entries(PEOPLE)
					.filter(([, p]) => p.name.toLowerCase().includes(query.toLowerCase()))
					.map(([id, p]) => ({ id, name: p.name, color: p.color })),
		}),
		[userId]
	)
}

function Comments() {
	const commenting = useCommentingContext()
	return (
		<>
			<CanvasComments {...commenting} />
			<CanvasCommentsSidebar {...commenting} />
		</>
	)
}

function CommentsToggle() {
	const editor = useEditor()
	const open = useCommentsSidebarOpen()
	return (
		<div className="comments-toggle">
			<TldrawUiButton type="normal" onClick={() => toggleCommentsSidebar(editor)}>
				<TldrawUiButtonLabel>{open ? 'Hide comments' : 'Comments'}</TldrawUiButtonLabel>
			</TldrawUiButton>
		</div>
	)
}

function InFrontOfTheCanvas() {
	return (
		<>
			<ReviewBadges />
			<Comments />
		</>
	)
}

const components: TLComponents = {
	InFrontOfTheCanvas,
	SharePanel: CommentsToggle,
}

const themes = { brand: brandToTheme(getBrandKit(DEFAULT_BRAND_ID)) }

async function seed(editor: Editor) {
	const page = editor.getCurrentPage()
	// The page's brand is set synchronously, so a second mount (React strict mode) sees it and stops.
	if (page.meta.brandId || editor.getCurrentPageShapeIds().size > 0) return
	editor.updatePage({ id: page.id, name: 'Spring campaign', meta: { brandId: DEFAULT_BRAND_ID } })
	setPageShared(editor, page.id, true)
	await generateFromPrompt(
		editor,
		'Hero shot of a family meal, overhead, warm evening light',
		4,
		'maya'
	)
}

export default function App() {
	const [editor, setEditor] = useState<Editor | null>(null)
	const userId = useValue('user', () => currentUserId.get(), [])
	const isClient = PEOPLE[userId]?.role === 'client'

	const store = useLocalStore({
		persistenceKey: 'tldraw-creative',
		shapeUtils: defaultShapeUtils,
		bindingUtils: defaultBindingUtils,
		records: commentSchemaRecords,
		themes,
	})

	useEffect(() => {
		if (!editor) return
		editor.setCurrentTool('select')
	}, [editor, isClient])

	return (
		<div className="app">
			{editor && (
				<EditorProvider editor={editor}>
					<Header />
				</EditorProvider>
			)}
			<div className="app__body">
				<div className="app__canvas">
					<Tldraw
						store={store}
						themes={themes}
						tools={commentTools}
						overrides={[commentToolOverrides]}
						components={components}
						onMount={(editor) => {
							setEditor(editor)
							const disposers = [syncBrandTheme(editor), registerClientGuard(editor)]
							seed(editor)
							return () => disposers.forEach((dispose) => dispose())
						}}
					/>
				</div>
				{editor && (
					<EditorProvider editor={editor}>
						<Inspector />
					</EditorProvider>
				)}
			</div>
		</div>
	)
}
