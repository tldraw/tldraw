/* eslint-disable tldraw/jsx-no-literals, react/no-unescaped-entities */
import { Dialog as RadixDialog } from 'radix-ui'
import { ReactNode } from 'react'
import { Helmet } from 'react-helmet-async'
import {
	TldrawUiButton,
	TldrawUiButtonLabel,
	TldrawUiDialogBody,
	TldrawUiDialogCloseButton,
	TldrawUiDialogFooter,
	TldrawUiDialogHeader,
	TldrawUiDialogTitle,
} from 'tldraw'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders } from './dev-editor-harness'

const preventDefault = (e: Event) => e.preventDefault()

/** One real dialog per card: a non-modal Dialog.Root + the real TldrawUiDialog
 * primitives, titled per dialog. The bespoke one isn't a TldrawUiDialog, so it's
 * shown as a note. */
const DialogCard = ({
	name,
	mechanism,
	purpose,
}: {
	name: string
	mechanism: string
	purpose: string
}): ReactNode => {
	if (mechanism === 'bespoke') {
		return (
			<div className="dialogCardStage dialogCardStage--bespoke">
				<div className="bespokeNote">
					<strong>{name}</strong>
					<span>bespoke full-screen overlay — not a TldrawUiDialog</span>
				</div>
			</div>
		)
	}
	return (
		<div className="dialogCardStage">
			<RadixDialog.Root open modal={false}>
				<RadixDialog.Content
					className="tlui-dialog__content"
					onInteractOutside={preventDefault}
					onEscapeKeyDown={preventDefault}
					onOpenAutoFocus={preventDefault}
				>
					<TldrawUiDialogHeader>
						<TldrawUiDialogTitle>{name}</TldrawUiDialogTitle>
						<TldrawUiDialogCloseButton />
					</TldrawUiDialogHeader>
					<TldrawUiDialogBody>{purpose}</TldrawUiDialogBody>
					<TldrawUiDialogFooter className="tlui-dialog__footer__actions">
						<TldrawUiButton type="normal">
							<TldrawUiButtonLabel>Cancel</TldrawUiButtonLabel>
						</TldrawUiButton>
						<TldrawUiButton type="primary">
							<TldrawUiButtonLabel>OK</TldrawUiButtonLabel>
						</TldrawUiButton>
					</TldrawUiDialogFooter>
				</RadixDialog.Content>
			</RadixDialog.Root>
		</div>
	)
}

/** A real dialog, no modal machinery. The Title/CloseButton are Radix Dialog
 * primitives so they need a Dialog.Root, but modal={false} + no Portal keeps it
 * inline (no scroll-lock, no backdrop) — the real dialog UI, resolved open. */
const LiveDialog = (): ReactNode => (
	<div className="dialogStage">
		<RadixDialog.Root open modal={false}>
			<RadixDialog.Content
				className="tlui-dialog__content"
				onInteractOutside={(e) => e.preventDefault()}
				onEscapeKeyDown={(e) => e.preventDefault()}
				onOpenAutoFocus={(e) => e.preventDefault()}
			>
				<TldrawUiDialogHeader>
					<TldrawUiDialogTitle>Rename file</TldrawUiDialogTitle>
					<TldrawUiDialogCloseButton />
				</TldrawUiDialogHeader>
				<TldrawUiDialogBody style={{ maxWidth: 350 }}>
					Give this file a new name. The body is the only part dialogs size differently.
				</TldrawUiDialogBody>
				<TldrawUiDialogFooter className="tlui-dialog__footer__actions">
					<TldrawUiButton type="normal">
						<TldrawUiButtonLabel>Cancel</TldrawUiButtonLabel>
					</TldrawUiButton>
					<TldrawUiButton type="primary">
						<TldrawUiButtonLabel>Rename</TldrawUiButtonLabel>
					</TldrawUiButton>
				</TldrawUiDialogFooter>
			</RadixDialog.Content>
		</RadixDialog.Root>
	</div>
)

