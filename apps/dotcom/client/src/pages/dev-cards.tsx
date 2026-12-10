/* eslint-disable tldraw/jsx-no-literals */
import {
	Byline,
	CanvasComments,
	CommentAuthor,
	CommentCard,
	CommentThread,
	putCommentRecords,
	Reactions,
} from '@tldraw/commenting'
import {
	InMemoryLibrarySource,
	LibrariesPanel,
	librariesPanelOpen,
	LibraryRecordType,
} from '@tldraw/libraries'
import classNames from 'classnames'
import { ReactNode, useLayoutEffect, useMemo } from 'react'
import { Helmet } from 'react-helmet-async'
import {
	commentSchemaRecords,
	createComment,
	createCommentThread,
	createTLSchema,
	createTLStore,
	Editor,
	TLComponents,
	Tldraw,
	TldrawUiButton,
	toRichText,
} from 'tldraw'
import 'tldraw/tldraw.css'
import { MaybeForceUserRefresh } from '../tla/components/MaybeForceUserRefresh/MaybeForceUserRefresh'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import '../tla/styles/tla.css'
import { isClientTooOld$ } from '../tla/hooks/useAppState'
import { assetUrls } from '../utils/assetUrls'
import { ADA, GRACE, hoursAgo, noop, REACTIONS, THREAD } from './dev-comment-fixtures'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders } from './dev-editor-harness'
import dialogStyles from '../tla/components/dialogs/dialogs.module.css'

/**
 * Dev-only inventory of cards: a bounded surface holding one thing's content, from the
 * commenting and libraries packages and from dotcom. Package components render live; shells
 * whose components need an editor, a sync session or app state are drawn with their real
 * classes around exported parts, and marked mock.
 *
 * Route: /dev/components/cards.
 */

