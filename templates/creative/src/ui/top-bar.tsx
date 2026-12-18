import { toggleCommentsSidebar, useCommentsSidebarOpen } from '@tldraw/commenting'
import { useState } from 'react'
import { TLPageId, useEditor, useValue } from 'tldraw'
import { getBrandKit } from '../brand/brand-kits'
import { getPageBrandId } from '../brand/brand-theme'
import { exportDeck } from '../export/export-deck'
import { PEOPLE, currentUserId } from '../people'
import { getSharedPages, isPageShared, setPageShared } from '../review/client-view'
import { guidesVisible, toggleGuides } from './format-guides'
import { StudioMark } from './icons'

export function TopBar() {
	const editor = useEditor()
	const userId = useValue('user', () => currentUserId.get(), [])
	const isClient = PEOPLE[userId]?.role === 'client'
	const page = useValue('page', () => editor.getCurrentPage(), [editor])
	const pages = useValue('pages', () => (isClient ? getSharedPages(editor) : editor.getPages()), [
		editor,
		isClient,
	])
	const brandId = useValue('brand', () => getPageBrandId(editor), [editor])
	const shared = useValue('shared', () => isPageShared(editor, page.id), [editor, page.id])
	const commentsOpen = useCommentsSidebarOpen()
	const showGuides = useValue('guides', () => guidesVisible.get(), [])
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const kit = getBrandKit(brandId)

	return (
		<header className="top-bar">
			<div className="top-bar__start">
				<span className="top-bar__app">
					<StudioMark />
					Studio
				</span>
				<span className="top-bar__divider" />
				<label className="picker">
					<span className="picker__swatches" aria-hidden>
						{[kit.colors.primary.hex, kit.colors.secondary.hex, kit.colors.accent.hex].map((c) => (
							<span key={c} style={{ background: c }} />
						))}
					</span>
					<span className="picker__label">
						<span className="picker__eyebrow">{kit.name}</span>
						{page.name}
					</span>
					<select
						aria-label="Campaign"
						value={page.id}
						onChange={(e) => editor.setCurrentPage(e.target.value as TLPageId)}
					>
						{pages.map((p) => (
							<option key={p.id} value={p.id}>
								{getBrandKit(getPageBrandId(editor, p.id)).name}: {p.name}
							</option>
						))}
					</select>
				</label>
			</div>

			<div className="top-bar__end">
				{error && <span className="top-bar__error">{error}</span>}
				{!isClient && (
					<label className="switch">
						<input
							type="checkbox"
							role="switch"
							checked={shared}
							onChange={(e) => setPageShared(editor, page.id, e.target.checked)}
						/>
						<span className="switch__track" aria-hidden />
						Shared with client
					</label>
				)}
				{!isClient && (
					<button
						className="button"
						aria-pressed={showGuides}
						title="Guides (Shift+G)"
						onClick={toggleGuides}
					>
						Guides
					</button>
				)}
				<button
					className="button"
					aria-pressed={commentsOpen}
					onClick={() => toggleCommentsSidebar(editor)}
				>
					Comments
				</button>
				<button
					className="button"
					disabled={busy}
					onClick={async () => {
						setBusy(true)
						setError(null)
						try {
							await exportDeck(editor)
						} catch (e) {
							setError(e instanceof Error ? e.message : String(e))
						} finally {
							setBusy(false)
						}
					}}
				>
					Export deck
				</button>
				<label className="picker picker--person">
					<span className="avatar" style={{ background: PEOPLE[userId]?.color }} aria-hidden>
						{PEOPLE[userId]?.name.charAt(0)}
					</span>
					<span className="picker__label">
						<span className="picker__eyebrow">Viewing as</span>
						{PEOPLE[userId]?.name}
					</span>
					<select
						aria-label="Viewing as"
						value={userId}
						onChange={(e) => currentUserId.set(e.target.value)}
					>
						{Object.entries(PEOPLE).map(([id, person]) => (
							<option key={id} value={id}>
								{person.name}
							</option>
						))}
					</select>
				</label>
			</div>
		</header>
	)
}
