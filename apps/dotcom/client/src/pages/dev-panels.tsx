/* eslint-disable tldraw/jsx-no-literals */
import {
	CanvasComments,
	CanvasCommentsSidebar,
	CommentThread,
	commentsSidebarOpen,
	putCommentRecords,
} from '@tldraw/commenting'
import {
	InMemoryLibrarySource,
	LibrariesPanel,
	librariesPanelOpen,
	LibraryItemRecordType,
	LibraryRecordType,
	type LibraryPack,
	type TLLibraryItemContent,
	type TLLibraryItemId,
} from '@tldraw/libraries'
import { useEffect, useMemo, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import {
	commentSchemaRecords,
	ContainerProvider,
	createComment,
	createCommentThread,
	createTLSchema,
	createTLStore,
	Editor,
	getIndices,
	TLComponents,
	Tldraw,
	TldrawUiPopover,
	TldrawUiPopoverContent,
	TldrawUiPopoverTrigger,
	toRichText,
	useEditor,
} from 'tldraw'
import 'tldraw/tldraw.css'
import { TLA_MENU_POSITION } from '../tla/components/tla-menu/tla-menu-position'
import { loadStarterPack } from '../tla/components/TlaLibraries/starterPacks'
import { CommentNotification } from '../tla/components/TlaSidebar/components/commentNotifications'
import { NotificationsPanel } from '../tla/components/TlaSidebar/components/TlaSidebarNotificationsPanel'
import { assetUrls } from '../utils/assetUrls'
import { ADA, GRACE, noop, resolveAuthor, THREAD } from './dev-comment-fixtures'
import '../tla/styles/tla.css'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders, MinimalEditorHarness } from './dev-editor-harness'

/**
 * Dev-only inventory of panels: a floating surface holding a tool or a list, with a header row,
 * across the SDK, commenting, libraries and dotcom. The libraries panel renders live in a minimal
 * editor from dotcom's starter packs, the comments sidebar in an editor seeded with threads, and the
 * notifications panel from fixture notifications in a held-open popover.
 *
 * Route: /dev/components/panels.
 */

const PACK_IDS = ['wireframing', 'architecture']

function packsSource(packs: LibraryPack[]) {
	const libraries = packs.map((pack) => LibraryRecordType.create({ name: pack.name }))
	const entries = packs.flatMap((pack, i) => {
		const indexes = getIndices(pack.items.length)
		return pack.items.map((item, index) => ({
			record: LibraryItemRecordType.create({
				libraryId: libraries[i].id,
				index: indexes[index],
				name: item.name,
				thumbnail: item.thumbnail,
			}),
			content: item.content,
		}))
	})
	const contents: Record<TLLibraryItemId, TLLibraryItemContent> = Object.fromEntries(
		entries.map(({ record, content }) => [record.id, content])
	)
	return new InMemoryLibrarySource({
		id: 'dev-panels',
		initial: { libraries, items: entries.map(({ record }) => record), contents },
	})
}

function useStarterPackSource() {
	const [source, setSource] = useState<InMemoryLibrarySource>()
	useEffect(() => {
		let cancelled = false
		let next: InMemoryLibrarySource | undefined
		Promise.all(PACK_IDS.map(loadStarterPack)).then(
			(packs) => {
				if (cancelled) return
				next = packsSource(packs)
				setSource(next)
			},
			(error) => console.error("Couldn't load the starter packs", error)
		)
		return () => {
			cancelled = true
			if (next) next.dispose()
		}
	}, [])
	return source
}

const SIDEBAR_THREADS = [
	{
		by: 'ada',
		at: { x: 40, y: 60 },
		texts: ['Can we line these two frames up?', 'Done, snapped to the grid.'],
	},
	{ by: 'grace', at: { x: 220, y: 140 }, texts: ['Moved the legend under the chart.'] },
	{ by: 'ada', at: { x: 80, y: 240 }, texts: ['Should this arrow point the other way?'] },
]