/**
 * Dev-only inventory of the dotcom app's dialogs. The healthiest family: nearly
 * every dialog uses the SDK TldrawUiDialog primitive, so the divergence is not
 * structural but CONFIGURATIONAL — the body maxWidth is hand-set per dialog with
 * no shared size convention — plus one justified bespoke exception.
 *
 * Serves tldraw/tldraw#9199 (misc design-system cleanups). Route:
 * /dev/components/dialogs.
 */

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Dialog inventory — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">Dialog inventory</h1>
						<p className="page__lede">
							Every dialog in the dotcom app. Unlike buttons / inputs / type, this family is well
							consolidated: almost all use the SDK <code>TldrawUiDialog</code> primitive. The
							divergence is configurational — inconsistent body widths — plus one justified bespoke
							modal.
						</p>
					</header>

					<section className="section">
						<h2 className="section__title">Adoption</h2>
						<p className="section__note">
							{SDK_COUNT} of {DIALOGS.length} dialogs compose the SDK <code>TldrawUiDialog*</code>{' '}
							parts. One is bespoke (and documented).
						</p>
						<div className="stats">
							<Stat n={String(SDK_COUNT)} label="use TldrawUiDialog primitive" good />
							<Stat n={String(DIALOGS.length - SDK_COUNT)} label="bespoke modal (justified)" />
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">The SDK primitive — anatomy</h2>
						<p className="section__note">
							<code>TldrawUiDialog</code> is a Radix-based compound:{' '}
							<code>Header › Title + CloseButton</code>, <code>Body</code>, <code>Footer</code>.
							Below is the real thing — actual <code>TldrawUiDialog*</code> primitives, rendered
							open (non-modal so it sits in the page instead of taking it over).
						</p>
						<LiveDialog />
						<div className="section__api" style={{ marginTop: 20 }}>
							<div>
								<span className="k">parts</span>
								TldrawUiDialogHeader, TldrawUiDialogTitle, TldrawUiDialogCloseButton,
								TldrawUiDialogBody, TldrawUiDialogFooter
							</div>
							<div>
								<span className="k">opened</span>
								via the editor's dialogs manager (addDialog / useDialogs) — portalled by Radix
							</div>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Props in use</h2>
						<p className="section__note">
							The parts have a tiny API; the only behavioural prop lives in the open call.
						</p>
						<div className="section__api">
							<div>
								<span className="k">parts</span>
								className + children + style (Body / Title) — that's the whole surface. Footer
								consistently uses className="tlui-dialog__footer__actions".
							</div>
							<div>
								<span className="k">width</span>
								body width set two ways — style={'{{'} maxWidth {'}}'} (7) vs className (8); see
								below
							</div>
						</div>
						<div className="section__api" style={{ marginTop: 12 }}>
							<div>
								<span className="k">open</span>
								addDialog({'{'} id, component, onClose?, preventBackgroundClose? {'}'}) — id +
								component always; onClose common
							</div>
							<div>
								<span className="k">prevent</span>
								preventBackgroundClose: true — only 2 dialogs (WorkspaceInviteHandler sign-in +
								invite-join, SneakyLegacyModal). Opts out of backdrop dismiss for required-state
								dialogs.
							</div>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">The dialogs — all {DIALOGS.length}, each live</h2>
						<p className="section__note">
							Every dialog, rendered as a real non-modal <code>TldrawUiDialog</code> titled with its
							component name. <code>maxWidth</code> in the meta. One is bespoke (not a
							TldrawUiDialog).
						</p>
						<div className="grid grid--dialogs">
							{DIALOGS.map((r) => (
								<Specimen key={r[0]} label={r[0]} code={r[1]} meta={`maxWidth ${r[2]} · ${r[3]}`}>
									<DialogCard name={r[0]} mechanism={r[1]} purpose={r[3]} />
								</Specimen>
							))}
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">SDK and package dialogs</h2>
						<p className="section__note">
							Dialogs dotcom opens from the SDK and the libraries package. All use{' '}
							<code>TldrawUiDialog</code>; none is exported, so each is shown as a card with its
							real width in the meta.
						</p>
						<div className="grid grid--dialogs">
							{PACKAGE_DIALOGS.map((d) => (
								<Specimen
									key={d.name}
									label={d.name}
									code={d.source}
									meta={`${d.width} · ${d.purpose}`}
									mock
								>
									<DialogCard name={d.name} mechanism="TldrawUiDialog" purpose={d.purpose} />
								</Specimen>
							))}
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Width divergence (the real cleanup)</h2>
						<p className="section__note">
							Two inconsistencies at once. <strong>Mechanism</strong>: 7 bodies set width via inline{' '}
							<code>
								style={'{{'} maxWidth {'}}'}
							</code>
							, 6 via a body <code>className</code>, and sign-in and legal via a container class
							around the whole dialog. <strong>Value</strong>: <code>maxWidth: 350</code> is
							hand-typed inline 6 times in dotcom and twice more in the packages, and three other
							dialogs sit at 360px through three different classes.
						</p>
						<table className="matrix">
							<thead>
								<tr>
									<th>width</th>
									<th>count</th>
									<th>note</th>
								</tr>
							</thead>
							<tbody>
								{WIDTHS.map((r) => (
									<tr key={r[0]} data-off={r[2].startsWith('drift') || undefined}>
										<td>{r[0]}</td>
										<td>{r[1]}</td>
										<td>{r[2]}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">The one bespoke modal — justified</h2>
						<div className="callout">
							<code>MaybeForceUserRefresh</code> is <strong>not</strong> a{' '}
							<code>TldrawUiDialog</code>: it renders at the app-provider root to dim the whole app
							when the client is outdated — a context where the Radix dialog primitives and their
							UI-context hooks (<code>useTranslation</code>, <code>useDirection</code>) are not
							available. It&rsquo;s a custom overlay by necessity, and it&rsquo;s documented
							in-code. This is a <strong>justified</strong> divergence, not drift — the kind an
							audit should leave alone.
						</div>
					</section>
				</div>
			</IsolationProviders>
		</div>
	)
}

const Stat = ({ n, label, good }: { n: string; label: string; good?: boolean }): ReactNode => (
	<div className="stat" data-good={good || undefined}>
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

const DIALOGS: ReadonlyArray<readonly [string, string, string, string]> = [
	['ConfirmDialog', 'TldrawUiDialog', '300', 'generic confirm'],
	['SlurpFailure', 'TldrawUiDialog', '350', 'local files failed to upload on sign-in'],
	['TlaTldrawOfflineFileDialog', 'TldrawUiDialog', '350', 'tldraw offline file not supported yet'],
	['CreateWorkspaceDialog', 'TldrawUiDialog', '350', 'create a workspace'],
	['TlaDeleteFileDialog', 'TldrawUiDialog', '350', 'delete-file confirm'],
	['SneakyLargeFileHandler', 'TldrawUiDialog', '350', 'large-file warning'],
	['shouldOverrideDocument', 'TldrawUiDialog', '350', 'override-document prompt'],
	['TlaSignInDialog', 'TldrawUiDialog', '360 (.authContainer)', 'sign in (Clerk)'],
	['SubmitFeedbackDialog', 'TldrawUiDialog', '— (500)', 'feedback form (textarea)'],
	['TlaInviteDialog', 'TldrawUiDialog', '— (500)', 'accept workspace invite'],
	['TlaInviteExpiredDialog', 'TldrawUiDialog', '— (500)', 'invite expired'],
	[
		'TlaLegalAcceptance',
		'TldrawUiDialog',
		'360 (.legalContainer)',
		'accept terms of use · reopens until accepted',
	],
	['TlaManageCookiesDialog', 'TldrawUiDialog', '— (500)', 'cookie settings'],
	[
		'WorkspaceSettingsDialog',
		'TldrawUiDialog',
		'360 (.workspaceSettingsBody)',
		'workspace settings',
	],
	['SneakyLegacyModal', 'TldrawUiDialog', '— (SDK default)', 'legacy editor modal'],
	[
		'perf Popup',
		'TldrawUiDialog',
		'— (SDK default)',
		'perf dashboard · its own Radix root, not addDialog',
	],
	['MaybeForceUserRefresh', 'bespoke', 'full-screen', 'force-refresh outdated client'],
]

const SDK_COUNT = DIALOGS.filter((d) => d[1] === 'TldrawUiDialog').length

const PACKAGE_DIALOGS: ReadonlyArray<{
	name: string
	width: string
	purpose: string
	source: string
}> = [
	{
		name: 'Browse libraries',
		width: '578px · .tlui-libraries-browse',
		purpose: 'every library, from the panel or the command palette',
		source: '@tldraw/libraries canvas/browse-libraries-dialog.tsx',
	},
	{
		name: 'Item details',
		width: '424px · .tlui-libraries-details',
		purpose: 'one item, opened inside Browse libraries',
		source: '@tldraw/libraries canvas/item-details-dialog.tsx',
	},
	{
		name: 'Confirm delete',
		width: 'maxWidth 350 inline',
		purpose: 'delete a library or an item',
		source: '@tldraw/libraries canvas/confirm-delete-dialog.tsx',
	},
	{
		name: 'Open external link?',
		width: 'maxWidth 350 inline',
		purpose: 'a link into another app on the device (#11561)',
		source: 'tldraw ui/components/ConfirmOpenLinkDialog.tsx',
	},
]

const WIDTHS: ReadonlyArray<readonly [string, string, string]> = [
	['350px', '6 + 2', 'drift — hand-typed inline in dotcom, and again in libraries and the SDK'],
	['360px', '3', 'drift — three classes: .authContainer, .legalContainer, .workspaceSettingsBody'],
	['300px', '1', 'ConfirmDialog'],
	['500px', '5 bodies', '.dialogBody'],
	['SDK default', '2', 'SneakyLegacyModal · perf Popup'],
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
.section code, .callout code, .page__footer code, .section__note code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.stats { display: flex; gap: 16px; flex-wrap: wrap; }
.stat { border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 20px; min-width: 220px; background: var(--tl-color-panel); }
.stat[data-good] { border-color: var(--tl-color-success, #2a9d3c); }
.stat__n { font-size: 28px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-good] .stat__n { color: var(--tl-color-success, #2a9d3c); }
.stat__label { font-size: 12px; color: var(--tl-color-text-1); margin-top: 4px; }
.dialogStage { position: relative; transform: translateZ(0); min-height: 260px; display: flex; align-items: center; justify-content: center; padding: 24px; border: 1px solid var(--tl-color-divider); border-radius: 8px; background: var(--tl-color-low); }
.grid--dialogs { grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); }
.dialogCardStage { position: relative; transform: translateZ(0); width: 100%; min-height: 210px; display: flex; align-items: center; justify-content: center; padding: 16px; border-radius: 8px; background: var(--tl-color-low); overflow: hidden; }
.dialogCardStage .tlui-dialog__content { position: static; width: 100%; min-width: 0; max-width: 340px; box-shadow: 0 4px 16px rgba(0,0,0,0.1); }
.dialogCardStage--bespoke { min-height: 120px; border: 1px dashed var(--tl-color-warning, #cb4b16); }
.bespokeNote { display: flex; flex-direction: column; gap: 6px; text-align: center; font-size: 12px; color: var(--tl-color-warning, #cb4b16); }
.bespokeNote strong { font-family: ui-monospace, monospace; }
.dialogMock { max-width: 360px; border: 1px solid var(--tl-color-divider); border-radius: var(--tl-radius-3); overflow: hidden; box-shadow: 0 6px 24px rgba(0,0,0,0.12); background: var(--tl-color-panel); }
.dialogMock__header { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; border-bottom: 1px solid var(--tl-color-divider); font-weight: 600; font-size: 13px; }
.dialogMock__x { color: var(--tl-color-text-3); }
.dialogMock__body { padding: 16px 14px; font-size: 13px; color: var(--tl-color-text-1); }
.dialogMock__footer { padding: 12px 14px; border-top: 1px solid var(--tl-color-divider); font-size: 12px; color: var(--tl-color-text-3); text-align: right; }
.miniDialog { width: 96px; border: 1px solid var(--tl-color-divider); border-radius: 5px; overflow: hidden; background: var(--tl-color-panel); box-shadow: 0 3px 10px rgba(0,0,0,0.1); }
.miniDialog__h { height: 14px; border-bottom: 1px solid var(--tl-color-divider); background: var(--tl-color-low); }
.miniDialog__b { height: 30px; }
.miniDialog[data-bespoke] { border-color: var(--tl-color-warning, #cb4b16); }
.miniDialog[data-bespoke] .miniDialog__h { background: var(--tl-color-warning, #cb4b16); opacity: 0.25; }
.section__api { font-size: 11px; font-family: ui-monospace, monospace; line-height: 1.6; color: var(--tl-color-text-1); background: var(--tl-color-low); border: 1px solid var(--tl-color-divider); border-radius: 6px; padding: 10px 12px; max-width: 860px; }
.section__api > div { display: flex; gap: 8px; }
.section__api > div + div { margin-top: 4px; }
.section__api .k { color: var(--tl-color-text-3); flex: 0 0 56px; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; }
.matrix th, .matrix td { text-align: left; padding: 6px 18px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix tr[data-off] td:first-child { font-weight: 700; color: var(--tl-color-warning, #cb4b16); }
.callout { font-size: 13px; line-height: 1.7; color: var(--tl-color-text-1); background: var(--tl-color-low); border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 18px; max-width: 840px; }
.callout strong { color: var(--tl-color-text-0); font-weight: 600; }
.page__footer { max-width: 760px; font-size: 13px; line-height: 1.7; color: var(--tl-color-text-1); border-top: 1px solid var(--tl-color-divider); padding-top: 20px; }
`
