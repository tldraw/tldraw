import { FormEvent, useState } from 'react'
import { useEditor, useValue } from 'tldraw'
import { BRAND_KITS } from '../brand/brand-kits'
import { getPageBrandId, setPageBrand } from '../brand/brand-theme'
import { exportDeck } from '../export/export-deck'
import { generateFromPrompt } from '../generate/generate'
import { imageProvider } from '../generate/image-provider'
import { arrangeIntoBoard } from '../layout/arrange'
import { PEOPLE, currentUserId } from '../people'
import { getSharedPages, isPageShared, setPageShared } from '../review/client-view'

export function Header() {
	const editor = useEditor()
	const userId = useValue('user', () => currentUserId.get(), [])
	const isClient = PEOPLE[userId]?.role === 'client'
	const page = useValue('page', () => editor.getCurrentPage(), [editor])
	const brandId = useValue('brand', () => getPageBrandId(editor), [editor])
	const shared = useValue('shared', () => isPageShared(editor, page.id), [editor, page.id])
	const sharedPages = useValue('shared pages', () => getSharedPages(editor), [editor])
	const imageCount = useValue(
		'image count',
		() => editor.getCurrentPageShapes().filter((s) => s.type === 'image').length,
		[editor]
	)
	const selectionCount = useValue('selection', () => editor.getSelectedShapeIds().length, [editor])
	const [prompt, setPrompt] = useState('')
	const [count, setCount] = useState(4)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const run = async (task: () => Promise<unknown>) => {
		setBusy(true)
		setError(null)
		try {
			await task()
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setBusy(false)
		}
	}

	const onGenerate = (e: FormEvent) => {
		e.preventDefault()
		if (!prompt.trim()) return
		run(() => generateFromPrompt(editor, prompt.trim(), count, userId))
	}

	return (
		<header className="header">
			<strong className="header__title">{page.name}</strong>

			{isClient ? (
				<nav className="header__pages">
					{sharedPages.map((p) => (
						<button
							key={p.id}
							aria-pressed={p.id === page.id}
							onClick={() => editor.setCurrentPage(p.id)}
						>
							{p.name}
						</button>
					))}
				</nav>
			) : (
				<>
					<label className="header__field">
						Brand
						<select value={brandId} onChange={(e) => setPageBrand(editor, e.target.value)}>
							{BRAND_KITS.map((kit) => (
								<option key={kit.id} value={kit.id}>
									{kit.name}
								</option>
							))}
						</select>
					</label>

					<form className="header__prompt" onSubmit={onGenerate}>
						<input
							value={prompt}
							onChange={(e) => setPrompt(e.target.value)}
							placeholder="Describe what to generate…"
							aria-label="Prompt"
						/>
						<select
							value={count}
							onChange={(e) => setCount(Number(e.target.value))}
							aria-label="How many"
						>
							{[1, 4, 8, 16].map((n) => (
								<option key={n} value={n}>
									×{n}
								</option>
							))}
						</select>
						<button type="submit" disabled={busy || !prompt.trim()} title={imageProvider.label}>
							Generate
						</button>
					</form>

					<button
						disabled={selectionCount < 2}
						onClick={() =>
							arrangeIntoBoard(
								editor,
								editor.getSelectedShapeIds(),
								`Board ${new Date().toLocaleDateString()}`
							)
						}
					>
						Arrange into board
					</button>

					<label className="header__field">
						<input
							type="checkbox"
							checked={shared}
							onChange={(e) => setPageShared(editor, page.id, e.target.checked)}
						/>
						Shared with client
					</label>
				</>
			)}

			<span className="header__spacer" />
			{error && <span className="header__error">{error}</span>}
			<span className="header__muted">{imageCount} assets</span>
			<button disabled={busy} onClick={() => run(() => exportDeck(editor))}>
				Export deck
			</button>
			<label className="header__field">
				Viewing as
				<select value={userId} onChange={(e) => currentUserId.set(e.target.value)}>
					{Object.entries(PEOPLE).map(([id, person]) => (
						<option key={id} value={id}>
							{person.name}
						</option>
					))}
				</select>
			</label>
		</header>
	)
}
