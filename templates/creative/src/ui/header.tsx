import { FormEvent, useState } from 'react'
import { useEditor, useValue } from 'tldraw'
import { BRAND_KITS, getBrandKit } from '../brand/brand-kits'
import { getPageBrandId, setPageBrand } from '../brand/brand-theme'
import { exportDeck } from '../export/export-deck'
import { generateFromPrompt } from '../generate/generate'
import { imageProvider } from '../generate/image-provider'
import { PEOPLE, currentUserId } from '../people'
import { getSharedPages, isPageShared, setPageShared } from '../review/client-view'

const COUNTS = [1, 4, 8, 16]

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
	const [prompt, setPrompt] = useState('')
	const [count, setCount] = useState(4)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const brand = getBrandKit(brandId)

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
		<header className="topbar tl-theme__light">
			<div className="topbar__start">
				<span className="topbar__title">{page.name}</span>
				{!isClient && (
					<label className="picker">
						<span className="picker__swatches" aria-hidden>
							{[brand.colors.primary, brand.colors.secondary, brand.colors.accent].map((c) => (
								<span key={c} style={{ background: c }} />
							))}
						</span>
						<select
							aria-label="Brand"
							value={brandId}
							onChange={(e) => setPageBrand(editor, e.target.value)}
						>
							{BRAND_KITS.map((kit) => (
								<option key={kit.id} value={kit.id}>
									{kit.name}
								</option>
							))}
						</select>
					</label>
				)}
			</div>

			<div className="topbar__center">
				{isClient ? (
					<nav className="tabs" aria-label="Shared pages">
						{sharedPages.map((p) => (
							<button
								key={p.id}
								className="tabs__tab"
								aria-pressed={p.id === page.id}
								onClick={() => editor.setCurrentPage(p.id)}
							>
								{p.name}
							</button>
						))}
					</nav>
				) : (
					<form className="prompt" onSubmit={onGenerate}>
						<input
							className="prompt__input"
							value={prompt}
							onChange={(e) => setPrompt(e.target.value)}
							placeholder={`Describe an image for ${brand.name}…`}
							aria-label="Prompt"
						/>
						<div className="segmented" role="group" aria-label="How many">
							{COUNTS.map((n) => (
								<button
									key={n}
									type="button"
									className="segmented__option"
									aria-pressed={count === n}
									onClick={() => setCount(n)}
								>
									{n}
								</button>
							))}
						</div>
						<button
							type="submit"
							className="button button--primary"
							disabled={busy || !prompt.trim()}
							title={imageProvider.label}
						>
							{busy ? 'Generating…' : 'Generate'}
						</button>
					</form>
				)}
			</div>

			<div className="topbar__end">
				{error && <span className="topbar__error">{error}</span>}
				<span className="topbar__muted">
					{imageCount} {imageCount === 1 ? 'asset' : 'assets'}
				</span>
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
				<button className="button" disabled={busy} onClick={() => run(() => exportDeck(editor))}>
					Export deck
				</button>
				<label className="picker">
					<span className="avatar" style={{ background: PEOPLE[userId]?.color }} aria-hidden>
						{PEOPLE[userId]?.name.charAt(0)}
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
