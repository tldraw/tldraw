/* eslint-disable tldraw/jsx-no-literals */
import { EmojiPicker } from '@tldraw/commenting'
import {
	AddSelectionTile,
	ItemGrid,
	ItemGridTile,
	ItemTile,
	LibraryRecordType,
	type TLLibraryThumbnail,
} from '@tldraw/libraries'
import { useEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import { TldrawUiButton, TldrawUiButtonIcon, TldrawUiGrid } from 'tldraw'
import 'tldraw/tldraw.css'
import {
	loadStarterPackIndex,
	type StarterPackIndex,
} from '../tla/components/TlaLibraries/starterPacks'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import '../tla/styles/tla.css'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders } from './dev-editor-harness'
import dialogStyles from '../tla/components/dialogs/dialogs.module.css'

/**
 * Dev-only inventory of tiles (a square standing for one thing) and the grids that lay them out,
 * across the SDK, dotcom, commenting and libraries. Tiles and grids render live, filled from
 * dotcom's own starter pack; the dialog-only grids are catalogued as data.
 *
 * Route: /dev/components/tiles.
 */

const noop = () => {}

const LIBRARY = LibraryRecordType.create({ name: 'Wireframing' })

const SDK_GRID_ICONS = [
	'align-left',
	'align-center-horizontal',
	'align-right',
	'stretch-horizontal',
	'align-top',
	'align-center-vertical',
	'align-bottom',
	'stretch-vertical',
]

function thumbnailUrl(thumbnail: TLLibraryThumbnail | undefined) {
	if (thumbnail === undefined) return undefined
	return typeof thumbnail === 'string' ? thumbnail : thumbnail.light
}

function useWireframingItems() {
	const [index, setIndex] = useState<StarterPackIndex>()
	useEffect(() => {
		let cancelled = false
		loadStarterPackIndex('wireframing').then(
			(loaded) => !cancelled && setIndex(loaded),
			(error) => console.error("Couldn't load the wireframing pack", error)
		)
		return () => {
			cancelled = true
		}
	}, [])
	return index ? index.items : []
}

