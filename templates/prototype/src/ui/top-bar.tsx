import {
	toggleCommentsSidebar,
	useCommentThreads,
	useCommentsSidebarOpen,
} from '@tldraw/commenting'
import { useEffect, useRef, useState } from 'react'
import { PageRecordType, TLPageId, useEditor, useEvent, useValue } from 'tldraw'
import { saveBoardToRepo } from '../bridge/board-file'
import { CURRENT_USER_ID, PEOPLE } from '../people'
import { FitIcon, LogoMark, MinusIcon, PlusIcon } from './icons'

const BOARD_NAME = 'Acme app'
const NEW_PAGE = 'new-page'

type SaveStatus = 'saving' | 'saved' | 'failed'

const SAVE_LABELS: Record<SaveStatus, string> = {
	saving: 'Saving…',
	saved: 'Saved',
	failed: 'Save failed',
}

/** Saves the board to the repo from a button or Cmd/Ctrl+S, which designers press by habit. */
function SaveButton() {
	const editor = useEditor()
	const [status, setStatus] = useState<SaveStatus | undefined>(undefined)
	const [error, setError] = useState<string | undefined>(undefined)
	const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

	const save = useEvent(async () => {
		clearTimeout(resetTimer.current)
		setStatus('saving')
		try {
			await saveBoardToRepo(editor)
			setStatus('saved')
			setError(undefined)
		} catch (caught) {
			setStatus('failed')
			setError(String(caught))
		}
		resetTimer.current = setTimeout(() => setStatus(undefined), 2500)
	})

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
				event.preventDefault()
				save()
			}
		}
		window.addEventListener('keydown', onKeyDown)
		return () => {
			window.removeEventListener('keydown', onKeyDown)
			clearTimeout(resetTimer.current)
		}
	}, [save])

	return (
		<button
			className="text-button text-button--primary save-button"
			title={error ?? 'Write the board to boards/main.tldr (Cmd+S)'}
			onClick={save}
		>
			{status ? SAVE_LABELS[status] : 'Save to repo'}
		</button>
	)
}

function CommentsButton() {
	const editor = useEditor()
	const open = useCommentsSidebarOpen()
	const pageId = useValue('page id', () => editor.getCurrentPageId(), [editor])
	const openThreads = useCommentThreads(editor).filter(
		(thread) => thread.pageId === pageId && !thread.resolved
	).length
	return (
		<button
			className="text-button"
			aria-pressed={open}
			onClick={() => toggleCommentsSidebar(editor)}
		>
			Comments
			{openThreads > 0 && <span className="text-button__count">{openThreads}</span>}
		</button>
	)
}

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

	const selectPage = (value: string) => {
		if (value !== NEW_PAGE) {
			editor.setCurrentPage(value as TLPageId)
			return
		}
		const id = PageRecordType.createId()
		editor.markHistoryStoppingPoint('new page')
		editor.createPage({ id, name: `Page ${pages.length + 1}` })
		editor.setCurrentPage(id)
	}

	return (
		<header className="top-bar">
			<div className="top-bar__start">
				<LogoMark />
				<span className="top-bar__name">{BOARD_NAME}</span>
				<span className="top-bar__slash">/</span>
				<label className="select">
					<select aria-label="Page" value={pageId} onChange={(e) => selectPage(e.target.value)}>
						{pages.map((page) => (
							<option key={page.id} value={page.id}>
								{page.name}
							</option>
						))}
						<option value={NEW_PAGE}>New page</option>
					</select>
				</label>
			</div>
			<div className="top-bar__end">
				<Avatars />
				<ZoomControls />
				<CommentsButton />
				{import.meta.env.DEV && <SaveButton />}
			</div>
		</header>
	)
}
