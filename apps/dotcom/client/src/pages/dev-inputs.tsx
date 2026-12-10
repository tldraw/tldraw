/* eslint-disable tldraw/jsx-no-literals */
import { CommentComposer } from '@tldraw/commenting'
import { LibrariesSearch, RenameInput } from '@tldraw/libraries'
import { ReactNode } from 'react'
import { Helmet } from 'react-helmet-async'
import { TLComponents, Tldraw, TldrawUiButton, TldrawUiInput, useActions } from 'tldraw'
import 'tldraw/tldraw.css'
import { TlaMenuSwitch } from '../tla/components/tla-menu/tla-menu'
import '../tla/styles/tla.css'
import { assetUrls } from '../utils/assetUrls'
import { GRACE, noop } from './dev-comment-fixtures'
import { AdminScope, Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders, MinimalEditorHarness } from './dev-editor-harness'
import { EDITOR_WITHOUT_UI } from './dev-editor-without-ui'
import adminStyles from './admin/admin.module.css'

/**
 * Dev-only inventory of every text-input surface in the dotcom app. Inputs
 * diverge by SCARCITY: TldrawUiInput is one narrow editable-text field, so raw
 * <input>/<textarea> appear wherever a native capability it lacks is needed.
 * Every call site is shown — nothing filtered.
 *
 * Serves tldraw/tldraw#9191. Route: /dev/components/inputs.
 */

const Section = ({
	title,
	note,
	children,
}: {
	title: string
	note: string
	children: ReactNode
}) => (
	<section className="section">
		<h2 className="section__title">{title}</h2>
		<p className="section__note">{note}</p>
		<div className="grid">{children}</div>
	</section>
)

/** Renders a raw input element faithfully by kind. */
const RawInput = ({ el, placeholder }: { el: RawKind; placeholder?: string }): ReactNode => {
	// The sharing toggle is a real TlaMenuSwitch (a styled switch), not a bare
	// checkbox — render the actual component so the preview matches the app.
	if (el === 'switch') return <TlaMenuSwitch id="inp-sharing-switch" checked onChange={() => {}} />
	if (el === 'textarea')
		return (
			<textarea
				placeholder={placeholder}
				className="rawInput"
				style={{ minHeight: 44, resize: 'vertical' }}
			/>
		)
	return (
		<input
			type={el === 'email' ? 'email' : 'text'}
			inputMode={el === 'numeric' ? 'numeric' : undefined}
			placeholder={placeholder}
			className="rawInput"
		/>
	)
}

const AdminField = ({ el, placeholder }: { el: AdminKind; placeholder?: string }): ReactNode => {
	if (el === 'checkbox') return <input type="checkbox" defaultChecked />
	if (el === 'radio')
		return (
			<label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
				<input type="radio" name="admin-mode" defaultChecked />
				<span>Allowlist</span>
			</label>
		)
	if (el === 'textarea')
		return <textarea className={adminStyles.searchInput} rows={4} placeholder={placeholder} />
	return <input type="text" className={adminStyles.searchInput} placeholder={placeholder} />
}

const AdminInput = ({ el, placeholder }: { el: AdminKind; placeholder?: string }): ReactNode => (
	<AdminScope>
		<AdminField el={el} placeholder={placeholder} />
	</AdminScope>
)

function OpenCommandPaletteButton() {
	const actions = useActions()
	return (
		<div className="paletteOpener">
			<TldrawUiButton
				type="normal"
				onClick={() => actions['open-command-palette'].onSelect('unknown')}
			>
				Open the command palette
			</TldrawUiButton>
		</div>
	)
}

const PALETTE_COMPONENTS: TLComponents = {
	...EDITOR_WITHOUT_UI,
	InFrontOfTheCanvas: OpenCommandPaletteButton,
}