export function Component() {
	const items = useWireframingItems()
	const first = items[0]

	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Tiles and grids inventory — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">Tiles and grids</h1>
						<p className="page__lede">
							A tile is a square that stands for one thing: a library item, an emoji, a style, a
							library&rsquo;s preview. Each family that needs one draws its own, and lays it out in
							its own grid.
						</p>
					</header>

					<section className="section">
						<div className="stats">
							<Stat n={String(GRIDS.length)} label="grid implementations" />
							<Stat
								n={String(new Set(GRIDS.map((g) => g.family)).size)}
								label="families with a grid"
							/>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Tiles (live)</h2>
						<p className="section__note">
							Thumbnails from dotcom&rsquo;s wireframing starter pack. The same image gets three
							corner radii: 4px on a lone <code>ItemTile</code>, 6px once it sits in an{' '}
							<code>ItemGrid</code>, and 9px as dotcom&rsquo;s <code>.libraryThumbnail</code>.
						</p>
						<div className="grid">
							<Specimen
								label="ItemTile"
								code={`<ItemTile name accessibleLabel thumbnailUrl />`}
								meta="libraries · thumbnail · name as tooltip"
								source="@tldraw/libraries ui/item-tile.tsx"
							>
								<div className="tileStage">
									{first ? (
										<ItemTile
											name={first.name}
											accessibleLabel={first.name ?? 'Item'}
											thumbnailUrl={thumbnailUrl(first.thumbnail)}
										/>
									) : (
										<Loading />
									)}
								</div>
							</Specimen>
							<Specimen
								label="ItemTile, no thumbnail"
								code={`<ItemTile name accessibleLabel />`}
								meta="libraries · the name, or the pack icon when unnamed"
								source="@tldraw/libraries ui/item-tile.tsx"
							>
								<div className="row">
									<div className="tileStage">
										<ItemTile name="Login form" accessibleLabel="Login form" />
									</div>
									<div className="tileStage">
										<ItemTile accessibleLabel="Unnamed item" />
									</div>
								</div>
							</Specimen>
							<Specimen
								label="AddSelectionTile"
								code={`<AddSelectionTile library hasSelection onAddSelection />`}
								meta="libraries · an ItemTile with a + · aria-disabled without a selection"
								source="@tldraw/libraries canvas/add-selection-tile.tsx"
							>
								<div className="row">
									<div className="tileStage">
										<AddSelectionTile library={LIBRARY} hasSelection onAddSelection={noop} />
									</div>
									<div className="tileStage">
										<AddSelectionTile
											library={LIBRARY}
											hasSelection={false}
											onAddSelection={noop}
										/>
									</div>
								</div>
							</Specimen>
							<Specimen
								label=".libraryThumbnail"
								code={`<span className={styles.libraryThumbnail}><img /></span>`}
								meta="dotcom · a library's preview in workspace settings · not a button"
								source="dialogs/WorkspaceLibrariesList.tsx · dialogs.module.css"
							>
								<div className="tileStage">
									<span className={dialogStyles.libraryThumbnail}>
										{first && <img src={thumbnailUrl(first.thumbnail)} alt="" draggable={false} />}
									</span>
								</div>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Grids (live)</h2>
						<p className="section__note">
							The same idea, four layouts. The emoji picker copies the SDK grid&rsquo;s geometry on
							purpose (40px hit areas overlapping 2px); the others set their own.
						</p>
						<div className="grid grid--wide">
							<Specimen
								label="ItemGrid"
								code={`<ItemGrid><ItemGridTile><ItemTile /></ItemGridTile></ItemGrid>`}
								meta="libraries · 3 columns or --tlui-libraries-columns · gap 12 · at the panel's 336px"
								source="@tldraw/libraries ui/item-grid.tsx"
							>
								<div className="panelStage itemGridStage">
									{items.length ? (
										<ItemGrid>
											{items.slice(0, 6).map((item) => (
												<ItemGridTile key={item.id}>
													<ItemTile
														name={item.name}
														accessibleLabel={item.name ?? 'Item'}
														thumbnailUrl={thumbnailUrl(item.thumbnail)}
													/>
												</ItemGridTile>
											))}
										</ItemGrid>
									) : (
										<Loading />
									)}
								</div>
							</Specimen>
							<Specimen
								label="TldrawUiGrid"
								code={`<TldrawUiGrid>{buttons}</TldrawUiGrid>`}
								meta="SDK · 4 columns · padding 2 · the style panel and actions menu"
								source="tldraw primitives/layout.tsx · ui.css .tlui-grid"
							>
								<div className="panelStage sdkGridStage">
									<TldrawUiGrid>
										{SDK_GRID_ICONS.map((icon) => (
											<TldrawUiButton key={icon} type="icon" title={icon}>
												<TldrawUiButtonIcon icon={icon} />
											</TldrawUiButton>
										))}
									</TldrawUiGrid>
								</div>
							</Specimen>
							<Specimen
								label="EmojiPicker"
								code={`<EmojiPicker selected={['👍']} />`}
								meta="commenting · 5 × 36px columns · 40px cells overlapping 2px"
								source="@tldraw/commenting ui/emoji-picker.tsx"
							>
								<div className="panelStage">
									<EmojiPicker selected={['👍']} onSelect={noop} />
								</div>
							</Specimen>
							<Specimen
								label=".libraryThumbnails"
								code={`<div className={styles.libraryThumbnails}>`}
								meta="dotcom · 4 columns · gap 6 · aspect-ratio 1"
								source="dialogs/WorkspaceLibrariesList.tsx · dialogs.module.css"
							>
								<div className="panelStage thumbsStage">
									<div className={dialogStyles.libraryThumbnails}>
										{items.slice(0, 4).map((item) => (
											<span key={item.id} className={dialogStyles.libraryThumbnail}>
												<img src={thumbnailUrl(item.thumbnail)} alt="" draggable={false} />
											</span>
										))}
									</div>
								</div>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Every grid</h2>
						<p className="section__note">
							Including the two that only appear inside the browse-libraries dialog, which need a
							source and an editor.
						</p>
						<table className="matrix">
							<thead>
								<tr>
									<th>grid</th>
									<th>family</th>
									<th>columns</th>
									<th>gap</th>
									<th>cell</th>
									<th>cell radius</th>
									<th>source</th>
								</tr>
							</thead>
							<tbody>
								{GRIDS.map((g) => (
									<tr key={g.name}>
										<td>{g.name}</td>
										<td>{g.family}</td>
										<td>{g.columns}</td>
										<td>{g.gap}</td>
										<td>{g.cell}</td>
										<td>{g.radius}</td>
										<td>{g.source}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>
				</div>
			</IsolationProviders>
		</div>
	)
}

const Loading = () => <span className="note">loading starter pack…</span>

const Stat = ({ n, label, accent }: { n: string; label: string; accent?: boolean }) => (
	<div className="stat" data-accent={accent || undefined}>
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

const GRIDS: ReadonlyArray<{
	name: string
	family: string
	columns: string
	gap: string
	cell: string
	radius: string
	source: string
}> = [
	{
		name: 'TldrawUiGrid (.tlui-grid)',
		family: 'SDK',
		columns: 'repeat(4, 1fr)',
		gap: '0 · 40px cells overlap 2px',
		cell: '40px button',
		radius: 'SDK button',
		source: 'tldraw ui.css .tlui-grid',
	},
	{
		name: 'ItemGrid',
		family: 'libraries',
		columns: 'repeat(var(--tlui-libraries-columns, 3), minmax(0, 1fr))',
		gap: '12px',
		cell: '96px in the panel',
		radius: '6px (--tl-radius-2) · 4px outside a grid',
		source: 'libraries canvas.css .tlui-libraries-grid',
	},
	{
		name: 'browse items',
		family: 'libraries',
		columns: 'auto-fill 80px+ · 96px in the dialog',
		gap: '12px',
		cell: '96px',
		radius: '6px, as in ItemGrid',
		source: 'libraries canvas.css .tlui-libraries-browse__items',
	},
	{
		name: 'browse preview strip',
		family: 'libraries',
		columns: 'repeat(5, 1fr) · 5 × 96px in the dialog',
		gap: '12px',
		cell: '96px · last is "+N more"',
		radius: '6px, as in ItemGrid',
		source: 'libraries canvas.css .tlui-libraries-browse__strip',
	},
	{
		name: 'EmojiPicker',
		family: 'commenting',
		columns: 'repeat(5, 36px)',
		gap: '0 · 40px cells overlap 2px',
		cell: '40px button, 32px hover square',
		radius: '--tl-radius-2 (hover)',
		source: 'commenting comments.css .tlui-cmt-emoji-picker',
	},
	{
		name: '.libraryThumbnails',
		family: 'dotcom',
		columns: 'repeat(4, minmax(0, 1fr))',
		gap: '6px',
		cell: 'aspect-ratio 1',
		radius: '9px (--tl-radius-3)',
		source: 'dialogs.module.css',
	},
]

const PAGE_CSS = `
.page {
	min-height: 100vh;
	background: var(--tl-color-background);
	color: var(--tl-color-text);
	font-family: var(--tla-font-ui);
	padding: 24px 40px 80px;
	box-sizing: border-box;
}
.page__header { max-width: 760px; margin-bottom: 40px; }
.page__title { font-size: 28px; font-weight: 700; margin: 0 0 12px; }
.page__lede { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0; }
.section { margin-bottom: 48px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 760px; }
.stats { display: flex; gap: 32px; flex-wrap: wrap; }
.stat__n { font-size: 28px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-accent] .stat__n { color: var(--tl-color-warning, #cb4b16); }
.stat__label { font-size: 12px; color: var(--tl-color-text-3); }
.grid--wide { grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); }
.row { display: flex; gap: 12px; align-items: center; }
.tileStage { width: 96px; }
.panelStage { background: var(--tl-color-panel); border-radius: 6px; text-align: left; }
.itemGridStage { width: 336px; }
.sdkGridStage { width: 168px; }
.thumbsStage { width: 240px; padding: 8px; }
.note { font-size: 11px; color: var(--tl-color-text-3); font-family: ui-monospace, monospace; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; width: 100%; max-width: 1100px; }
.matrix th, .matrix td { text-align: left; padding: 6px 14px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
`
