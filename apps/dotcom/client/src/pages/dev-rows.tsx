/* eslint-disable tldraw/jsx-no-literals */
import { CommentsList, MentionList, type MentionMember } from '@tldraw/commenting'
import classNames from 'classnames'
import { DropdownMenu as _DropdownMenu } from 'radix-ui'
import { ReactNode } from 'react'
import { Helmet } from 'react-helmet-async'
import { Link } from 'react-router-dom'
import {
	TLComponents,
	Tldraw,
	TldrawUiButton,
	TldrawUiButtonLabel,
	TldrawUiIcon,
	TldrawUiKbd,
} from 'tldraw'
import 'tldraw/tldraw.css'
import { TLA_MENU_POSITION } from '../tla/components/tla-menu/tla-menu-position'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import '../tla/styles/tla.css'
import { GuestBadge } from '../tla/components/TlaSidebar/components/TlaSidebarFileLink'
import { WorkspaceSwitcherItem } from '../tla/components/TlaSidebar/components/TlaSidebarWorkspaceSwitcher'
import { assetUrls } from '../utils/assetUrls'
import { ADA, GRACE, LIST_ITEMS, noop } from './dev-comment-fixtures'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders } from './dev-editor-harness'
import dialogStyles from '../tla/components/dialogs/dialogs.module.css'
import sidebarStyles from '../tla/components/TlaSidebar/sidebar.module.css'

/**
 * Dev-only inventory of list rows: one selectable line in a menu, list or panel, across the SDK,
 * commenting, mentions and dotcom. Rows whose components render standalone are live; rows that
 * need a menu context, an editor or app state are drawn with their real classes, marked mock.
 *
 * Route: /dev/components/rows.
 */

