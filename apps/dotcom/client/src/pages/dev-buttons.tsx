/* eslint-disable tldraw/jsx-no-literals */
import { EmojiPicker, ReactionPicker, SendButton } from '@tldraw/commenting'
import {
	InMemoryLibrarySource,
	LibrariesPanelButton,
	LibraryRecordType,
	LibraryMenuItem,
	LibrarySectionHeader,
} from '@tldraw/libraries'
import { DropdownMenu as _DropdownMenu } from 'radix-ui'
import { ReactNode, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import { TldrawUiButton } from 'tldraw'
import 'tldraw/tldraw.css'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaCtaButton } from '../tla/components/TlaCtaButton/TlaCtaButton'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import { TlaSidebarDotDevLink } from '../tla/components/TlaSidebar/components/TlaSidebarDotDevLink'
import { TlaSidebarFeedbackButton } from '../tla/components/TlaSidebar/components/TlaSidebarFeedbackButton'
import { TlaSidebarMcpLink } from '../tla/components/TlaSidebar/components/TlaSidebarMcpLink'
import { TlaSidebarActionButton } from '../tla/components/TlaSidebar/components/TlaSidebarWorkspaceActions'
import { AdminButton } from './admin/AdminButton'
import { AdminScope } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders, MinimalEditorHarness } from './dev-editor-harness'
import authStyles from '../tla/components/dialogs/auth.module.css'
import dialogStyles from '../tla/components/dialogs/dialogs.module.css'
import inviteStyles from '../tla/components/dialogs/TlaInviteDialog.module.css'
import menuStyles from '../tla/components/tla-menu/menu.module.css'
import topStyles from '../tla/components/TlaEditor/top.module.css'
import notificationStyles from '../tla/components/TlaSidebar/components/notifications.module.css'
import sidebarStyles from '../tla/components/TlaSidebar/sidebar.module.css'
import '../tla/styles/tla.css'

/**
 * Dev-only inventory of every button in the dotcom app, rendered together so
 * the styling divergences are visible at a glance. Each specimen renders the
 * real component / real CSS-module class (no reconstruction), inside the app's
 * own theme container so all `--tl-*` / `--tla-*` tokens resolve as in prod.
 *
 * Serves the design-system button work: tldraw/tldraw#9194 (fold TlaCtaButton),
 * #9193 (consolidate button CSS), #9190 (raw buttons). Route: /dev/buttons.
 */

/** One labelled button specimen with a mono caption of its divergent props. */
const Specimen = ({
	label,
	code,
	meta,
	source,
	mock,
	children,
}: {
	label: string
	/** The literal JSX / props used to render this specimen. */
	code?: string
	meta: string
	/** Where this button's styling is defined and which component renders it. */
	source?: string
	/** True when the stage is a representation rather than a live render. */
	mock?: boolean
	children: ReactNode
}): ReactNode => (
	<div className="specimen">
		<span className="specimen__badge" data-mock={mock || undefined}>
			{mock ? 'mock' : 'live'}
		</span>
		<div className="specimen__stage">{children}</div>
		<div className="specimen__label">{label}</div>
		{code && <div className="specimen__code">{code}</div>}
		<div className="specimen__meta">{meta}</div>
		{source && <div className="specimen__source">{source}</div>}
	</div>
)

const Section = ({
	title,
	note,
	api,
	source,
	children,
}: {
	title: string
	note: string
	/** The props the component accepts (its public API). */
	api?: string
	/** Where the component is defined and which files render it. */
	source?: string
	children: ReactNode
}) => (
	<section className="section">
		<h2 className="section__title">{title}</h2>
		<p className="section__note">{note}</p>
		{(api || source) && (
			<div className="section__api">
				{api && (
					<div>
						<span className="k">props</span>
						{api}
					</div>
				)}
				{source && (
					<div>
						<span className="k">source</span>
						{source}
					</div>
				)}
			</div>
		)}
		<div className="grid">{children}</div>
	</section>
)

