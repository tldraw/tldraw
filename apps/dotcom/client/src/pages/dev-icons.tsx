import { CommentPin, ReactionPicker, SendButton } from '@tldraw/commenting'
import { LibrariesPanelButton } from '@tldraw/libraries'
/* eslint-disable tldraw/jsx-no-literals, react/no-unescaped-entities */
import { ReactNode } from 'react'
import { Helmet } from 'react-helmet-async'
import { TldrawUiIcon } from 'tldraw'
import 'tldraw/tldraw.css'
import { getAgentLogo } from '../tla/components/TlaEditor/agent-logos'
import { AgentLogo } from '../tla/components/TlaEditor/AgentLogo'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import '../tla/styles/tla.css'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders, MinimalEditorHarness } from './dev-editor-harness'

/**
 * Dev-only inventory of the dotcom app's icon mechanisms. Three ways to render
 * an icon — TlaIcon (sprite-mask), the SDK TldrawUiIcon (per-icon assets), and
 * inline <svg> — i.e. competing implementations, the same divergence mode as
 * buttons but smaller. TlaIcon and TldrawUiIcon are both CSS-mask icons yet
 * can't share icons: different sprite sources and different contexts.
 *
 * Serves tldraw/tldraw#9199 / #9190 (icon items). Route: /dev/components/icons.
 */