const CARD = {
	author: ADA,
	body: 'Can we line these two frames up?',
	date: hoursAgo(2),
	you: false,
}

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Cards inventory — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">Cards</h1>
						<p className="page__lede">
							A card is a bounded surface that holds one thing: a comment, a thread, a library, a
							notice. There is no shared card component; each family sets its own width, corner,
							edge and elevation.
						</p>
					</header>

					<section className="section">
						<div className="stats">
							<Stat n={String(CARDS.length)} label="card shells" />
							<Stat
								n={String(new Set(CARDS.map((c) => c.radius)).size)}
								label="corner radii"
								accent
							/>
							<Stat n={String(new Set(CARDS.map((c) => c.edge)).size)} label="edge treatments" />
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Comment cards</h2>
						<p className="section__note">
							<code>CommentCard</code> ships its own shell: 260px, a divider border,{' '}
							<code>--tl-radius-3</code>, 8px padding. Every place the package renders it wraps it
							in another card that removes that shell, so the bare card only appears here. The
							collapsed stack card says in its CSS that it matches the expanded thread&rsquo;s
							surface; it sets a literal 12px corner against the thread&rsquo;s{' '}
							<code>--tl-radius-4</code>, which is 11px.
						</p>
						<div className="grid grid--wide">
							<Specimen
								label="CommentCard, bare"
								code={`<CommentCard author body date you footer />`}
								meta="260px · 1px divider · --tl-radius-3 · no shadow"
								source="@tldraw/commenting ui/comment-card.tsx · comments.css:1"
							>
								<div className="cardStage">
									<CommentCard
										{...CARD}
										footer={<Reactions reactions={REACTIONS} canReact onToggle={noop} />}
									/>
								</div>
							</Specimen>
							<Specimen
								label="CommentThread"
								code={`<CommentThread comments composer />`}
								meta="300px · 11px (--tl-radius-4) · --tl-shadow-3 · its cards flattened to rows"
								source="@tldraw/commenting ui/comment-thread.tsx · comments.css:570"
							>
								<div className="cardStage">
									<CommentThread
										comments={THREAD}
										composer={{ author: GRACE, placeholder: 'Reply' }}
									/>
								</div>
							</Specimen>
							<Specimen
								label=".tlui-cmt-stack-list__card"
								code={`<div className="tlui-cmt-stack-list__card"><CommentCard /></div>`}
								meta="300px · 12px literal · --tl-shadow-3 · a collapsed thread in a stack · mock: StackThreadCard isn't exported and its open state, openStackId, is internal"
								source="@tldraw/commenting canvas/thread-stack.tsx:234 · canvas.css:141"
								mock
							>
								<div className="cardStage tlui-cmt-stack-list">
									<div className="tlui-cmt-stack-list__card">
										<CommentCard {...CARD} />
									</div>
								</div>
							</Specimen>
							<Specimen
								label=".tlui-cmt-preview-card"
								code={`<div className="tlui-cmt-preview-card"><CommentCard /></div>`}
								meta="same rule as the stack card · the hover preview over a marker · --tlui-cmt-preview-bridge sizes the strip that keeps it open while the pointer crosses from the marker (canvas.css:212) · mock: the hover state lives inside useMarkerPreview"
								source="@tldraw/commenting canvas/thread-preview.tsx:262 · canvas.css:260"
								mock
							>
								<div className="cardStage">
									<div
										className="tlui-cmt-canvas-preview tlui-cmt-canvas-preview--list"
										style={{ position: 'relative' }}
									>
										<div className="tlui-cmt-canvas-preview__panel tlui-cmt-canvas-preview__panel--list">
											<div className="tlui-cmt-preview-card tlui-cmt-preview-card--selectable">
												<CommentCard {...CARD} />
											</div>
										</div>
									</div>
								</div>
							</Specimen>
							<Specimen
								label="Stack and preview cards, in an editor"
								code={`<Tldraw hideUi store components={{ InFrontOfTheCanvas: CanvasComments }} />`}
								meta="two threads at one point · hover the badge for the preview cards, click it for the stack cards"
								source="@tldraw/commenting canvas/thread-stack.tsx · canvas/thread-preview.tsx"
							>
								<CommentStackEditor />
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Library cards</h2>
						<div className="grid grid--wide">
							<Specimen
								label=".tlui-libraries-browse__row"
								code={`<li className="tlui-libraries-browse__row">`}
								meta="libraries · 1px muted-2 border · 10px literal radius · one library in the browse dialog · mock: BrowseLibrariesDialog isn't exported"
								source="@tldraw/libraries canvas/browse-libraries-dialog.tsx:762 · canvas.css:827"
								mock
							>
								<ul className="cardStage tlui-libraries-browse__rows">
									<li className="tlui-libraries-browse__row">
										<div className="tlui-libraries-browse__row-title">
											<span className="tlui-libraries-browse__name">Wireframing</span>
										</div>
										<div className="placeholderStrip" />
									</li>
								</ul>
							</Specimen>
							<Specimen
								label=".libraryItem"
								code={`<div className={styles.libraryItem}>`}
								meta="dotcom · 3% text tint, no border · 11px (--tl-radius-4) · a library in workspace settings · mock: the list reads app.getLibraryRows() through useApp()"
								source="dialogs/WorkspaceLibrariesList.tsx:167 · dialogs.module.css:291"
								mock
							>
								<div className="cardStage">
									<div className={dialogStyles.libraryItem}>
										<div className={dialogStyles.libraryThumbnails} aria-hidden>
											{[0, 1, 2, 3].map((i) => (
												<span key={i} className={dialogStyles.libraryThumbnail} />
											))}
										</div>
										<div className={dialogStyles.libraryFooter}>
											<div className={dialogStyles.libraryText}>
												<span className={dialogStyles.libraryName}>Wireframing</span>
												<span className={dialogStyles.libraryCount}>12 items</span>
											</div>
											<TldrawUiButton type="icon" className={dialogStyles.libraryMenuTrigger}>
												<TlaIcon icon="dots-vertical-strong" />
											</TldrawUiButton>
										</div>
									</div>
								</div>
							</Specimen>
							<div className="gridSpan">
								<Specimen
									label="Browse row, in an editor"
									code={`<LibrariesPanel source={new InMemoryLibrarySource({ shownInDocument })} />`}
									meta="one library in the file, one available · Browse in the panel opens the dialog"
									source="@tldraw/libraries canvas/libraries-panel.tsx:202"
								>
									<LibrariesBrowseEditor />
								</Specimen>
							</div>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Notice cards</h2>
						<p className="section__note">
							dotcom&rsquo;s two app-level notices. Both sit on the sidebar colour with{' '}
							<code>--tla-shadow-3</code> and a literal 8px corner, outside the SDK dialog.
						</p>
						<div className="grid grid--wide">
							<Specimen
								label=".cookieConsent"
								code={`<div className={styles.cookieConsent}>`}
								meta="dotcom · 240px max · 8px literal · --tla-shadow-3 · sidebar colour · mock: shows only while no consent is stored and the consent worker says it's required"
								source="dialogs/TlaCookieConsent.tsx:91 · dialogs.module.css:45"
								mock
							>
								<div className={dialogStyles.cookieConsent}>
									<p className={dialogStyles.cookieText}>
										This site uses cookies to make the app work and to collect analytics.
									</p>
									<div className={dialogStyles.cookieButtonsRow}>
										<button
											className={classNames(
												'tla-button-text',
												dialogStyles.cookieButton,
												dialogStyles.hoverable
											)}
										>
											Opt out
										</button>
										<div className={dialogStyles.cookieButtons}>
											<button
												className={classNames(
													'tla-button-text',
													dialogStyles.cookieButton,
													dialogStyles.hoverable
												)}
											>
												Settings
											</button>
											<button
												className={classNames(
													'tla-button-text',
													dialogStyles.cookieButton,
													dialogStyles.cookieAcceptButton,
													dialogStyles.hoverable
												)}
											>
												<div className={dialogStyles.cookieAcceptButtonTextWrapper}>
													<div className={dialogStyles.cookieAcceptButtonText}>Accept all</div>
												</div>
											</button>
										</div>
									</div>
								</div>
							</Specimen>
							<Specimen
								label=".modalContent"
								code={`isClientTooOld$.set(true) · <MaybeForceUserRefresh>`}
								meta="dotcom · the outdated-client notice · 8px literal · --tla-shadow-3 · sidebar colour · dims the app behind it"
								source="MaybeForceUserRefresh.tsx:29 · MaybeForceUserRefresh.module.css:15"
							>
								<ClientTooOldStage />
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Every card shell</h2>
						<table className="matrix">
							<thead>
								<tr>
									<th>card</th>
									<th>family</th>
									<th>width</th>
									<th>radius</th>
									<th>edge</th>
									<th>elevation</th>
									<th>fill</th>
								</tr>
							</thead>
							<tbody>
								{CARDS.map((c) => (
									<tr key={c.name}>
										<td>{c.name}</td>
										<td>{c.family}</td>
										<td>{c.width}</td>
										<td>{c.radius}</td>
										<td>{c.edge}</td>
										<td>{c.shadow}</td>
										<td>{c.fill}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">Byline, the shared header</h2>
						<p className="section__note">
							The one part every comment card shares, whichever shell it sits in.
						</p>
						<div className="grid">
							<Specimen
								label="Byline"
								code={`<Byline author date edited />`}
								meta="avatar + name + relative time"
								source="@tldraw/commenting ui/byline.tsx"
							>
								<div className="cardStage">
									<Byline author={GRACE} date={hoursAgo(2)} edited />
								</div>
							</Specimen>
						</div>
					</section>
				</div>
			</IsolationProviders>
		</div>
	)
}

/**
 * MaybeForceUserRefresh shows its notice while the app-wide isClientTooOld$ atom is true, so the
 * card sets it while mounted. The stage's transform is a containing block for the notice's
 * position: fixed overlay, which keeps it in the card.
 */
const ClientTooOldStage = (): ReactNode => {
	useLayoutEffect(() => {
		isClientTooOld$.set(true)
		return () => {
			isClientTooOld$.set(false)
		}
	}, [])
	return (
		<div className="fixedStage">
			<MaybeForceUserRefresh>
				<p className="fixedStage__app">the app</p>
			</MaybeForceUserRefresh>
		</div>
	)
}

const AUTHORS: Record<string, CommentAuthor> = { ada: ADA, grace: GRACE }
const resolveAuthor = (id: string): CommentAuthor => AUTHORS[id] ?? { name: id }

const STACKED_THREADS = [
	{ by: 'ada', text: 'Can we line these two frames up?' },
	{ by: 'grace', text: 'The second one is 4px lower.' },
]

const COMMENT_COMPONENTS: TLComponents = {
	InFrontOfTheCanvas: () => <CanvasComments currentUserId="me" resolveAuthor={resolveAuthor} />,
}

const seedCommentStack = (editor: Editor) => {
	const pageId = editor.getCurrentPageId()
	for (const { by, text } of STACKED_THREADS) {
		const thread = createCommentThread({
			pageId,
			anchor: { type: 'point', x: 0, y: 0 },
			createdBy: by,
		})
		const comment = createComment({
			threadId: thread.id,
			pageId,
			authorId: by,
			body: toRichText(text),
		})
		putCommentRecords(editor, [thread, comment])
	}
	editor.setCamera({ x: 48, y: 48, z: 1 })
}

/** Two threads anchored to one point share a stack badge: hover it for the preview, click it for the stack. */
const CommentStackEditor = (): ReactNode => {
	const store = useMemo(
		() => createTLStore({ schema: createTLSchema({ records: commentSchemaRecords }) }),
		[]
	)
	return (
		<div className="editorStage">
			<Tldraw
				hideUi
				assetUrls={assetUrls}
				store={store}
				components={COMMENT_COMPONENTS}
				onMount={seedCommentStack}
			/>
		</div>
	)
}

const LIBRARIES = {
	inFile: LibraryRecordType.create({ name: 'Wireframing' }),
	available: LibraryRecordType.create({ name: 'Diagramming' }),
}

const librarySource = new InMemoryLibrarySource({
	id: 'dev-cards-libraries',
	initial: { libraries: Object.values(LIBRARIES), items: [], contents: {} },
	shownInDocument: [{ libraryId: LIBRARIES.inFile.id, placement: 'document' }],
})

const LIBRARY_COMPONENTS: TLComponents = {
	InFrontOfTheCanvas: () => <LibrariesPanel source={librarySource} />,
	Toolbar: null,
	StylePanel: null,
	MainMenu: null,
	PageMenu: null,
	NavigationPanel: null,
	HelpMenu: null,
	ActionsMenu: null,
	QuickActions: null,
	ZoomMenu: null,
	Minimap: null,
	MenuPanel: null,
	HelperButtons: null,
	DebugPanel: null,
	DebugMenu: null,
	SharePanel: null,
}

/**
 * The panel's Browse button opens BrowseLibrariesDialog, which lists the library not yet in the
 * file. Below a 640px editor the panel takes its phone layout, where Browse lists the libraries
 * inside the panel instead of opening the dialog, so this stage spans the grid row.
 */
const LibrariesBrowseEditor = (): ReactNode => (
	<div className="editorStage editorStage--wide">
		<Tldraw
			assetUrls={assetUrls}
			components={LIBRARY_COMPONENTS}
			onMount={(editor) => {
				librariesPanelOpen.set(editor, true)
			}}
		/>
	</div>
)

const Stat = ({ n, label, accent }: { n: string; label: string; accent?: boolean }) => (
	<div className="stat" data-accent={accent || undefined}>
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

const CARDS: ReadonlyArray<{
	name: string
	family: string
	width: string
	radius: string
	edge: string
	shadow: string
	fill: string
}> = [
	{
		name: 'CommentCard (bare)',
		family: 'commenting',
		width: '260px',
		radius: '9px · --tl-radius-3',
		edge: '1px divider border',
		shadow: 'none',
		fill: 'panel',
	},
	{
		name: 'CommentThread',
		family: 'commenting',
		width: '300px',
		radius: '11px · --tl-radius-4',
		edge: 'shadow-3 inset ring',
		shadow: '--tl-shadow-3',
		fill: 'panel',
	},
	{
		name: 'stack-list / preview card',
		family: 'commenting',
		width: '300px',
		radius: '12px · literal',
		edge: 'shadow-3 inset ring',
		shadow: '--tl-shadow-3',
		fill: 'panel',
	},
	{
		name: 'canvas preview, thread',
		family: 'commenting',
		width: '300px',
		radius: '11px · --tl-radius-4',
		edge: 'shadow-3 inset ring',
		shadow: '--tl-shadow-3',
		fill: 'panel',
	},
	{
		name: 'libraries browse row',
		family: 'libraries',
		width: 'dialog width',
		radius: '10px · literal',
		edge: '1px muted-2 border',
		shadow: 'none',
		fill: 'none',
	},
	{
		name: '.libraryItem',
		family: 'dotcom',
		width: 'dialog width',
		radius: '11px · --tl-radius-4',
		edge: 'none',
		shadow: 'none',
		fill: '3% text tint',
	},
	{
		name: '.cookieConsent',
		family: 'dotcom',
		width: '240px max',
		radius: '8px · literal',
		edge: 'shadow inset ring',
		shadow: '--tla-shadow-3',
		fill: 'sidebar',
	},
	{
		name: '.modalContent (force refresh)',
		family: 'dotcom',
		width: 'content, 90vw max',
		radius: '8px · literal',
		edge: 'shadow inset ring',
		shadow: '--tla-shadow-3',
		fill: 'sidebar',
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
.fixedStage { position: relative; width: 100%; height: 200px; transform: translateZ(0); overflow: hidden; background: var(--tl-color-background); border-radius: 4px; }
.editorStage { position: relative; width: 100%; height: 280px; border-radius: 4px; overflow: hidden; }
.editorStage--wide { height: 420px; }
.gridSpan { grid-column: 1 / -1; }
.fixedStage__app { margin: 0; padding: 12px; font-size: 12px; }
.cardStage { width: 300px; text-align: left; list-style: none; margin: 0; padding: 0; }
.placeholderStrip { height: 48px; border-radius: 6px; background: var(--tl-color-low); }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; width: 100%; max-width: 1100px; }
.matrix th, .matrix td { text-align: left; padding: 6px 14px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
`