/** Opened on a click: on mount, the palette focuses its input and scrolls the page to it. */
function CommandPaletteEditor() {
	return (
		<div className="editorStage">
			<Tldraw assetUrls={assetUrls} components={PALETTE_COMPONENTS} />
		</div>
	)
}

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Input inventory — dev</title>
			</Helmet>
			<style>{PAGE_CSS + SPECIMEN_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Input inventory</h1>
					<p className="page__lede">
						Every text-input surface in the dotcom app. Inputs diverge by capability, not pixels:
						TldrawUiInput is one narrow editable-text field, so raw inputs appear wherever a native
						attribute it can&rsquo;t express is needed. Each raw card flags that missing capability.
					</p>
				</header>

				<section className="section">
					<h2 className="section__title">Coverage matrix</h2>
					<p className="section__note">
						Where TldrawUiInput suffices, and where the app drops to a raw element — and why.
					</p>
					<table className="matrix">
						<thead>
							<tr>
								<th>case</th>
								<th>native need</th>
								<th>TldrawUiInput?</th>
							</tr>
						</thead>
						<tbody>
							{MATRIX.map((r) => (
								<tr key={r[0]} data-gap={r[2].startsWith('✗') || undefined}>
									<td>{r[0]}</td>
									<td>{r[1]}</td>
									<td>{r[2]}</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>

				<Section
					title={`TldrawUiInput — all ${SDK_INPUTS.length} call sites`}
					note="The SDK's editable single-line text field (custom Enter=onComplete / Escape=onCancel, not native onChange). Rendered live."
				>
					{SDK_INPUTS.map((i) => (
						<Specimen key={i.source} label={i.label} code={i.code} meta={i.meta} source={i.source}>
							<TldrawUiInput
								defaultValue={i.defaultValue}
								placeholder={i.placeholder}
								className="demoInput"
							/>
						</Specimen>
					))}
				</Section>

				<Section
					title={`Raw <input> / <textarea> — all ${RAW_INPUTS.length}`}
					note="Each is raw because it needs exactly what TldrawUiInput lacks. Rendered with real native attributes; meta names the missing capability."
				>
					{RAW_INPUTS.map((i) => (
						<Specimen key={i.source} label={i.label} code={i.code} meta={i.meta} source={i.source}>
							<RawInput el={i.el} placeholder={i.placeholder} />
						</Specimen>
					))}
				</Section>

				<Section
					title="SDK and package inputs"
					note="The libraries package builds on TldrawUiInput. The SDK's own command palette drops to a raw input, because TldrawUiInput forwards only aria-label and a combobox needs role, aria-expanded, aria-controls and aria-activedescendant. The comment packages bring a tiptap editor."
				>
					<Specimen
						label="RenameInput"
						code={`<RenameInput defaultValue onComplete onCancel />`}
						meta="libraries · TldrawUiInput · 40px · Enter commits, Escape cancels, blur commits"
						source="@tldraw/libraries ui/rename-input.tsx"
					>
						<IsolationProviders>
							<div className="composerStage">
								<RenameInput defaultValue="Wireframing" onComplete={noop} onCancel={noop} />
							</div>
						</IsolationProviders>
					</Specimen>
					<Specimen
						label="LibrariesSearch"
						code={`<LibrariesSearch label placeholder onClose />`}
						meta="libraries · TldrawUiInput · 32px in the panel header · query held in editor state"
						source="@tldraw/libraries canvas/libraries-search.tsx"
					>
						<IsolationProviders>
							<MinimalEditorHarness height={56} bare>
								<div className="tlui-libraries-panel__header searchStage">
									<LibrariesSearch label="Search" placeholder="Search libraries" onClose={noop} />
								</div>
							</MinimalEditorHarness>
						</IsolationProviders>
					</Specimen>
					<Specimen
						label="CommentComposer"
						code={`<CommentComposer author placeholder />`}
						meta="tiptap · @-mentions · Enter sends"
						source="@tldraw/commenting ui/comment-composer.tsx"
					>
						<IsolationProviders>
							<div className="composerStage">
								<CommentComposer author={GRACE} placeholder="Add a comment" />
							</div>
						</IsolationProviders>
					</Specimen>
					<div className="gridSpan">
						<Specimen
							label="command palette input"
							code={`<input className="tlui-input tlui-command-palette__input" role="combobox" aria-activedescendant>`}
							meta="SDK · raw input wearing TldrawUiInput's class · 40px row · combobox ARIA · raw onKeyDown · click to open"
							source="tldraw CommandPalette/CommandPaletteShell.tsx:447"
						>
							<CommandPaletteEditor />
						</Specimen>
					</div>
				</Section>

				<Section
					title={`Admin panel — all ${ADMIN_INPUTS.length}`}
					note="The admin panel is on its own internal design language (--admin-* tokens in admin.module.css), not the dotcom one. Its text fields and the allowlist textarea share one .searchInput class; checkboxes and radios are native. Rendered live with the real classes."
				>
					{ADMIN_INPUTS.map((i) => (
						<Specimen key={i.source} label={i.label} code={i.code} meta={i.meta} source={i.source}>
							<AdminInput el={i.el} placeholder={i.placeholder} />
						</Specimen>
					))}
				</Section>
			</div>
		</div>
	)
}

type RawKind = 'text' | 'email' | 'numeric' | 'switch' | 'textarea'

const SDK_INPUTS: ReadonlyArray<{
	label: string
	code: string
	meta: string
	source: string
	placeholder?: string
	defaultValue?: string
}> = [
	{
		label: 'sidebar search',
		code: 'placeholder · onValueChange · autoFocus · autoSelect',
		meta: 'search box',
		source: 'TlaSidebarSearch:87',
		placeholder: 'Search files…',
	},
	{
		label: 'inline file rename',
		code: 'defaultValue · onComplete · onCancel',
		meta: 'inline rename',
		source: 'TlaSidebarInlineInput:53',
		defaultValue: 'My file',
	},
	{
		label: 'create workspace',
		code: 'value · onValueChange · onComplete · placeholder',
		meta: 'workspace name',
		source: 'CreateWorkspaceDialog:65',
		placeholder: 'Workspace name',
	},
	{
		label: 'rename workspace',
		code: 'defaultValue · onValueChange',
		meta: 'settings rename',
		source: 'WorkspaceSettingsDialog:342',
		defaultValue: 'Acme Inc',
	},
	{
		label: 'rename current file',
		code: 'value · onValueChange · autoFocus · autoSelect',
		meta: 'editor file name',
		source: 'TlaEditorTopLeftPanel:407',
		defaultValue: 'Untitled',
	},
]

const RAW_INPUTS: ReadonlyArray<{
	label: string
	el: RawKind
	code: string
	meta: string
	source: string
	placeholder?: string
}> = [
	{
		label: 'sharing toggle',
		el: 'switch',
		code: '<TlaMenuSwitch> (wraps type="checkbox" role="switch")',
		meta: 'real TlaMenuSwitch — not a text field',
		source: 'tla-menu.tsx:260',
	},
	{
		label: 'sign-in email',
		el: 'email',
		code: 'type="email" name="identifier"',
		meta: 'needs type + name (Clerk form) · focus border text-0 in .authContainer (#11426)',
		source: 'TlaSignInDialog:262',
		placeholder: 'you@example.com',
	},
	{
		label: 'verification code',
		el: 'numeric',
		code: 'type="text" inputMode="numeric"',
		meta: 'needs inputMode · focus border text-0 in .authContainer (#11426)',
		source: 'TlaSignInDialog:435',
		placeholder: '123456',
	},
	{
		label: 'feedback',
		el: 'textarea',
		code: '<textarea defaultValue · onInput · ref>',
		meta: 'multi-line — TldrawUiInput is input-only',
		source: 'SubmitFeedbackDialog:159',
		placeholder: 'Tell us more…',
	},
]

type AdminKind = 'text' | 'checkbox' | 'radio' | 'textarea'

const ADMIN_INPUTS: ReadonlyArray<{
	label: string
	el: AdminKind
	code: string
	meta: string
	source: string
	placeholder?: string
}> = [
	{
		label: 'user lookup',
		el: 'text',
		code: '<input type="text" ref .searchInput>',
		meta: 'imperative ref + Enter',
		source: 'admin/UsersSection.tsx:274',
		placeholder: 'Email or ID',
	},
	{
		label: 'delete user',
		el: 'text',
		code: '<input type="text" ref .searchInput>',
		meta: 'ref read',
		source: 'admin/UsersSection.tsx:409',
		placeholder: 'User ID or Email',
	},
	{
		label: 'durable object lookup',
		el: 'text',
		code: '<input value onChange .searchInput disabled>',
		meta: 'controlled · Enter · disabled while running',
		source: 'admin/FilesSection.tsx:308',
		placeholder: 'Durable object id (64-char hex) or room slug',
	},
	{
		label: 'file lookup',
		el: 'text',
		code: '<input value onChange .searchInput>',
		meta: 'controlled · Enter · opens a file page where delete, download, undelete, assets and stats take the id as a prop',
		source: 'admin/FilesSection.tsx:57',
		placeholder: 'File ID or URL',
	},
	{
		label: 'welcome template',
		el: 'text',
		code: '<input type="text" ref .searchInput>',
		meta: 'ref read',
		source: 'admin/WorkspacesSection.tsx:116',
		placeholder: 'Published file ID',
	},
	{
		label: 'flag toggle',
		el: 'checkbox',
		code: '<input type="checkbox">',
		meta: 'native, inside .featureFlagLabel',
		source: 'admin/FlagsSection.tsx:186',
	},
	{
		label: 'flag toggle (rollout)',
		el: 'checkbox',
		code: '<input type="checkbox" style={{ cursor }}>',
		meta: 'native, inline-styled label',
		source: 'admin/FlagsSection.tsx:423',
	},
	{
		label: 'flag audience mode',
		el: 'radio',
		code: '<input type="radio" name="{flag}-mode">',
		meta: 'native, inline-styled label',
		source: 'admin/FlagsSection.tsx:331',
	},
	{
		label: 'flag allowlist',
		el: 'textarea',
		code: '<textarea rows={4} .searchInput aria-label>',
		meta: 'a textarea wearing the text-field class',
		source: 'admin/FlagsSection.tsx:364',
		placeholder: 'One email per line, e.g. someone@tldraw.com',
	},
	{
		label: 'rollout percent',
		el: 'text',
		code: '<input type="text" value={pct} .searchInput>',
		meta: 'a number held in a text field — no type="number" / inputMode',
		source: 'admin/FlagsSection.tsx:450',
	},
]

const MATRIX: ReadonlyArray<readonly [string, string, string]> = [
	['inline rename / file name', 'editable text + Enter/Esc', '✓ TldrawUiInput'],
	['search box', 'editable text', '✓ TldrawUiInput'],
	['email (sign-in)', 'type=email · name · required', '✗ no type / name / required'],
	['verification code', 'inputMode=numeric', '✗ no inputMode'],
	['feedback', '<textarea> (multi-line)', '✗ single-line input only'],
	['sharing toggle', 'type=checkbox · role=switch', '✗ not a text field'],
	['library rename / search', 'editable text + Enter/Esc', '✓ TldrawUiInput'],
	[
		'command palette',
		'combobox ARIA · aria-activedescendant · raw onKeyDown',
		'✗ forwards only aria-label',
	],
	['comment composer', 'rich text · @-mentions · Enter sends', '— its own tiptap editor'],
	['admin panel', 'its own design language (.searchInput)', '— separate system (internal)'],
]

const PAGE_CSS = `
.composerStage { width: 280px; text-align: left; }
.searchStage { width: 336px; }
.editorStage { position: relative; width: 100%; height: 320px; border-radius: 4px; overflow: hidden; text-align: left; }
.gridSpan { grid-column: 1 / -1; }
.paletteOpener { position: absolute; left: 12px; bottom: 12px; pointer-events: auto; }
.page {
	min-height: 100vh;
	background: var(--tl-color-background);
	color: var(--tl-color-text);
	font-family: var(--tla-font-ui);
	padding: 24px 40px 80px;
	box-sizing: border-box;
}
.page__header { max-width: 720px; margin-bottom: 40px; }
.page__title { font-size: 28px; font-weight: 700; margin: 0 0 12px; }
.page__lede { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0; }
.section { margin-bottom: 56px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 24px; max-width: 720px; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; }
.matrix th, .matrix td { text-align: left; padding: 6px 18px 6px 0; border-bottom: 1px solid var(--tl-color-divider); }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix tr[data-gap] td:last-child { color: var(--tl-color-warning, #cb4b16); }
.page__footer { max-width: 720px; font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); border-top: 1px solid var(--tl-color-divider); padding-top: 20px; }
.demoInput, .rawInput { font-family: var(--tla-font-ui); font-size: 13px; padding: 6px 8px; border: 1px solid var(--tl-color-muted-1); border-radius: var(--tl-radius-2); background: var(--tl-color-panel); color: var(--tl-color-text); width: 100%; box-sizing: border-box; }
.rawSwitch { width: 36px; height: 20px; }
`
