/* eslint-disable tldraw/jsx-no-literals */
import { TLRemoteSyncError, TLSyncErrorCloseEventReason } from '@tldraw/sync-core'
import { ReactNode } from 'react'
import { Helmet } from 'react-helmet-async'
import 'tldraw/tldraw.css'
import { ErrorPage } from '../components/ErrorPage/ErrorPage'
import { StoreErrorScreen } from '../components/StoreErrorScreen'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaFileError } from '../tla/components/TlaFileError/TlaFileError'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import '../tla/styles/tla.css'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders } from './dev-editor-harness'
import { NotFound } from './not-found'

/**
 * Dev-only inventory of the dotcom app's non-happy-path states: error UIs,
 * loading states, and the spinner. Not a reusable-component family, but exactly
 * the kind of cross-cutting concern that should be understood when redesigning
 * the design system — it's where consistency quietly breaks.
 *
 * Route: /dev/components/states.
 */

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Error & loading states — dev</title>
			</Helmet>
			<style>{PAGE_CSS + SPECIMEN_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Error &amp; loading states</h1>
					<p className="page__lede">
						The non-happy-path UI — error screens, loading, the spinner. Not a single component, but
						a cross-cutting concern worth understanding for a redesign: there&rsquo;s no shared
						error-state primitive, loading is inline-only, and the spin animation is duplicated.
					</p>
				</header>

				<IsolationProviders>
					<section className="section">
						<h2 className="section__title">Error screens — two layouts</h2>
						<p className="section__note">
							Every full-page error is one of two layouts: <code>ErrorPage</code> (global BEM CSS in{' '}
							<code>styles/globals.css</code>, its own <code>IntlProvider</code>, no SDK imports) or{' '}
							<code>TlaFileError</code>&rsquo;s content block (a CSS module). Both fill their
							positioned parent, so each renders live here in a fixed-height stage.{' '}
							<code>TlaEditorErrorFallback</code> is not a screen: it rethrows to the nearest error
							boundary.
						</p>
					</section>

					<section className="section">
						<h2 className="section__title">ErrorPage — {ERROR_PAGE_CALLS.length + 1} call sites</h2>
						<div className="grid grid--wide">
							<Specimen
								label="not found"
								code="<NotFound />"
								meta="default cta: Back to tldraw"
								source="pages/not-found.tsx:9"
							>
								<div className="errorStage">
									<NotFound />
								</div>
							</Specimen>
							{ERROR_PAGE_CALLS.map((call) => (
								<Specimen
									key={call.source}
									label={call.label}
									code={`<ErrorPage messages={…} />`}
									meta={`ErrorPage with the strings at ${call.source}`}
									source={call.source}
								>
									<div className="errorStage">
										<ErrorPage messages={call.messages} cta={call.cta} />
									</div>
								</Specimen>
							))}
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">StoreErrorScreen — {STORE_ERRORS.length} outcomes</h2>
						<p className="section__note">
							The legacy room editor&rsquo;s sync failures, rendered through <code>ErrorPage</code>.{' '}
							<code>NOT_AUTHENTICATED</code> redirects to sign-in instead of rendering.
						</p>
						<div className="grid grid--wide">
							{STORE_ERRORS.map((e) => (
								<Specimen
									key={e.label}
									label={e.label}
									code={`<StoreErrorScreen error={${e.code}} />`}
									source={e.source}
								>
									<div className="errorStage">
										<StoreErrorScreen error={e.error} />
									</div>
								</Specimen>
							))}
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">TlaFileError — {FILE_ERRORS.length} outcomes</h2>
						<p className="section__note">
							Sync failures on the file, history and legacy routes, on the CSS-module layout.
						</p>
						<div className="grid grid--wide">
							{FILE_ERRORS.map((e) => (
								<Specimen
									key={e.label}
									label={e.label}
									code={`<TlaFileError error={${e.code}} />`}
									source={e.source}
								>
									<div className="errorStage">
										<TlaFileError error={e.error} />
									</div>
								</Specimen>
							))}
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Sync error headers by reason</h2>
						<p className="section__note">
							Three switches map a <code>TLSyncErrorCloseEventReason</code> to a screen, each with
							its own copy. Headers only; the paragraphs differ too.
						</p>
						<table className="matrix">
							<thead>
								<tr>
									<th>reason</th>
									<th>StoreErrorScreen</th>
									<th>TlaFileError</th>
									<th>route boundary (routes.tsx)</th>
								</tr>
							</thead>
							<tbody>
								{SYNC_HEADERS.map((row) => (
									<tr key={row.reason}>
										<td>{row.reason}</td>
										<td>{row.store}</td>
										<td>{row.file}</td>
										<td>{row.route}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>
				</IsolationProviders>

				<section className="section">
					<h2 className="section__title">Loading states — inline only</h2>
					<p className="section__note">
						No skeletons, no loading screens — loading is shown inline, mostly via{' '}
						<code>TlaButton isLoading</code> (live below). <code>isLoading</code> appears in{' '}
						{LOADERS.length} files, each ad-hoc; there&rsquo;s no shared &ldquo;loading view.&rdquo;
					</p>
					<div className="grid">
						<Specimen
							label="TlaButton isLoading"
							code={`<TlaButton isLoading>`}
							meta="spinner swaps in; onClick suppressed"
							source="TlaButton.tsx:52"
						>
							<TlaButton variant="primary" isLoading>
								Saving
							</TlaButton>
						</Specimen>
					</div>
					<p className="section__note" style={{ marginTop: 14 }}>
						<code>isLoading</code> consumers — {LOADERS.length} files, each ad-hoc:{' '}
						{LOADERS.join(' · ')}.
					</p>
				</section>

				<section className="section">
					<h2 className="section__title">Spinner</h2>
					<p className="section__note">
						The spinner is the <code>spinner</code> sprite icon spun by a CSS keyframe. Live below.
					</p>
					<div className="grid">
						<Specimen
							label="spinner (live)"
							code={`<TlaIcon icon="spinner" /> + tla-spin`}
							meta="sprite icon + CSS rotation"
							source="TlaButton.tsx:54"
						>
							<span className="spinStage">
								<TlaIcon icon="spinner" />
							</span>
						</Specimen>
					</div>
					<div className="callout">
						The redesign finding: the spin animation (<code>@keyframes tla-spin</code>) is{' '}
						<strong>defined twice in one file</strong> (<code>button.module.css</code>) and applied
						at two different speeds (1.5s and 1.2s). The spinner isn&rsquo;t a component at all —
						it&rsquo;s a sprite icon plus an animation that happens to live in the button&rsquo;s
						stylesheet. A design system would want one <code>&lt;Spinner&gt;</code> (or one shared
						keyframe + token for speed), not an animation coupled to a button.
					</div>
				</section>
			</div>
		</div>
	)
}

const REFRESH = <button type="button">Refresh</button>

const ERROR_PAGE_CALLS: ReadonlyArray<{
	label: string
	source: string
	messages: { header: string; para1: string }
	cta?: ReactNode
}> = [
	{
		label: 'top-level boundary',
		source: 'main.tsx:42',
		messages: {
			header: 'Unable to connect',
			para1:
				'Something went wrong while loading the page. This is usually temporary. Please try refreshing.',
		},
		cta: REFRESH,
	},
	{
		label: 'root providers boundary',
		source: 'TlaRootProviders.tsx:197',
		messages: {
			header: 'Unable to connect',
			para1:
				"We're having trouble connecting to our authentication service. This is usually temporary. Please try refreshing the page.",
		},
		cta: REFRESH,
	},
	{
		label: 'auth service timeout',
		source: 'TlaRootProviders.tsx:379',
		messages: {
			header: 'Unable to connect',
			para1:
				"We're having trouble connecting to our authentication service. This is usually temporary. Please try refreshing the page.",
		},
		cta: REFRESH,
	},
	{
		label: 'old browser',
		source: 'TlaRootProviders.tsx:398',
		messages: {
			header: 'Old browser detected. Please update your browser to use this app.',
			para1: '',
		},
		cta: null,
	},
	{
		label: 'app failed to load',
		source: 'AppStateProvider.tsx:131',
		messages: {
			header: 'Something went wrong',
			para1:
				'Please try refreshing the page. Still having trouble? Let us know at hello@tldraw.com.',
		},
		cta: REFRESH,
	},
	{
		label: 'route boundary, default',
		source: 'routes.tsx:97',
		messages: {
			header: 'Something went wrong',
			para1:
				'Please try refreshing the page. Still having trouble? Let us know at hello@tldraw.com.',
		},
	},
]

interface ErrorCase {
	label: string
	code: string
	error: Error
	source: string
}

const syncError = (reason: string): ErrorCase['error'] => new TLRemoteSyncError(reason)

const STORE_ERRORS: ReadonlyArray<ErrorCase> = [
	{
		label: 'CLIENT_TOO_OLD',
		code: 'CLIENT_TOO_OLD',
		error: syncError(TLSyncErrorCloseEventReason.CLIENT_TOO_OLD),
		source: 'StoreErrorScreen.tsx:11',
	},
	{
		label: 'SERVER_TOO_OLD',
		code: 'SERVER_TOO_OLD',
		error: syncError(TLSyncErrorCloseEventReason.SERVER_TOO_OLD),
		source: 'StoreErrorScreen.tsx:26',
	},
	{
		label: 'INVALID_RECORD',
		code: 'INVALID_RECORD',
		error: syncError(TLSyncErrorCloseEventReason.INVALID_RECORD),
		source: 'StoreErrorScreen.tsx:31',
	},
	{
		label: 'NOT_FOUND',
		code: 'NOT_FOUND',
		error: syncError(TLSyncErrorCloseEventReason.NOT_FOUND),
		source: 'StoreErrorScreen.tsx:36',
	},
	{
		label: 'FORBIDDEN',
		code: 'FORBIDDEN',
		error: syncError(TLSyncErrorCloseEventReason.FORBIDDEN),
		source: 'StoreErrorScreen.tsx:44',
	},
	{
		label: 'RATE_LIMITED',
		code: 'RATE_LIMITED',
		error: syncError(TLSyncErrorCloseEventReason.RATE_LIMITED),
		source: 'StoreErrorScreen.tsx:49',
	},
	{
		label: 'ROOM_FULL',
		code: 'ROOM_FULL',
		error: syncError(TLSyncErrorCloseEventReason.ROOM_FULL),
		source: 'StoreErrorScreen.tsx:54',
	},
	{
		label: 'any other error',
		code: 'new Error()',
		error: new Error('dev'),
		source: 'StoreErrorScreen.tsx:65',
	},
]

const FILE_ERRORS: ReadonlyArray<ErrorCase> = [
	{
		label: 'NOT_FOUND',
		code: 'NOT_FOUND',
		error: syncError(TLSyncErrorCloseEventReason.NOT_FOUND),
		source: 'TlaFileError.tsx:44',
	},
	{
		label: 'NOT_AUTHENTICATED',
		code: 'NOT_AUTHENTICATED',
		error: syncError(TLSyncErrorCloseEventReason.NOT_AUTHENTICATED),
		source: 'TlaFileError.tsx:52',
	},
	{
		label: 'FORBIDDEN',
		code: 'FORBIDDEN',
		error: syncError(TLSyncErrorCloseEventReason.FORBIDDEN),
		source: 'TlaFileError.tsx:55',
	},
	{
		label: 'RATE_LIMITED',
		code: 'RATE_LIMITED',
		error: syncError(TLSyncErrorCloseEventReason.RATE_LIMITED),
		source: 'TlaFileError.tsx:63',
	},
	{
		label: 'ROOM_FULL',
		code: 'ROOM_FULL',
		error: syncError(TLSyncErrorCloseEventReason.ROOM_FULL),
		source: 'TlaFileError.tsx:71',
	},
	{
		label: 'CLIENT_TOO_OLD',
		code: 'CLIENT_TOO_OLD',
		error: syncError(TLSyncErrorCloseEventReason.CLIENT_TOO_OLD),
		source: 'TlaFileError.tsx:81',
	},
	{
		label: 'any other error',
		code: 'new Error()',
		error: new Error('dev'),
		source: 'TlaFileError.tsx:12',
	},
]

const REDIRECT = 'redirects to sign-in'
const STORE_DEFAULT = 'Could not connect to server.'
const DEFAULT = 'Something went wrong'

const SYNC_HEADERS: ReadonlyArray<{ reason: string; store: string; file: string; route: string }> =
	[
		{ reason: 'NOT_FOUND', store: 'Room not found', file: 'Not found', route: 'Not found' },
		{ reason: 'FORBIDDEN', store: 'Invite only', file: 'Invite only', route: 'Invite only' },
		{ reason: 'NOT_AUTHENTICATED', store: REDIRECT, file: 'Sign in', route: REDIRECT },
		{ reason: 'RATE_LIMITED', store: 'Rate limited', file: 'Rate limited', route: 'Rate limited' },
		{
			reason: 'ROOM_FULL',
			store: 'Room full',
			file: 'Collaborator limit reached',
			route: 'Collaborator limit reached',
		},
		{
			reason: 'CLIENT_TOO_OLD',
			store: 'Refresh the page',
			file: 'Please reload',
			route: 'Please reload',
		},
		{ reason: 'SERVER_TOO_OLD', store: STORE_DEFAULT, file: DEFAULT, route: DEFAULT },
		{ reason: 'INVALID_RECORD', store: STORE_DEFAULT, file: DEFAULT, route: DEFAULT },
		{ reason: 'UNKNOWN_ERROR', store: STORE_DEFAULT, file: DEFAULT, route: DEFAULT },
		{ reason: 'MESSAGE_TOO_LARGE', store: STORE_DEFAULT, file: DEFAULT, route: DEFAULT },
	]

const LOADERS = [
	'TlaButton.tsx',
	'BoardHistoryLog.tsx',
	'file-share-menu-primitives.tsx',
	'file-history.tsx',
	'admin/AdminButton.tsx',
	'admin/EffectsSection.tsx',
	'admin/FileStats.tsx',
	'admin/FilesSection.tsx',
	'admin/FlagsSection.tsx',
	'admin/UsersSection.tsx',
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
.page__lede code, .section__note code, .callout code, .page__footer code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 48px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 760px; }
.grid.grid--wide { grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }
.errorStage { position: relative; display: flex; width: 100%; height: 200px; background: var(--tl-color-background); border-radius: 4px; overflow: hidden; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; width: 100%; max-width: 820px; }
.matrix th, .matrix td { text-align: left; padding: 6px 18px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.errMock { display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; }
.errMock__face { font-size: 22px; font-family: ui-monospace, monospace; color: var(--tl-color-text-3); }
.errMock__msg { font-size: 12px; color: var(--tl-color-text-1); }
.errMock--warn .errMock__msg { color: var(--tl-color-warning, #cb4b16); font-family: ui-monospace, monospace; font-size: 11px; }
.listMock { font-size: 10px; font-family: ui-monospace, monospace; color: var(--tl-color-text-3); line-height: 1.6; text-align: left; }
.spinStage { display: inline-flex; color: var(--tl-color-primary); animation: devspin 1.2s linear infinite; }
.spinStage > span { width: 22px; height: 22px; }
@keyframes devspin { to { transform: rotate(360deg); } }
.callout { font-size: 13px; line-height: 1.7; color: var(--tl-color-text-1); background: var(--tl-color-low); border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 18px; max-width: 840px; margin-top: 4px; }
.callout strong { color: var(--tl-color-text-0); font-weight: 600; }
.page__footer { max-width: 760px; font-size: 13px; line-height: 1.7; color: var(--tl-color-text-1); border-top: 1px solid var(--tl-color-divider); padding-top: 20px; }
`