const MEMBERS: MentionMember[] = [
	{ ...ADA, id: 'ada', secondary: 'ada@example.com' },
	{ ...GRACE, id: 'grace', you: true },
]

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>List rows inventory — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">List rows</h1>
						<p className="page__lede">
							A row is one selectable line in a menu, list or panel. The SDK and the packages build
							theirs on the 40px menu button; dotcom&rsquo;s sidebar and settings rows are 36px and
							their own markup. All of them set 12px type; the dotcom rows are the only ones off the
							12px inline padding.
						</p>
					</header>

					<section className="section">
						<div className="stats">
							<Stat n={String(ROWS.length)} label="row kinds" />
							<Stat n={String(new Set(ROWS.map((r) => r.height)).size)} label="heights" accent />
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Built on the SDK menu row</h2>
						<div className="grid grid--wide">
							<Specimen
								label="TldrawUiButton type=menu"
								code={`<TldrawUiButton type="menu"><TldrawUiButtonLabel /></TldrawUiButton>`}
								meta="SDK · 40px · the row inside every menu"
								source="tldraw primitives/Button · ui.css:185 .tlui-button__menu"
							>
								<div className="tlui-menu rowStage">
									<TldrawUiButton type="menu">
										<TldrawUiButtonLabel>Duplicate</TldrawUiButtonLabel>
										<TldrawUiKbd>$d</TldrawUiKbd>
									</TldrawUiButton>
									<TldrawUiButton type="menu">
										<TldrawUiButtonLabel>Delete</TldrawUiButtonLabel>
									</TldrawUiButton>
								</div>
							</Specimen>
							<Specimen
								label="MentionList"
								code={`<MentionList members activeIndex onSelect />`}
								meta="mentions · the menu row with an avatar · min-height 40px so a custom row can grow"
								source="@tldraw/mentions mention-list.tsx · mentions.css:43"
							>
								<div className="rowStage">
									<MentionList members={MEMBERS} activeIndex={0} onSelect={noop} />
								</div>
							</Specimen>
							<Specimen
								label="page menu row"
								code={`<div className="tlui-page-menu__item"><TldrawUiButton type="normal"><TldrawUiButtonLabel /></TldrawUiButton></div>`}
								meta="SDK · 40px · a normal button in a fixed-height row · mock: DefaultPageMenu reads the pages from the editor and opens on click"
								source="tldraw PageMenu/DefaultPageMenu.tsx:626 · ui.css:911"
								mock
							>
								<div className="tlui-menu tlui-page-menu__wrapper rowStage">
									<div className="tlui-page-menu__list__content" style={{ height: 80 }}>
										{['Page 1', 'Page 2'].map((name, i) => (
											<div
												key={name}
												className="tlui-page-menu__item"
												data-iscurrent={i === 0}
												style={{ transform: `translateY(${i * 40}px)` }}
											>
												<TldrawUiButton type="normal" className="tlui-page-menu__item__button">
													<TldrawUiButtonLabel>{name}</TldrawUiButtonLabel>
												</TldrawUiButton>
											</div>
										))}
									</div>
								</div>
							</Specimen>
							<Specimen
								label="command palette row"
								code={`<div className="tlui-command-palette__item"><span className="tlui-command-palette__row">`}
								meta="SDK · --tlui-command-palette-row (40px) · highlight follows the pointer and arrow keys · mock: the palette opens from a shortcut and lists the editor's actions"
								source="tldraw CommandPalette/CommandPaletteList.tsx:152 · ui.css:2504"
								mock
							>
								<div className="tlui-command-palette paletteStage">
									<div className="tlui-command-palette__item" data-highlighted>
										<span className="tlui-command-palette__row">
											<TldrawUiIcon aria-hidden="true" label="" icon="duplicate" small />
											<span className="tlui-command-palette__label">Duplicate</span>
											<TldrawUiKbd>$d</TldrawUiKbd>
										</span>
									</div>
									<div className="tlui-command-palette__item">
										<span className="tlui-command-palette__row">
											<TldrawUiIcon aria-hidden="true" label="" icon="trash" small />
											<span className="tlui-command-palette__label">
												Delete
												<span className="tlui-command-palette__detail">Edit</span>
											</span>
										</span>
									</div>
								</div>
							</Specimen>
							<Specimen
								label="Page menu and command palette rows, in an editor"
								code={`<Tldraw components={{ Toolbar: null, StylePanel: null, … }} />`}
								meta="two pages · click the page menu for its rows · click the canvas, then $k for the palette"
								source="tldraw PageMenu/DefaultPageMenu.tsx · CommandPalette/CommandPaletteList.tsx"
							>
								<PageMenuEditor />
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Content rows</h2>
						<p className="section__note">
							A row that holds content rather than a label, so its height follows the content.
						</p>
						<div className="grid grid--wide">
							<Specimen
								label="CommentsList item"
								code={`<CommentsList items />`}
								meta="commenting · byline row + preview · no fixed height"
								source="@tldraw/commenting ui/comments-list.tsx · comments.css:807"
							>
								<div className="rowStage">
									<CommentsList items={LIST_ITEMS} onSelect={noop} />
								</div>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">dotcom rows</h2>
						<div className="grid grid--wide">
							<Specimen
								label=".sidebarFileListItem"
								code={`<div className={styles.sidebarFileListItem}><Link /><div className={styles.sidebarFileListItemContent}>…`}
								meta="dotcom · 36px · a file in the sidebar · the second is shared with you, with the live GuestBadge · mock: TlaSidebarFileLinkInner reads the file, its name and your rights through useApp"
								source="TlaSidebar/components/TlaSidebarFileLink.tsx:215 · sidebar.module.css:815"
								mock
							>
								<div className="sidebarStage">
									<SidebarFileRow name="Roadmap" />
									<SidebarFileRow name="Launch plan" sharedBy="Ada Lovelace" />
								</div>
							</Specimen>
							<Specimen
								label="WorkspaceSwitcherItem"
								code={`<DropdownMenu.Root open><DropdownMenu.Content><WorkspaceSwitcherItem isActive /></DropdownMenu.Content>`}
								meta="dotcom · a workspace in the switcher menu · the menu is held open"
								source="TlaSidebar/components/TlaSidebarWorkspaceSwitcher.tsx:160 · sidebar.module.css:550"
							>
								<WorkspaceSwitcherStage />
							</Specimen>
							<Specimen
								label=".memberItem"
								code={`<div className={styles.memberItem}>`}
								meta="dotcom · 36px · a member in workspace settings · mock: inline markup in the member list, not a component"
								source="dialogs/WorkspaceSettingsDialog.tsx:457 · dialogs.module.css:258"
								mock
							>
								<div className="sidebarStage">
									<div className={dialogStyles.memberItem}>
										<div
											className={dialogStyles.memberAvatar}
											style={{ backgroundColor: ADA.color }}
										>
											A
										</div>
										<span className={dialogStyles.memberName}>Ada Lovelace</span>
									</div>
								</div>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Every row</h2>
						<table className="matrix">
							<thead>
								<tr>
									<th>row</th>
									<th>family</th>
									<th>height</th>
									<th>inline padding</th>
									<th>built on</th>
									<th>source</th>
								</tr>
							</thead>
							<tbody>
								{ROWS.map((r) => (
									<tr key={r.name}>
										<td>{r.name}</td>
										<td>{r.family}</td>
										<td>{r.height}</td>
										<td>{r.padding}</td>
										<td>{r.base}</td>
										<td>{r.source}</td>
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

const PAGE_MENU_COMPONENTS: TLComponents = {
	Toolbar: null,
	StylePanel: null,
	MainMenu: null,
	NavigationPanel: null,
	HelpMenu: null,
	ActionsMenu: null,
	QuickActions: null,
	ZoomMenu: null,
	Minimap: null,
	HelperButtons: null,
	DebugPanel: null,
	DebugMenu: null,
	SharePanel: null,
}

const PageMenuEditor = (): ReactNode => (
	<div className="editorStage">
		<Tldraw
			assetUrls={assetUrls}
			components={PAGE_MENU_COMPONENTS}
			onMount={(editor) => {
				editor.createPage({ name: 'Page 2' })
			}}
		/>
	</div>
)

/**
 * Without a portal, the menu's position: fixed wrapper is held in the stage by its transform.
 * Collision checks measure the viewport, so with them on the menu flips above the stage whenever
 * the stage is off screen.
 */
const WorkspaceSwitcherStage = (): ReactNode => (
	<div className="fixedStage">
		<_DropdownMenu.Root open modal={false}>
			<_DropdownMenu.Trigger asChild>
				<span className="fixedStage__anchor" />
			</_DropdownMenu.Trigger>
			<_DropdownMenu.Content
				className={classNames('tlui-menu', sidebarStyles.sidebarWorkspaceSwitcherMenu)}
				side="bottom"
				align="start"
				{...TLA_MENU_POSITION}
				avoidCollisions={false}
			>
				<WorkspaceSwitcherItem isActive onSelect={noop}>
					My workspace
				</WorkspaceSwitcherItem>
				<WorkspaceSwitcherItem isActive={false} onSelect={noop}>
					Design team
				</WorkspaceSwitcherItem>
			</_DropdownMenu.Content>
		</_DropdownMenu.Root>
	</div>
)

const SidebarFileRow = ({ name, sharedBy }: { name: string; sharedBy?: string }): ReactNode => (
	<div
		className={classNames(sidebarStyles.sidebarFileListItem, sidebarStyles.hoverable)}
		role="listitem"
	>
		<Link
			to="/dev/components/rows"
			aria-label={name}
			className={sidebarStyles.sidebarFileListItemButton}
		/>
		<div className={sidebarStyles.sidebarFileListItemContent}>
			<div
				className={classNames(
					sidebarStyles.sidebarFileListItemLabel,
					'tla-text_ui__regular',
					'notranslate'
				)}
			>
				{name}
			</div>
			{sharedBy && <GuestBadge file={{ name, ownerName: sharedBy }} href="/dev/components/rows" />}
		</div>
		<TldrawUiButton type="icon" className={sidebarStyles.sidebarFileListItemMenuTrigger}>
			<TlaIcon icon="dots-vertical-strong" />
		</TldrawUiButton>
	</div>
)

const Stat = ({ n, label, accent }: { n: string; label: string; accent?: boolean }) => (
	<div className="stat" data-accent={accent || undefined}>
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

const ROWS: ReadonlyArray<{
	name: string
	family: string
	height: string
	padding: string
	base: string
	source: string
}> = [
	{
		name: 'menu row',
		family: 'SDK',
		height: '40px',
		padding: '12px',
		base: 'TldrawUiButton type=menu',
		source: 'tldraw ui.css:185',
	},
	{
		name: 'page menu row',
		family: 'SDK',
		height: '40px',
		padding: '12px (the button)',
		base: 'TldrawUiButton type=normal',
		source: 'tldraw ui.css:911',
	},
	{
		name: 'command palette row',
		family: 'SDK',
		height: '40px',
		padding: '12px · --tl-space-4',
		base: 'its own div, role=option',
		source: 'tldraw ui.css:2504',
	},
	{
		name: 'mention row',
		family: 'mentions',
		height: '40px min',
		padding: '12px',
		base: 'menu row',
		source: 'mentions.css:43',
	},
	{
		name: 'comment list item',
		family: 'commenting',
		height: 'content',
		padding: '12px',
		base: 'its own button',
		source: 'comments.css:807',
	},
	{
		name: 'sidebar file row',
		family: 'dotcom',
		height: '36px',
		padding: '8px left · 4px right',
		base: 'its own div',
		source: 'sidebar.module.css:815',
	},
	{
		name: 'workspace switcher item',
		family: 'dotcom',
		height: '40px',
		padding: '12px',
		base: 'Radix DropdownMenu.Item',
		source: 'sidebar.module.css:550',
	},
	{
		name: 'workspace member row',
		family: 'dotcom',
		height: '36px',
		padding: '0 on the row',
		base: 'its own div',
		source: 'dialogs.module.css:258',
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
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 760px; }
.stats { display: flex; gap: 32px; flex-wrap: wrap; }
.stat__n { font-size: 28px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-accent] .stat__n { color: var(--tl-color-warning, #cb4b16); }
.stat__label { font-size: 12px; color: var(--tl-color-text-3); }
.grid--wide { grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); }
.rowStage { width: 260px; text-align: left; position: relative; }
.paletteStage { position: relative; width: 300px; height: auto; max-height: none; text-align: left; }
.editorStage { position: relative; width: 100%; height: 320px; border-radius: 4px; overflow: hidden; }
.fixedStage { position: relative; width: 100%; height: 140px; transform: translateZ(0); }
.fixedStage__anchor { position: absolute; top: 0; left: 4px; width: 1px; height: 1px; }
.sidebarStage { width: 260px; background: var(--tla-color-sidebar); padding: 4px; border-radius: 6px; text-align: left; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; width: 100%; max-width: 1100px; }
.matrix th, .matrix td { text-align: left; padding: 6px 14px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
`