const SIDEBAR_COMPONENTS: TLComponents = {
	InFrontOfTheCanvas: () => (
		<>
			<CanvasComments currentUserId="me" resolveAuthor={resolveAuthor} />
			<CanvasCommentsSidebar currentUserId="me" resolveAuthor={resolveAuthor} />
		</>
	),
}

const seedSidebar = (editor: Editor) => {
	const pageId = editor.getCurrentPageId()
	for (const { by, at, texts } of SIDEBAR_THREADS) {
		const thread = createCommentThread({ pageId, anchor: { type: 'point', ...at }, createdBy: by })
		const comments = texts.map((text, i) =>
			createComment({
				threadId: thread.id,
				pageId,
				authorId: i === 0 ? by : 'grace',
				body: toRichText(text),
			})
		)
		putCommentRecords(editor, [thread, ...comments])
	}
	commentsSidebarOpen.set(editor, true)
}

function CommentsSidebarEditor() {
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
				components={SIDEBAR_COMPONENTS}
				onMount={seedSidebar}
			/>
		</div>
	)
}

const minutesAgo = (m: number) => Date.now() - m * 60 * 1000

const NOTIFICATIONS: CommentNotification[] = [
	{
		comment: {
			id: 'n-mention',
			authorId: 'ada',
			authorName: ADA.name,
			authorColor: ADA.color,
			fileId: 'dev-roadmap',
			threadId: 't-1',
			createdAt: minutesAgo(12),
			body: toRichText('Can you check the legend before the review?'),
		},
		reasons: ['mention'],
		primaryReason: 'mention',
		timestamp: minutesAgo(12),
		unread: true,
	},
	{
		comment: {
			id: 'n-reaction',
			authorId: 'me',
			authorName: 'You',
			authorColor: '#2f80ed',
			fileId: 'dev-roadmap',
			threadId: 't-2',
			createdAt: minutesAgo(300),
			body: toRichText('Moved the legend under the chart.'),
			reactions: [
				{ userId: 'grace', userName: GRACE.name, emoji: '👍', createdAt: minutesAgo(90) },
				{ userId: 'ada', userName: ADA.name, emoji: '🎉', createdAt: minutesAgo(60) },
			],
		},
		reasons: ['reaction'],
		primaryReason: 'reaction',
		timestamp: minutesAgo(60),
		unread: true,
	},
	{
		comment: {
			id: 'n-reply',
			authorId: 'grace',
			authorName: GRACE.name,
			authorColor: GRACE.color,
			fileId: 'dev-launch-plan',
			threadId: 't-3',
			createdAt: minutesAgo(26 * 60),
			body: toRichText('Done, snapped to the grid.'),
			read: { readAt: minutesAgo(25 * 60) },
		},
		reasons: ['reply'],
		primaryReason: 'reply',
		timestamp: minutesAgo(26 * 60),
		unread: false,
	},
]

/**
 * Held open, the popover portals into this stage rather than the page, and the stage's transform
 * makes it the containing block for the popover's fixed positioning.
 */
function NotificationsPopoverStage() {
	const [container, setContainer] = useState<HTMLDivElement | null>(null)
	return (
		<div ref={setContainer} className="popoverHost">
			{container && (
				<ContainerProvider container={container}>
					<TldrawUiPopover id="dev-panels-notifications" open>
						<TldrawUiPopoverTrigger>
							<span className="popoverHost__anchor" />
						</TldrawUiPopoverTrigger>
						<TldrawUiPopoverContent
							side="top"
							align="start"
							{...TLA_MENU_POSITION}
							sideOffset={4}
							autoFocusFirstButton={false}
						>
							<NotificationsPanel
								notifications={NOTIFICATIONS}
								onMarkAllRead={noop}
								onMarkRead={noop}
								onClose={noop}
							/>
						</TldrawUiPopoverContent>
					</TldrawUiPopover>
				</ContainerProvider>
			)}
		</div>
	)
}

function OpenPanel() {
	const editor = useEditor()
	useEffect(() => {
		librariesPanelOpen.set(editor, true)
	}, [editor])
	return null
}