/**
 * Without a portal, the menu's position: fixed wrapper is held in the stage by its transform.
 * Collision checks measure the viewport, so with them on the menu flips above an off-screen stage.
 */
function LibraryMenuStage() {
	return (
		<IsolationProviders>
			<div className="menuStage">
				<_DropdownMenu.Root open modal={false}>
					<_DropdownMenu.Trigger asChild>
						<span className="menuStage__anchor" />
					</_DropdownMenu.Trigger>
					<_DropdownMenu.Content
						className="tlui-menu tlui-libraries-menu"
						side="bottom"
						align="start"
						avoidCollisions={false}
					>
						<LibraryMenuItem label="Details" onClick={noop} />
						<LibraryMenuItem label="Copy to" detail="Acme" onClick={noop} />
					</_DropdownMenu.Content>
				</_DropdownMenu.Root>
			</div>
		</IsolationProviders>
	)
}

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			// .tl-container is the editor's flex, full-height, overflow-hidden layout root.
			// Override it so this dev page is a normal scrollable block.
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Button inventory — dev</title>
			</Helmet>
			<style>{PAGE_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">Button inventory</h1>
						<p className="page__lede">
							Every button in the dotcom app, rendered together. The point is to see where the
							styling diverges — height, radius, weight, fill mechanism, and hover token are
							annotated under each. Real components and real CSS classes, so divergences are real.
						</p>
					</header>

					{/* The punchline: the divergence matrix. */}
					<section className="section">
						<h2 className="section__title">Divergence matrix</h2>
						<p className="section__note">
							An &ldquo;accent solid button&rdquo; exists in three different geometries (rows 1–3).
						</p>
						<table className="matrix">
							<thead>
								<tr>
									<th>button</th>
									<th>height</th>
									<th>radius</th>
									<th>weight</th>
									<th>fill</th>
									<th>hover</th>
								</tr>
							</thead>
							<tbody>
								{MATRIX.map((r) => (
									<tr key={r[0]} data-accent={r[6] === 'accent' || undefined}>
										<td>{r[0]}</td>
										<td>{r[1]}</td>
										<td>{r[2]}</td>
										<td>{r[3]}</td>
										<td>{r[4]}</td>
										<td>{r[5]}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<Section
						title="TlaButton — the app primitive"
						note="One component, prop axes: variant (primary / secondary / cta) × ghost × big. Note that variant='cta' here is the stub: identical to primary except font-weight 600."
						api="variant?: 'primary' | 'secondary' | 'cta', ghost?, big?, isLoading?, icon? (UNUSED — no call site passes it), iconRight? (2 uses), iconRightClassName? (1 use) — plus all native <button> attributes (onClick, disabled, type, …)"
						source="defined in tla/components/TlaButton/TlaButton.tsx · used in ~10 files: WorkspaceSettingsDialog, TlaInviteExpiredDialog, TlaFileShareMenu (export / publish tabs), ErrorPage, StoreErrorScreen, admin, MaybeForceUserRefresh, TlaRootProviders"
					>
						<Specimen
							label="variant='primary'"
							code={`<TlaButton variant="primary">`}
							meta="h32 · r4 · w500 · fill primary · hover primary-hover"
						>
							<TlaButton variant="primary">Continue</TlaButton>
						</Specimen>
						<Specimen
							label="variant='secondary'"
							code={`<TlaButton variant="secondary">`}
							meta="h32 · r4 · w500 · secondary bg + border · hover secondary-hover"
						>
							<TlaButton variant="secondary">Cancel</TlaButton>
						</Specimen>
						<Specimen
							label="variant='cta' (stub)"
							code={`<TlaButton variant="cta">`}
							meta="h32 · r4 · w600 · fill primary · hover primary-hover ⚠ = primary + bold"
						>
							<TlaButton variant="cta">Get started</TlaButton>
						</Specimen>
						<Specimen
							label="variant='primary' big"
							code={`<TlaButton variant="primary" big>`}
							meta="h36 · r6 · w500 — note radius jumps 4→6"
						>
							<TlaButton variant="primary" big>
								Continue
							</TlaButton>
						</Specimen>
						<Specimen
							label="variant='primary' ghost"
							code={`<TlaButton variant="primary" ghost>`}
							meta="transparent · text primary · hover muted halo"
						>
							<TlaButton variant="primary" ghost>
								Continue
							</TlaButton>
						</Specimen>
						<Specimen
							label="variant='secondary' ghost"
							code={`<TlaButton variant="secondary" ghost>`}
							meta="transparent · text secondary · no border"
						>
							<TlaButton variant="secondary" ghost>
								Cancel
							</TlaButton>
						</Specimen>
						<Specimen
							label="isLoading"
							code={`<TlaButton variant="primary" isLoading>`}
							meta="spinner swaps in; onClick suppressed"
						>
							<TlaButton variant="primary" isLoading>
								Saving
							</TlaButton>
						</Specimen>
					</Section>

					<Section
						title="TlaCtaButton — the separate CTA component (#9194)"
						note="A whole second component for the prominent call-to-action. Fills via a ::before pseudo-element (not background-color) so it can layer over the canvas. This is the real CTA — bigger and heavier than TlaButton's cta stub above."
						api="canvas?, secondary? — plus all native <button> attributes. Note: no variant/size/icon props — a different, smaller API than TlaButton, for overlapping intent."
						source="defined in tla/components/TlaCtaButton/TlaCtaButton.tsx · used in 5 files: TlaSignInDialog, TlaLegalAcceptance, TlaEditorTopRightPanel, TlaHistorySnapshotEditor, TlaFileError"
					>
						<Specimen
							label="<TlaCtaButton>"
							code={`<TlaCtaButton>`}
							meta="h36 · r6 (::before) · w600 · pad 0 16 · hover primary-hover"
						>
							<TlaCtaButton>
								<span>Get started</span>
							</TlaCtaButton>
						</Specimen>
						<Specimen
							label="canvas"
							code={`<TlaCtaButton canvas>`}
							meta="+ ::after background halo so it reads over the infinite canvas"
						>
							<TlaCtaButton canvas>
								<span>Share</span>
							</TlaCtaButton>
						</Specimen>
						<Specimen
							label="in the legal dialog"
							code={`<div className={styles.legalContainer}><TlaCtaButton>`}
							meta="black: .legalContainer swaps --tl-color-primary to text-0 (#11426) · the sign-in dialog swaps only selected and focus, so its CTA stays blue"
							source="auth.module.css:11 · TlaLegalAcceptance.tsx:64"
						>
							<div className={authStyles.legalContainer}>
								<TlaCtaButton className={authStyles.authCtaButton}>
									<span>Accept and continue</span>
								</TlaCtaButton>
							</div>
						</Specimen>
						<Specimen
							label="secondary"
							code={`<TlaCtaButton secondary>`}
							meta="muted ::before + border · text-0 · hover muted-1"
						>
							<TlaCtaButton secondary>
								<span>Maybe later</span>
							</TlaCtaButton>
						</Specimen>
					</Section>

					<Section
						title="TlaSidebarActionButton — the sidebar row"
						note="The .sidebarActionButton class, now wrapped in an exported component (#9565) so the Clear search row reuses the workspace-action row. TlaSidebarSearch still writes the same classNames by hand."
						api="icon?: string · label: ReactNode · onClick · testId"
						source="TlaSidebarWorkspaceActions.tsx:56 · used by TlaSidebarWorkspaceActions (×2), TlaSidebarRecentFiles · raw class still in TlaSidebarSearch.tsx:85"
					>
						<Specimen
							label="with icon"
							code={`<TlaSidebarActionButton icon="edit" label="New file" />`}
							meta="h36 · no border · gap6 · hover ::after muted-2"
							source="TlaSidebarWorkspaceActions.tsx:40"
						>
							<TlaSidebarActionButton
								icon="edit"
								label="New file"
								onClick={noop}
								testId="dev-new-file"
							/>
						</Specimen>
						<Specimen
							label="label only"
							code={`<TlaSidebarActionButton label="Clear search" />`}
							meta="shown under search results"
							source="TlaSidebarRecentFiles.tsx:118"
						>
							<TlaSidebarActionButton
								label="Clear search"
								onClick={noop}
								testId="dev-clear-search"
							/>
						</Specimen>
					</Section>

					<Section
						title="SDK TldrawUiButton + a bespoke class"
						note="The newest buttons start from the SDK icon button and restyle it with a CSS-module class, rather than using TlaButton or a raw <button>. The sidebar ones size themselves to 36px against the SDK button's 40px; the top-bar toggles keep 40px."
						api="TldrawUiButton type='icon' (title, tooltip, aria-pressed, …) + className"
					>
						<Specimen
							label="notifications trigger"
							code={`<TldrawUiButton type="icon" className={styles.sidebarCreateFileButton}>`}
							meta="borrows the new-file button's class · unread dot is notifications.module.css .badge"
							source="TlaSidebarNotificationsButton.tsx:40"
						>
							<TldrawUiButton
								type="icon"
								className={sidebarStyles.sidebarCreateFileButton}
								title="Notifications"
								style={{ position: 'relative' }}
							>
								<TlaIcon icon="notification" />
								<span className={notificationStyles.badge} />
							</TldrawUiButton>
						</Specimen>
						<Specimen
							label="comments sidebar toggle"
							code={`<TldrawUiButton type="icon" className={styles.topRightIconButton} aria-pressed>`}
							meta="40px chip on the canvas colour · 8px literal radius · open = muted-2 ::after + text-1"
							source="TlaEditorTopRightPanel.tsx:134 · top.module.css:227"
						>
							<div style={{ display: 'flex', gap: 8 }}>
								<TldrawUiButton
									type="icon"
									className={topStyles.topRightIconButton}
									aria-pressed={false}
									title="Comments"
								>
									<TlaIcon icon="comment" />
								</TldrawUiButton>
								<TldrawUiButton
									type="icon"
									className={topStyles.topRightIconButton}
									aria-pressed
									title="Comments (open)"
								>
									<TlaIcon icon="comment" />
								</TldrawUiButton>
							</div>
						</Specimen>
						<Specimen
							label="feedback"
							code={`<TldrawUiButton type="icon" className={cn(styles.sidebarCreateFileButton, styles.sidebarFeedbackButton)}>`}
							meta="also borrows the new-file button's class · opens SubmitFeedbackDialog"
							source="TlaSidebarFeedbackButton.tsx"
						>
							<TlaSidebarFeedbackButton />
						</Specimen>
						<Specimen
							label="libraries toggle"
							code={`<TldrawUiButton type="icon" className={cn(styles.topLeftMainMenuTrigger, styles.librariesButton)} aria-pressed>`}
							meta="borrows the main-menu trigger's class · a local copy of the package's LibrariesPanelButton"
							source="TlaEditorTopLeftPanel.tsx · LibrariesPanelButton (local) · top.module.css"
						>
							<div style={{ display: 'flex', gap: 8 }}>
								<TldrawUiButton
									type="icon"
									className={`${topStyles.topLeftMainMenuTrigger} ${topStyles.librariesButton}`}
									aria-pressed={false}
									title="Libraries"
								>
									<TlaIcon icon="library-strong" />
								</TldrawUiButton>
								<TldrawUiButton
									type="icon"
									className={`${topStyles.topLeftMainMenuTrigger} ${topStyles.librariesButton}`}
									aria-pressed
									title="Libraries (open)"
								>
									<TlaIcon icon="library-strong" />
								</TldrawUiButton>
							</div>
						</Specimen>
					</Section>

					<Section
						title="Package buttons: commenting and libraries"
						note="The component packages dotcom renders bring their own buttons. Icon buttons build on TldrawUiButton; the send button, emoji cells, section toggles and menu rows are raw <button>s with the package's own classes."
						api="per component: SendButton label · ReactionPicker onSelect · EmojiPicker selected/onSelect · LibrariesPanelButton (no props) · LibrarySectionHeader onToggleCollapsed"
						source="packages/commenting/src/ui · packages/libraries/src"
					>
						<Specimen
							label="SendButton"
							code={`<SendButton label="Send" disabled? />`}
							meta="raw <button> .tlui-cmt-send · grey while empty"
							source="@tldraw/commenting ui/send-button.tsx"
						>
							<div style={{ display: 'flex', gap: 8 }}>
								<SendButton label="Send" disabled />
								<SendButton label="Send" onClick={noop} />
							</div>
						</Specimen>
						<Specimen
							label="ReactionPicker trigger"
							code={`<ReactionPicker />`}
							meta="TldrawUiButton .tlui-cmt-icon-btn · the card-action style"
							source="@tldraw/commenting ui/reaction-picker.tsx"
						>
							<ReactionPicker onSelect={noop} />
						</Specimen>
						<Specimen
							label="EmojiPicker cell"
							code={`<EmojiPicker selected={['👍']} />`}
							meta="raw <button> per emoji · 40×40 · pressed when selected"
							source="@tldraw/commenting ui/emoji-picker.tsx"
						>
							<EmojiPicker selected={['👍']} onSelect={noop} />
						</Specimen>
						<Specimen
							label="LibrariesPanelButton"
							code={`<LibrariesPanelButton />`}
							meta="TldrawUiButton type=icon · inline LibraryIcon · needs an editor"
							source="@tldraw/libraries canvas/libraries-panel-button.tsx"
						>
							<div className="editorStage">
								<MinimalEditorHarness height={48} bare>
									<div className="editorStage__inner">
										<LibrariesPanelButton />
									</div>
								</MinimalEditorHarness>
							</div>
						</Specimen>
						<Specimen
							label="section toggle"
							code={`<LibrarySectionHeader collapsed onToggleCollapsed … />`}
							meta="raw <button> .tlui-libraries-panel__toggle · folds a library"
							source="@tldraw/libraries canvas/library-section-header.tsx"
						>
							<SectionHeaderSpecimen />
						</Specimen>
						<Specimen
							label="menu row"
							code={`<LibraryMenuItem label detail onClick />`}
							meta="raw <button> inside a dropdown item · in a held-open menu"
							source="@tldraw/libraries ui/menu-items.tsx"
						>
							<LibraryMenuStage />
						</Specimen>
					</Section>

					<section className="section">
						<h2 className="section__title">Raw &lt;button&gt;s in the comment packages</h2>
						<table className="matrix">
							<thead>
								<tr>
									<th>file</th>
									<th>raw &lt;button&gt;s</th>
									<th>what</th>
								</tr>
							</thead>
							<tbody>
								{PACKAGE_RAW_BUTTONS.map((b) => (
									<tr key={b.file}>
										<td>{b.file}</td>
										<td>{b.count}</td>
										<td>{b.what}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<Section
						title="AdminButton — the admin panel's own"
						note="The admin panel is on its own internal design language (--admin-* tokens), so it has its own button rather than TlaButton. Rendered inside .adminLayout so the tokens resolve."
						api="variant?: 'primary' | 'secondary' | 'danger' · isLoading?: boolean (renders '…') · native <button> attributes"
						source="pages/admin/AdminButton.tsx:4 · used across pages/admin/*"
					>
						{ADMIN_VARIANTS.map(([variant, isLoading, label]) => (
							<Specimen
								key={`${variant}-${isLoading}`}
								label={isLoading ? `${variant} isLoading` : variant}
								code={`<AdminButton variant="${variant}"${isLoading ? ' isLoading' : ''}>`}
								meta={isLoading ? "children replaced by '…', disabled" : 'admin.module.css .btn'}
							>
								<AdminScope>
									<AdminButton variant={variant} isLoading={isLoading}>
										{label}
									</AdminButton>
								</AdminScope>
							</Specimen>
						))}
					</Section>

					<Section
						title="Bespoke raw <button>s (#9193 / #9190)"
						note="Hand-styled buttons that never adopted a component, each with its own module CSS. Heights and hover treatments diverge from both TlaButton and each other."
						api="none — these are raw <button> elements with a CSS-module class. No component, no variant/loading/icon props; only native <button> attributes. The styling lives in CSS, not a shared API."
					>
						<Specimen
							label=".sidebarLinkButton"
							code={`<ExternalLink className={cn(styles.sidebarLinkButton, styles.hoverable)}>`}
							meta="an <a> styled as a button · siblings use different icon mechanisms (TlaIcon vs TldrawUiIcon)"
							source="sidebar.module.css · rendered by TlaSidebarMcpLink and TlaSidebarDotDevLink"
						>
							<div className="sidebarStage">
								<TlaSidebarMcpLink />
								<TlaSidebarDotDevLink />
							</div>
						</Specimen>
						<Specimen
							label=".sidebarWorkspaceSwitcherTrigger"
							code={`<button className={styles.sidebarWorkspaceSwitcherTrigger}>`}
							meta="h36 · full width"
							source="sidebar.module.css · rendered by TlaSidebarWorkspaceSwitcher"
						>
							<button className={sidebarStyles.sidebarWorkspaceSwitcherTrigger}>Workspace</button>
						</Specimen>
						<Specimen
							label=".inlineButton"
							code={`<button className={styles.inlineButton}>`}
							meta="text · pad 4 0 · w500 · hover UNDERLINE (no fill/height)"
							source="dialogs.module.css · rendered by WorkspaceSettingsDialog"
						>
							<button className={dialogStyles.inlineButton}>Regenerate link</button>
						</Specimen>
						<Specimen
							label=".inlineButton .inlineButtonDanger"
							code={`<button className={cn(styles.inlineButton, styles.inlineButtonDanger)}>`}
							meta="text · color danger · hover underline"
							source="dialogs.module.css · rendered by WorkspaceSettingsDialog"
						>
							<button className={`${dialogStyles.inlineButton} ${dialogStyles.inlineButtonDanger}`}>
								Delete workspace
							</button>
						</Specimen>
						<Specimen
							label=".menuTabsTab"
							code={`<button className={styles.menuTabsTab} data-active>`}
							meta="h40 · tab style · active underline"
							source="tla-menu/menu.module.css · rendered by tla-menu.tsx (TlaMenuTabs)"
						>
							<button className={menuStyles.menuTabsTab} data-active>
								Export
							</button>
						</Specimen>
						<Specimen
							label=".acceptButton"
							code={`<button className={styles.acceptButton}>`}
							meta="width 100% · w500 · cta-hover token (a 4th hover treatment)"
							source="dialogs/TlaInviteDialog.module.css · rendered by TlaInviteDialog"
						>
							<button className={inviteStyles.acceptButton}>Accept invite</button>
						</Specimen>
						<Specimen
							label="global .tla-button-text"
							code={`<button className="tla-button-text">`}
							meta="shared text-button class (cookie consent, etc.)"
							source="global class in tla/styles/tla.css · e.g. rendered by TlaCookieConsent"
						>
							<button className="tla-button-text">Opt out</button>
						</Specimen>
					</Section>
				</div>
			</IsolationProviders>
		</div>
	)
}

const noop = () => {}

const SectionHeaderSpecimen = () => {
	const [source] = useState(
		() =>
			new InMemoryLibrarySource({
				initial: {
					libraries: [LibraryRecordType.create({ name: 'Wireframing' })],
					items: [],
					contents: {},
				},
			})
	)
	const [collapsed, setCollapsed] = useState(false)
	const library = source.getLibraries()[0]
	return (
		<div className="panelStage tlui-libraries-section">
			<LibrarySectionHeader
				source={source}
				library={library}
				collapsed={collapsed}
				onToggleCollapsed={() => setCollapsed((c) => !c)}
				menu={null}
				isRenaming={false}
				onRenameComplete={noop}
				onRenameCancel={noop}
			/>
		</div>
	)
}

const ADMIN_VARIANTS: ReadonlyArray<
	readonly ['primary' | 'secondary' | 'danger', boolean, string]
> = [
	['primary', false, 'Find user'],
	['secondary', false, 'Download'],
	['danger', false, 'Delete'],
	['primary', true, 'Find user'],
]

const PACKAGE_RAW_BUTTONS: ReadonlyArray<{ file: string; count: number; what: string }> = [
	{ file: 'commenting canvas/thread-pin.tsx', count: 1, what: 'the pin on the canvas' },
	{
		file: 'commenting canvas/thread-stack.tsx',
		count: 2,
		what: 'stack badge · the card action covering a stack-list card',
	},
	{ file: 'commenting canvas/cluster-badge.tsx', count: 1, what: 'cluster count badge' },
	{ file: 'commenting canvas/thread-view.tsx', count: 1, what: 'see more (.tlui-cmt-see-more)' },
	{ file: 'commenting ui/send-button.tsx', count: 1, what: 'the send arrow' },
	{ file: 'commenting ui/emoji-picker.tsx', count: 1, what: 'each emoji cell' },
	{
		file: 'mentions mention-list.tsx',
		count: 1,
		what: 'each member row, carrying the SDK menu-row classes',
	},
]

const MATRIX: ReadonlyArray<readonly [string, string, string, string, string, string, string]> = [
	['TlaButton primary', '32px', 'r1 / 4px', '500', 'background-color', 'primary-hover', 'accent'],
	[
		'TlaButton cta (stub)',
		'32px',
		'r1 / 4px',
		'600',
		'background-color',
		'primary-hover',
		'accent',
	],
	['TlaCtaButton', '36px', '6px (::before)', '600', '::before pseudo', 'primary-hover', 'accent'],
	['TlaButton secondary', '32px', 'r1 / 4px', '500', 'background-color', 'secondary-hover', ''],
	['TlaButton big', '36px', 'r2 / 6px', '500', 'background-color', 'primary-hover', 'accent'],
	['TlaCtaButton secondary', '36px', '6px (::before)', '600', '::before pseudo', 'muted-1', ''],
	['.sidebarActionButton', '36px', '—', '—', 'none (::after hover)', 'muted-2 halo', ''],
	[
		'.sidebarCreateFileButton (notifications, feedback)',
		'36px',
		'— / ::after 4px',
		'—',
		'none (::after hover)',
		'muted-0 pill',
		'',
	],
	[
		'.topRightIconButton (comments)',
		'40px',
		'8px literal',
		'—',
		'background',
		'text-1 · muted-2 ::after when open',
		'',
	],
	['.sidebarLinkButton (an <a>)', '36px', '— / ::after', '—', 'none', '::after (.hoverable)', ''],
	[
		'libraries toggle (.topLeftMainMenuTrigger)',
		'40px',
		'— / ::after',
		'—',
		'none',
		'muted-2 ::after',
		'',
	],
	['SendButton (commenting)', '28px', 'r2 / 6px', '—', 'none', 'muted-2 background', ''],
	[
		'ReactionPicker trigger (commenting)',
		'40px',
		'6px literal',
		'—',
		'none',
		'text-1 colour only',
		'',
	],
	[
		'EmojiPicker cell (commenting)',
		'40px',
		'— / ::after',
		'inherit',
		'none',
		'muted-2 ::after',
		'',
	],
	['LibrariesPanelButton (libraries)', '40px', '—', '—', 'none', 'SDK .tlui-button', ''],
	[
		'section toggle (libraries)',
		'32px',
		'r2 / 6px',
		'500',
		'panel pill',
		'muted-2 over the pill',
		'',
	],
	[
		'menu row (libraries)',
		'36px min',
		'— / ::after',
		'inherit',
		'transparent',
		'muted-2 ::after',
		'',
	],
	['AdminButton', '32px', '4px', '550', 'per variant', 'admin-hover / #333', ''],
	['.inlineButton', 'auto', '—', '500', 'none (text)', 'underline', ''],
	['.menuTabsTab', '40px', '—', '—', 'none (text)', 'active underline', ''],
	['.acceptButton', 'auto', '—', '500', 'background-color', 'cta-hover', ''],
]

const PAGE_CSS = `
.page {
	min-height: 100vh;
	background: var(--tl-color-background);
	color: var(--tl-color-text);
	font-family: var(--tla-font-ui);
	padding: 48px 40px 80px;
	box-sizing: border-box;
}
.page__header { max-width: 720px; margin-bottom: 40px; }
.page__title { font-size: 28px; font-weight: 700; margin: 0 0 12px; }
.page__lede { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0; }
.section { margin-bottom: 56px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 720px; }
.section__api { font-size: 11px; font-family: ui-monospace, monospace; line-height: 1.6; color: var(--tl-color-text-1); background: var(--tl-color-low); border: 1px solid var(--tl-color-divider); border-radius: 6px; padding: 10px 12px; margin: 0 0 24px; max-width: 820px; }
.section__api > div { display: flex; gap: 8px; }
.section__api > div + div { margin-top: 4px; }
.section__api .k { color: var(--tl-color-text-3); flex: 0 0 48px; }
.editorStage { width: 100%; height: 48px; }
.editorStage__inner { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: all; }
.panelStage { width: 100%; background: var(--tl-color-panel); border-radius: 6px; text-align: left; }
.sidebarStage { width: 220px; display: flex; flex-direction: column; background: var(--tla-color-sidebar, var(--tl-color-low)); }
.grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
	gap: 20px;
}
.specimen {
	position: relative;
	border: 1px solid var(--tl-color-divider);
	border-radius: 8px;
	padding: 20px 16px 14px;
	background: var(--tl-color-panel);
	display: flex;
	flex-direction: column;
	gap: 12px;
}
.specimen__badge { position: absolute; top: 8px; right: 8px; font-size: 9px; font-family: ui-monospace, monospace; text-transform: uppercase; letter-spacing: 0.04em; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--tl-color-success, #2a9d3c) 16%, transparent); color: var(--tl-color-success, #2a9d3c); }
.menuStage { position: relative; width: 100%; height: 100px; text-align: left; transform: translateZ(0); }
.menuStage__anchor { position: absolute; top: 0; left: 0; width: 1px; height: 1px; }
.specimen__badge[data-mock] { background: color-mix(in srgb, var(--tl-color-text-3) 18%, transparent); color: var(--tl-color-text-3); }
.specimen__stage {
	min-height: 56px;
	display: flex;
	align-items: center;
	justify-content: center;
	background: var(--tl-color-low);
	border-radius: 6px;
	padding: 12px;
}
.specimen__label { font-size: 12px; font-weight: 600; font-family: ui-monospace, monospace; }
.specimen__code { font-size: 11px; line-height: 1.4; color: var(--tl-color-text-1); font-family: ui-monospace, monospace; background: var(--tl-color-low); border-radius: 4px; padding: 5px 7px; white-space: pre-wrap; word-break: break-word; }
.specimen__meta { font-size: 11px; line-height: 1.5; color: var(--tl-color-text-3); font-family: ui-monospace, monospace; }
.specimen__source { font-size: 10px; line-height: 1.5; color: var(--tl-color-text-3); font-family: ui-monospace, monospace; border-top: 1px dashed var(--tl-color-divider); padding-top: 8px; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; }
.matrix th, .matrix td { text-align: left; padding: 6px 14px 6px 0; border-bottom: 1px solid var(--tl-color-divider); }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix tr[data-accent] td:first-child { color: var(--tl-color-primary); font-weight: 600; }
.page__footer { max-width: 720px; font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); border-top: 1px solid var(--tl-color-divider); padding-top: 20px; }
`
