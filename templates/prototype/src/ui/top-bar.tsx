import { toggleCommentsSidebar, useCommentsSidebarOpen } from '@tldraw/commenting'
import { useState } from 'react'
import { TLPageId, useEditor, useValue } from 'tldraw'
import { saveBoardToRepo } from '../bridge/board-file'
import { CURRENT_USER_ID, PEOPLE } from '../people'
import { FitIcon, LogoMark, MinusIcon, PlusIcon } from './icons'

const BOARD_NAME = 'Acme app'

function ZoomControls() {
	const editor = useEditor()
	const zoom = useValue('zoom', () => Math.round(editor.getZoomLevel() * 100), [editor])
	const animation = { animation: { duration: 160 } }
	return (
		<div className="zoom" role="group" aria-label="Zoom">
			<button
				className="icon-button"
				aria-label="Zoom out"
				onClick={() => editor.zoomOut(undefined, animation)}
			>
				<MinusIcon />
			</button>
			<button
				className="zoom__level"
				title="Reset to 100%"
				onClick={() => editor.resetZoom(undefined, animation)}
			>
				{zoom}%
			</button>
			<button
				className="icon-button"
				aria-label="Zoom in"
				onClick={() => editor.zoomIn(undefined, animation)}
			>
				<PlusIcon />
			</button>
			<button
				className="icon-button"
				aria-label="Zoom to fit"
				title="Zoom to fit (Shift+1)"
				onClick={() => editor.zoomToFit(animation)}
			>
				<FitIcon />
			</button>
		</div>
	)
}

function Avatars() {
	return (
		<div className="avatars">
			{Object.entries(PEOPLE).map(([id, person]) => (
				<span
					key={id}
					className="avatars__avatar"
					style={{ background: person.color }}
					title={id === CURRENT_USER_ID ? `${person.name} (you)` : person.name}
				>
					{person.name.charAt(0)}
				</span>
			))}
		</div>
	)
}

export function TopBar() {
	const editor = useEditor()
	const pages = useValue('pages', () => editor.getPages(), [editor])
	const pageId = useValue('page id', () => editor.getCurrentPageId(), [editor])
	const commentsOpen = useCommentsSidebarOpen()
	const [saveStatus, setSaveStatus] = useState<string | null>(null)

	const save = async () => {
		setSaveStatus('Saving…')
		try {
			await saveBoardToRepo(editor)
			setSaveStatus('Saved')
		} catch (error) {
			setSaveStatus(String(error))
		}
		setTimeout(() => setSaveStatus(null), 2500)
	}

	return (
		<header className="top-bar">
			<div className="top-bar__start">
				<LogoMark />
				<span className="top-bar__name">{BOARD_NAME}</span>
				<span className="top-bar__slash">/</span>
				<label className="select">
					<select
						aria-label="Page"
						value={pageId}
						onChange={(e) => editor.setCurrentPage(e.target.value as TLPageId)}
					>
						{pages.map((page) => (
							<option key={page.id} value={page.id}>
								{page.name}
							</option>
						))}
					</select>
				</label>
			</div>
			<div className="top-bar__end">
				<Avatars />
				<ZoomControls />
				<button
					className="text-button"
					aria-pressed={commentsOpen}
					onClick={() => toggleCommentsSidebar(editor)}
				>
					Comments
				</button>
				{import.meta.env.DEV && (
					<button className="text-button text-button--primary" onClick={save}>
						{saveStatus ?? 'Save to repo'}
					</button>
				)}
			</div>
		</header>
	)
}