export function Component() {
	const source = useStarterPackSource()

	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Panels inventory — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">Panels</h1>
						<p className="page__lede">
							A panel is a floating surface that holds a tool or a list, usually under a header row.
							The SDK&rsquo;s menus, popovers and dialogs and the libraries panel share one shell (
							<code>--tl-radius-3</code>, <code>--tl-shadow-3</code>); the style panel sits one
							elevation lower, and the commenting panels set a larger corner. The header rows look
							alike and measure 39, 40 and 41px.
						</p>
					</header>

					<section className="section">
						<div className="stats">
							<Stat n={String(PANELS.length)} label="panels" />
							<Stat n={String(new Set(PANELS.map((p) => p.radius)).size)} label="corner radii" />
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Libraries panel (live)</h2>
						<p className="section__note">
							The real <code>LibrariesPanel</code> in a minimal editor, reading an{' '}
							<code>InMemoryLibrarySource</code> filled with the wireframing and architecture
							starter packs. Its width is three 96px tiles plus 48px.
						</p>
						<div className="panelHarness">
							{source ? (
								<MinimalEditorHarness height={560} bare>
									<OpenPanel />
									<LibrariesPanel source={source} />
								</MinimalEditorHarness>
							) : (
								<span className="note">loading starter packs…</span>
							)}
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Comment panels</h2>
						<p className="section__note">
							One list component, <code>CommentsList</code>, fills both the canvas comments sidebar
							and dotcom&rsquo;s notifications popover. Each sets the outer size; the sidebar also
							sets its own shell.
						</p>
						<div className="grid grid--wide">
							<Specimen
								label=".tlui-cmt-canvas-sidebar"
								code={`<CanvasCommentsSidebar currentUserId resolveAuthor />`}
								meta="commenting · 280px · --tl-radius-4 · --tl-shadow-3 · click a row to open its thread"
								source="@tldraw/commenting canvas/comments-sidebar.tsx · canvas.css:582"
							>
								<CommentsSidebarEditor />
							</Specimen>
							<Specimen
								label="notifications popover"
								code={`<TldrawUiPopoverContent><NotificationsPanel notifications /></TldrawUiPopoverContent>`}
								meta="dotcom · 300px × 42vh inside the SDK popover shell, held open"
								source="TlaSidebarNotificationsPanel.tsx · notifications.module.css:4"
							>
								<NotificationsPopoverStage />
							</Specimen>
							<Specimen
								label="CommentThread, titled"
								code={`<CommentThread header comments composer />`}
								meta="commenting · 300px · --tl-radius-4 · the sidebar's open thread"
								source="@tldraw/commenting ui/comment-thread.tsx · comments.css:570"
							>
								<CommentThread
									header="Thread"
									comments={THREAD}
									composer={{ author: GRACE, placeholder: 'Reply' }}
								/>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Every panel</h2>
						<table className="matrix">
							<thead>
								<tr>
									<th>panel</th>
									<th>family</th>
									<th>width</th>
									<th>radius</th>
									<th>elevation</th>
									<th>header</th>
									<th>source</th>
								</tr>
							</thead>
							<tbody>
								{PANELS.map((p) => (
									<tr key={p.name}>
										<td>{p.name}</td>
										<td>{p.family}</td>
										<td>{p.width}</td>
										<td>{p.radius}</td>
										<td>{p.shadow}</td>
										<td>{p.header}</td>
										<td>{p.source}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">Thread tokens</h2>
						<table className="matrix">
							<thead>
								<tr>
									<th>token</th>
									<th>value</th>
									<th>what</th>
								</tr>
							</thead>
							<tbody>
								{THREAD_TOKENS.map(([token, value, what]) => (
									<tr key={token}>
										<td>{token}</td>
										<td>{value}</td>
										<td>{what}</td>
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

const Stat = ({ n, label, accent }: { n: string; label: string; accent?: boolean }) => (
	<div className="stat" data-accent={accent || undefined}>
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

const THREAD_TOKENS: ReadonlyArray<readonly [string, string, string]> = [
	['--tlui-cmt-thread-padding', '12px', 'inline padding of a thread’s comments · comments.css:559'],
	['--tlui-cmt-thread-gap', '0px', 'space between comments · comments.css:560'],
	[
		'--tlui-cmt-thread-action-size',
		'40px',
		'hit area of one action button, drawn as a 32px square · comments.css:562',
	],
]

const PANELS: ReadonlyArray<{
	name: string
	family: string
	width: string
	radius: string
	shadow: string
	header: string
	source: string
}> = [
	{
		name: 'menu (.tlui-menu)',
		family: 'SDK',
		width: 'fit-content',
		radius: '9px · --tl-radius-3',
		shadow: '--tl-shadow-3',
		header: '—',
		source: 'tldraw ui.css:664',
	},
	{
		name: 'popover (.tlui-popover__content)',
		family: 'SDK',
		width: 'content',
		radius: '9px · --tl-radius-3',
		shadow: '--tl-shadow-3',
		header: '—',
		source: 'tldraw ui.css:766',
	},
	{
		name: 'dialog (.tlui-dialog__content)',
		family: 'SDK',
		width: '300px min',
		radius: '9px · --tl-radius-3',
		shadow: '--tl-shadow-3',
		header: '40px · height: 40px, no border',
		source: 'tldraw ui.css:1737 · :1752',
	},
	{
		name: 'page menu',
		family: 'SDK',
		width: '220px',
		radius: '9px · popover',
		shadow: '--tl-shadow-3',
		header: '—',
		source: 'tldraw ui.css:819',
	},
	{
		name: 'people menu',
		family: 'SDK',
		width: '220px · 50vh max',
		radius: '9px · popover',
		shadow: '--tl-shadow-3',
		header: '—',
		source: 'tldraw ui.css:2092',
	},
	{
		name: 'style panel',
		family: 'SDK',
		width: '148px',
		radius: '9px · --tl-radius-3 (wrapper)',
		shadow: '--tl-shadow-2',
		header: '—',
		source: 'tldraw ui.css:1114 · :1134',
	},
	{
		name: 'command palette',
		family: 'SDK',
		width: 'min(360px, 100% − 16px)',
		radius: '9px · --tl-radius-3',
		shadow: '--tl-shadow-3',
		header: 'search input row',
		source: 'tldraw ui.css:2381',
	},
	{
		name: 'LibrariesPanel',
		family: 'libraries',
		width: '336px (3 × 96 + 48)',
		radius: '9px · --tl-radius-3',
		shadow: '--tl-shadow-3',
		header: '41px · 40 + a 1px border outside it',
		source: 'libraries canvas.css:6',
	},
	{
		name: 'comments sidebar',
		family: 'commenting',
		width: '280px',
		radius: '11px · --tl-radius-4',
		shadow: '--tl-shadow-3',
		header: '40px · height: 40px, border inside',
		source: 'commenting canvas.css:582',
	},
	{
		name: 'CommentThread',
		family: 'commenting',
		width: '300px',
		radius: '11px · --tl-radius-4',
		shadow: '--tl-shadow-3',
		header: '39px · sized by its content (titled)',
		source: 'commenting comments.css:570',
	},
	{
		name: 'notifications',
		family: 'dotcom',
		width: '300px × 42vh',
		radius: '9px · SDK popover',
		shadow: '--tl-shadow-3',
		header: '40px · height: 40px, border inside',
		source: 'notifications.module.css:4',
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
.panelHarness { max-width: 760px; border: 1px solid var(--tl-color-divider); border-radius: 8px; overflow: hidden; }
.editorStage { position: relative; width: 100%; height: 360px; border-radius: 4px; overflow: hidden; }
.popoverHost { position: relative; width: 100%; height: calc(42vh + 24px); text-align: left; transform: translateZ(0); }
.popoverHost > .tlui-popover { position: absolute; inset: 0; }
.popoverHost__anchor { position: absolute; bottom: 0; left: 4px; width: 1px; height: 1px; }
.note { font-size: 11px; color: var(--tl-color-text-3); font-family: ui-monospace, monospace; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; width: 100%; max-width: 1100px; }
.matrix th, .matrix td { text-align: left; padding: 6px 14px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
`