const Stat = ({ n, label }: { n: string; label: string }): ReactNode => (
	<div className="stat">
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Icon inventory — dev</title>
			</Helmet>
			<style>{PAGE_CSS + SPECIMEN_CSS}</style>

			<IsolationProviders>
				<div className="page">
					<DevComponentsNav />
					<header className="page__header">
						<h1 className="page__title">Icon inventory</h1>
						<p className="page__lede">
							Three ways to render an icon — competing implementations, the same divergence mode as
							buttons. <code>TlaIcon</code> and <code>TldrawUiIcon</code> are both CSS-mask icons,
							yet they can&rsquo;t share icons: different sprite sources, different contexts.
						</p>
					</header>

					<section className="section">
						<h2 className="section__title">Usage</h2>
						<p className="section__note">
							Icon call sites per mechanism, per family. Charts and outlines drawn as SVG are left
							out; only icons count.
						</p>
						<table className="matrix">
							<thead>
								<tr>
									<th></th>
									{USAGE_FAMILIES.map((f) => (
										<th key={f}>{f}</th>
									))}
								</tr>
							</thead>
							<tbody>
								{USAGE.map(([mechanism, ...counts]) => (
									<tr key={mechanism}>
										<td className="rowhead">{mechanism}</td>
										{counts.map((n, i) => (
											<td key={USAGE_FAMILIES[i]}>{n}</td>
										))}
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">
							Sprite coverage — {USED.size} of {ALL_ICONS.length} used
						</h2>
						<p className="section__note">
							The merged sprite ships all {ALL_ICONS.length} icons; only {USED.size} are referenced.
							The rest still download (the {`:target`} stack can't tree-shake). Every icon below is
							rendered live from the sprite; unused ones are dimmed. (Static snapshot — names
							flowing through data may bump the used count a little.)
						</p>
						<div className="stats" style={{ marginBottom: 20 }}>
							<Stat n={String(ALL_ICONS.length)} label="icons in 0_merged_tla.svg" />
							<Stat n={String(USED.size)} label="referenced in code" />
							<Stat n={String(ALL_ICONS.length - USED.size)} label="apparently unused" />
						</div>
						<div className="spriteGrid">
							{ALL_ICONS.map((name) => (
								<div key={name} className="spriteCell" data-unused={!USED.has(name) || undefined}>
									<span className="spriteCell__icon">
										<TlaIcon icon={name} />
									</span>
									<span className="spriteCell__name">{name}</span>
								</div>
							))}
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Overview</h2>
						<p className="section__note">
							<code>TlaIcon</code> shown live (its sprite is bundled). The SDK icon needs the editor
							asset context, so it&rsquo;s a mock.
						</p>
						<div className="grid">
							<Specimen
								label="TlaIcon"
								code={`<TlaIcon icon="search" />`}
								meta="15px · currentColor mask · 0_merged_tla.svg"
								source="tla/components/TlaIcon"
							>
								<span className="iconStage">
									<TlaIcon icon="search" />
								</span>
							</Specimen>
							<Specimen
								label="TlaIcon"
								code={`<TlaIcon icon="close" />`}
								meta="same sprite, by name"
								source="tla/components/TlaIcon"
							>
								<span className="iconStage">
									<TlaIcon icon="close" />
								</span>
							</Specimen>
							<Specimen
								label="TlaIcon"
								code={`<TlaIcon icon="avatar" />`}
								meta="masked currentColor shape"
								source="tla/components/TlaIcon"
							>
								<span className="iconStage">
									<TlaIcon icon="avatar" />
								</span>
							</Specimen>
							<Specimen
								label="TlaIcon invertIcon"
								code={`<TlaIcon icon="chevron-right" invertIcon />`}
								meta="transform: scale(-1, 1)"
								source="tla/components/TlaIcon"
							>
								<span className="iconStage">
									<TlaIcon icon="chevron-right" invertIcon />
								</span>
							</Specimen>
							<Specimen
								label="TlaIcon icon='none'"
								code={`<TlaIcon icon="none" />`}
								meta="empty spacer — keeps the 15px box, paints nothing"
								source="tla/components/TlaIcon"
							>
								<span className="iconStage iconStage--ghost">
									<TlaIcon icon="none" />
								</span>
							</Specimen>
							<Specimen
								label="TldrawUiIcon (SDK)"
								code={`<TldrawUiIcon icon="chevron-right" />`}
								meta="per-icon asset · resolves via AssetUrlsProvider"
								source="tldraw (packages/tldraw)"
							>
								<span className="iconStage">
									<TldrawUiIcon icon="chevron-right" label="chevron-right" />
								</span>
							</Specimen>
							<Specimen
								label="inline <svg>"
								code={`<svg viewBox="0 0 16 16">…</svg>`}
								meta="two-colour, can't be a monochrome mask; offline-safe"
								source="components/ErrorPage"
							>
								<svg viewBox="0 0 16 16" width="22" height="22" aria-hidden>
									<circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.4" />
									<circle cx="5.5" cy="6.5" r="1" fill="currentColor" />
									<circle cx="10.5" cy="6.5" r="1" fill="currentColor" />
									<path d="M5 11 q3 -2 6 0" fill="none" stroke="currentColor" strokeWidth="1.4" />
								</svg>
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Inline &lt;svg&gt; icons, every family (live)</h2>
						<p className="section__note">
							Each rendered inside the public component that draws it. Several have an asset-set
							counterpart that the package can&rsquo;t reach without an{' '}
							<code>AssetUrlsProvider</code>.
						</p>
						<div className="grid">
							<Specimen
								label="PinCheckIcon"
								code={`<CommentPin resolved />`}
								meta="commenting · the asset check reads too light on a 28px pin"
								source="@tldraw/commenting ui/icons.tsx"
							>
								<CommentPin resolved />
							</Specimen>
							<Specimen
								label="SendIcon"
								code={`<SendButton label="Send" />`}
								meta="commenting · no counterpart in the asset set"
								source="@tldraw/commenting ui/icons.tsx"
							>
								<SendButton label="Send" onClick={noop} />
							</Specimen>
							<Specimen
								label="SmileyIcon"
								code={`<ReactionPicker />`}
								meta="commenting · no counterpart in the asset set"
								source="@tldraw/commenting ui/icons.tsx"
							>
								<ReactionPicker onSelect={noop} />
							</Specimen>
							<Specimen
								label="LibraryIcon"
								code={`<LibrariesPanelButton />`}
								meta="libraries · same path data as the dotcom sprite's library-strong"
								source="@tldraw/libraries ui/library-icon.tsx"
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
								label="AgentLogo"
								code={`<AgentLogo logo={getAgentLogo('claude')} />`}
								meta="dotcom · brand marks, coloured per agent"
								source="TlaEditor/AgentLogo.tsx · agent-logos.ts"
							>
								<div className="row">
									{AGENT_LOGOS.map((logo, i) => (
										<AgentLogo key={i} logo={logo} className="agentLogo" />
									))}
								</div>
							</Specimen>
						</div>
						<table className="matrix matrix--wide" style={{ marginTop: 24 }}>
							<thead>
								<tr>
									<th>icon</th>
									<th>family</th>
									<th>where</th>
									<th>why inline</th>
								</tr>
							</thead>
							<tbody>
								{INLINE.map((row) => (
									<tr key={row[0]}>
										<td className="rowhead">{row[0]}</td>
										<td>{row[1]}</td>
										<td>{row[2]}</td>
										<td>{row[3]}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">Three mechanisms, compared</h2>
						<table className="matrix matrix--wide">
							<thead>
								<tr>
									<th></th>
									<th>TlaIcon</th>
									<th>TldrawUiIcon (SDK)</th>
									<th>inline &lt;svg&gt;</th>
								</tr>
							</thead>
							<tbody>
								{ROWS.map((r) => (
									<tr key={r[0]}>
										<td className="rowhead">{r[0]}</td>
										<td>{r[1]}</td>
										<td>{r[2]}</td>
										<td>{r[3]}</td>
									</tr>
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">Why two mask-icon components</h2>
						<div className="callout">
							<code>TlaIcon</code> and <code>TldrawUiIcon</code> both paint an icon by{' '}
							<code>mask</code>-ing a coloured box — but <code>TlaIcon</code> reads one bundled
							merged sprite (<code>0_merged_tla.svg</code>) with no context, while{' '}
							<code>TldrawUiIcon</code> resolves <em>per-icon</em> asset URLs through the
							editor&rsquo;s <code>AssetUrlsProvider</code>. So the dotcom app, which renders chrome{' '}
							<em>outside</em> the editor, needs its own icon component and its own sprite —{' '}
							<strong>partly justified</strong>. But the two can&rsquo;t share an icon set, and a
							design-system icon would have to bridge both. ErrorPage&rsquo;s two-colour face and
							the sign-in dialog&rsquo;s Google logo (a data URI on an <code>&lt;img&gt;</code>) are
							exceptions a monochrome mask can&rsquo;t render, and the error page must work offline.
							The other inline icons are the packages working around the same context gap.
						</div>
					</section>
				</div>
			</IsolationProviders>
		</div>
	)
}

const noop = () => {}

const AGENT_LOGOS = (['claude', 'openai'] as const).flatMap((client) => {
	const logo = getAgentLogo(client)
	return logo ? [logo] : []
})

const USAGE_FAMILIES = ['dotcom', 'commenting', 'libraries'] as const

const USAGE: ReadonlyArray<readonly [string, number, number, number]> = [
	['<TlaIcon>', 39, 0, 0],
	['TlaButton / menu iconLeft · iconRight', 10, 0, 0],
	['<TldrawUiIcon> · <TldrawUiButtonIcon>', 7, 3, 12],
	['inline <svg> icon', 5, 7, 1],
]

const INLINE: ReadonlyArray<readonly [string, string, string, string]> = [
	['PinCheckIcon', 'commenting', 'resolved pin', 'the asset check reads too light on a 28px pin'],
	['CheckIcon', 'commenting', 'resolved label in the list', 'drawn to match a 12px label'],
	['SmileyIcon', 'commenting', 'reaction picker trigger', 'no counterpart in the asset set'],
	['SendIcon', 'commenting', 'send button', 'no counterpart in the asset set'],
	[
		'EyeOpenIcon / EyeClosedIcon',
		'commenting',
		'comments visibility toggle',
		'asset exists, no AssetUrlsProvider',
	],
	[
		'MoreMenuIcon',
		'commenting',
		'comments filter menu',
		'asset exists (dots-vertical), no AssetUrlsProvider',
	],
	[
		'LibraryIcon',
		'libraries',
		'LibrariesPanelButton · LibrariesToolbarButton',
		'no SDK asset · copied verbatim into the dotcom sprite as library-strong',
	],
	['AgentLogo', 'dotcom', 'agent comment bylines', 'brand marks'],
	[
		'anon agent badge',
		'dotcom',
		'TlaCommentByline, agent without a logo',
		'two dots on a 9px badge',
	],
	['theme toggle', 'dotcom', 'perf/controls.tsx', 'sun and moon drawn in place'],
	['error face', 'dotcom', 'ErrorPage', 'two colours · must work offline'],
	['Google logo', 'dotcom', 'TlaSignInDialog (data URI on an <img>)', 'four brand colours'],
]

// Every icon id in 0_merged_tla.svg (the merged sprite).
const ALL_ICONS = [
	'avatar',
	'bookmark',
	'check',
	'chevron-down',
	'chevron-down-strong',
	'chevron-right',
	'chevron-right-strong',
	'chevron-up',
	'chevron-up-down',
	'chevron-up-strong',
	'close',
	'close-strong',
	'comment',
	'copy',
	'copy-strong',
	'doc',
	'doc-strong',
	'dots-horizontal',
	'dots-horizontal-strong',
	'dots-vertical',
	'dots-vertical-strong',
	'draw',
	'edit',
	'edit-strong',
	'export',
	'external',
	'feedback',
	'folder',
	'folder-new',
	'folder-open',
	'group',
	'group-strong',
	'help-circle',
	'home',
	'home-strong',
	'import',
	'info',
	'invite',
	'library',
	'library-strong',
	'link',
	'link-strong',
	'manual',
	'more',
	'notification',
	'pin',
	'pin-strong',
	'plug',
	'plus',
	'plus-strong',
	'qr',
	'question',
	'question-circle',
	'refresh',
	'search',
	'settings',
	'share',
	'shared',
	'sidebar',
	'sidebar-strong',
	'sign-in',
	'spinner',
	'star',
	'star-fill',
	'star-strong',
	'star-strong-fill',
	'tick',
	'tldraw',
	'untick',
	'update',
] as const

// Icons referenced in code — static snapshot from icon / iconLeft / iconRight literals (JSX
// attributes and object properties)
// intersected with the sprite. Regenerate by grepping those attributes; a few data-driven
// names may not be captured, so treat this as a floor.
const USED = new Set<string>([
	'avatar',
	'check',
	'chevron-down',
	'chevron-right',
	'chevron-up-down',
	'close',
	'comment',
	'copy',
	'dots-vertical-strong',
	'edit',
	'edit-strong',
	'export',
	'external',
	'feedback',
	'group',
	'library-strong',
	'link',
	'manual',
	'notification',
	'pin',
	'plug',
	'plus',
	'search',
	'settings',
	'share',
	'sidebar',
	'sidebar-strong',
	'sign-in',
	'spinner',
	'update',
])

const ROWS: ReadonlyArray<readonly [string, string, string, string]> = [
	[
		'mechanism',
		'CSS mask of a merged sprite',
		'CSS mask of a per-icon asset',
		'the SVG markup itself',
	],
	[
		'source',
		'0_merged_tla.svg (bundled)',
		'AssetUrlsProvider (per icon)',
		'inline, or a data URI on an <img>',
	],
	['sizing', '15px default · free via CSS/style', 'small / tiny booleans', 'whatever the svg sets'],
	['colour', 'currentColor', 'color prop / currentColor', 'fill in the markup'],
	['a11y', 'aria-hidden + optional ariaLabel', 'label required', 'manual'],
	['context', 'none — sprite imported', 'needs the editor asset context', 'none'],
	[
		'where',
		'dotcom UI only',
		'dotcom, commenting and libraries',
		'dotcom, commenting and libraries (see above)',
	],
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
.page__lede code, .section code, .callout code, .page__footer code, .section__note code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 48px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 760px; }
.stats { display: flex; gap: 16px; flex-wrap: wrap; }
.stat { border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 20px; min-width: 200px; background: var(--tl-color-panel); }
.stat__n { font-size: 28px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat__label { font-size: 12px; color: var(--tl-color-text-1); margin-top: 4px; }
.iconStage { display: inline-flex; align-items: center; justify-content: center; color: var(--tl-color-text); }
.iconStage > span { width: 22px; height: 22px; }
.spriteGrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 8px; }
.spriteCell { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 14px 6px 10px; border: 1px solid var(--tl-color-divider); border-radius: 6px; background: var(--tl-color-panel); font-size: 10px; font-family: ui-monospace, monospace; color: var(--tl-color-text-3); }
.spriteCell__icon { color: var(--tl-color-text); display: inline-flex; }
.spriteCell__icon > span { width: 20px; height: 20px; }
.spriteCell__name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spriteCell[data-unused] { opacity: 0.5; background: transparent; border-style: dashed; }
.spriteCell[data-unused] .spriteCell__icon { color: var(--tl-color-text-3); }
.spriteCell[data-unused] .spriteCell__name { text-decoration: line-through; }
.iconStage--ghost { outline: 1px dashed var(--tl-color-divider); border-radius: 4px; }
.iconStage--mock { font-family: ui-monospace, monospace; font-size: 10px; color: var(--tl-color-text-3); border: 1px dashed var(--tl-color-divider); border-radius: 4px; padding: 6px 8px; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; }
.matrix th, .matrix td { text-align: left; padding: 6px 18px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix--wide td, .matrix--wide th { padding-right: 24px; max-width: 280px; }
.matrix .editorStage { width: 100%; height: 48px; }
.editorStage__inner { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: all; }
.agentLogo { width: 20px; height: 20px; }
.row { display: flex; gap: 12px; align-items: center; }
.rowhead { color: var(--tl-color-text-3); }
.callout { font-size: 13px; line-height: 1.7; color: var(--tl-color-text-1); background: var(--tl-color-low); border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 18px; max-width: 840px; }
.callout strong { color: var(--tl-color-text-0); font-weight: 600; }
.page__footer { max-width: 760px; font-size: 13px; line-height: 1.7; color: var(--tl-color-text-1); border-top: 1px solid var(--tl-color-divider); padding-top: 20px; }
`
