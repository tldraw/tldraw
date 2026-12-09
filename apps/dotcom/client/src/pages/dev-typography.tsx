/* eslint-disable tldraw/jsx-no-literals */
import { ReactNode } from 'react'
import { Helmet } from 'react-helmet-async'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { DevComponentsNav } from './dev-components-nav'

/**
 * Dev-only inventory of the type sizes in the dotcom app and the component packages it renders. Typography diverges by a
 * MISSING, UNREACHABLE scale: the only ramp is five global CSS utility classes
 * (.tla-text_ui__*) — and three of them are the same 12px — with no token and no
 * component, so CSS Modules can't reach it and hardcode font-size instead. Every
 * hardcoded and inline size is rendered below at its real value; nothing
 * filtered. The hardcoded 11/12px aren't even new sizes — they retype what the
 * classes already define.
 *
 * Serves tldraw/tldraw#9196 (establish a typography system). Route:
 * /dev/components/typography.
 */

const SAMPLE = 'The quick brown fox'

const TypeSample = ({
	px,
	selector,
	source,
	family,
	inline,
}: {
	px: number
	family: Family
	selector: string
	source: string
	inline?: boolean
}): ReactNode => (
	<div className="ts">
		<div className="ts__render" style={{ fontSize: px }}>
			{SAMPLE}
		</div>
		<div className="ts__meta">
			<span className="ts__px">{px}px</span>
			<span className="ts__sel">{selector}</span>
			<span className="ts__family">{family}</span>
			{inline && <span className="ts__tag">inline style</span>}
		</div>
		<div className="ts__src">{source}</div>
	</div>
)

export function Component() {
	const total = HARDCODED.length + CLASSES.length
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Typography inventory — dev</title>
			</Helmet>
			<style>{PAGE_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Typography inventory</h1>
					<p className="page__lede">
						Every type size in the dotcom app and the component packages it renders (
						<code>@tldraw/commenting</code>, <code>@tldraw/mentions</code>,{' '}
						<code>@tldraw/libraries</code>), plus the admin and perf pages, rendered at its real
						value. There is no type scale: {total} size declarations collapse to just{' '}
						{ALL_SIZES.length} distinct sizes, and{' '}
						<strong>12px is hardcoded {COUNT_12}× outside the classes</strong>. The five{' '}
						<code>.tla-text_ui__*</code> classes are the only ramp — but three of them are the same
						12px, so they offer no reason to be reached for, and CSS Modules can&rsquo;t reach them
						anyway.
					</p>
				</header>

				<section className="section">
					<div className="stats">
						<Stat n={String(total)} label="size declarations" />
						<Stat n={String(ALL_SIZES.length)} label="distinct sizes" />
						<Stat n={`${COUNT_12}×`} label="12px hardcoded (non-class)" accent />
						<Stat n="5→3" label=".tla-text_ui__ names → sizes" accent />
					</div>
				</section>

				<section className="section">
					<h2 className="section__title">Sizes across families</h2>
					<p className="section__note">
						Hardcoded declarations per size, per family. A row with counts in several columns is one
						size that each family types out for itself.
					</p>
					<table className="matrix">
						<thead>
							<tr>
								<th>size</th>
								{FAMILIES.map((f) => (
									<th key={f}>{f}</th>
								))}
								<th>total</th>
							</tr>
						</thead>
						<tbody>
							{DISTINCT.map((px) => (
								<tr key={px}>
									<td>{px}px</td>
									{FAMILIES.map((f) => (
										<td key={f} data-zero={countOf(px, f) === 0 || undefined}>
											{countOf(px, f)}
										</td>
									))}
									<td>{HARDCODED.filter((h) => h.px === px).length}</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>

				<section className="section">
					<h2 className="section__title">The class scale — .tla-text_ui__* (the intended ramp)</h2>
					<p className="section__note">
						Rendered with the real classes. Note <code>medium</code>, <code>regular</code> and{' '}
						<code>title</code> are all 12px — five names, three sizes.
					</p>
					<div className="grid">
						{CLASSES.map((c) => (
							<div className="ts" key={c.cls}>
								<div className={`ts__render ${c.cls}`}>{SAMPLE}</div>
								<div className="ts__meta">
									<span className="ts__px">{c.px}px</span>
									<span className="ts__sel">.{c.cls}</span>
								</div>
								<div className="ts__src">tla.css:{c.line}</div>
							</div>
						))}
					</div>
				</section>

				{DISTINCT.map((px) => {
					const group = HARDCODED.filter((h) => h.px === px)
					return (
						<section className="section" key={px}>
							<h2 className="section__title">
								{px}px — hardcoded {group.length}× {px === 12 && '(the same size as three classes)'}
							</h2>
							<div className="grid">
								{group.map((h) => (
									<TypeSample
										key={h.source + h.selector}
										px={h.px}
										family={h.family}
										selector={h.selector}
										source={h.source}
										inline={h.inline}
									/>
								))}
							</div>
						</section>
					)
				})}

				<section className="section">
					<h2 className="section__title">What it tells a redesign</h2>
					<div className="callout">
						The hardcoded sizes aren&rsquo;t a wild spread — they cluster on{' '}
						<strong>11px and 12px</strong>, the exact sizes <code>.tla-text_ui__small</code> and{' '}
						<code>.tla-text_ui__regular</code> already define. So this isn&rsquo;t a scale that
						doesn&rsquo;t exist; it&rsquo;s a scale that&rsquo;s{' '}
						<strong>retyped by hand {COUNT_SMALL} times</strong> because it has no token (a{' '}
						<code>--tla-font-size-*</code> a CSS Module could reference) and no semantic names worth
						reaching for. A real scale needs both: tokens CSS Modules can consume, and names that{' '}
						<em>mean</em> something (<code>body</code>, <code>caption</code>, <code>heading</code>)
						rather than three aliases for 12px.
					</div>
				</section>
			</div>
		</div>
	)
}

const Stat = ({ n, label, accent }: { n: string; label: string; accent?: boolean }): ReactNode => (
	<div className="stat" data-accent={accent || undefined}>
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

const CLASSES: ReadonlyArray<{ cls: string; px: number; line: number }> = [
	{ cls: 'tla-text_ui__small', px: 11, line: 106 },
	{ cls: 'tla-text_ui__medium', px: 12, line: 114 },
	{ cls: 'tla-text_ui__regular', px: 12, line: 121 },
	{ cls: 'tla-text_ui__title', px: 12, line: 95 },
	{ cls: 'tla-text_ui__big', px: 24, line: 128 },
]

type Family = 'dotcom' | 'admin' | 'perf' | 'commenting' | 'mentions' | 'libraries'

const FAMILIES: ReadonlyArray<Family> = [
	'dotcom',
	'admin',
	'perf',
	'commenting',
	'mentions',
	'libraries',
]

const HARDCODED: ReadonlyArray<{
	px: number
	family: Family
	selector: string
	source: string
	inline?: boolean
}> = [
	{ px: 12, family: 'admin', selector: '.adminLayout', source: 'pages/admin/admin.module.css:23' },
	{
		px: 14,
		family: 'admin',
		selector: '.adminSidebarTitle',
		source: 'pages/admin/admin.module.css:63',
	},
	{
		px: 14,
		family: 'admin',
		selector: '.sectionTitle',
		source: 'pages/admin/admin.module.css:115',
	},
	{ px: 12, family: 'admin', selector: '.subTitle', source: 'pages/admin/admin.module.css:121' },
	{ px: 11, family: 'admin', selector: '.dataDisplay', source: 'pages/admin/admin.module.css:248' },
	{
		px: 12,
		family: 'admin',
		selector: '.progressLog h5',
		source: 'pages/admin/admin.module.css:316',
	},
	{
		px: 11,
		family: 'admin',
		selector: '.logContainer',
		source: 'pages/admin/admin.module.css:330',
	},
	{ px: 11, family: 'admin', selector: '.fieldLabel', source: 'pages/admin/admin.module.css:384' },
	{ px: 12, family: 'admin', selector: '.fieldValue', source: 'pages/admin/admin.module.css:392' },
	{
		px: 12,
		family: 'admin',
		selector: '.adminReleaseMeta',
		source: 'pages/admin/admin.module.css:453',
	},
	{
		px: 11,
		family: 'admin',
		selector: '.adminReleaseValue',
		source: 'pages/admin/admin.module.css:465',
	},
	{ px: 12, family: 'perf', selector: '.perf-sidebar', source: 'perf/perf.css:58' },
	{ px: 12, family: 'perf', selector: '.perf-sidebar h2', source: 'perf/perf.css:65' },
	{ px: 12, family: 'perf', selector: 'main header', source: 'perf/perf.css:93' },
	{ px: 12, family: 'perf', selector: "button[role='combobox']", source: 'perf/perf.css:132' },
	{ px: 12, family: 'perf', selector: "[role='listbox']", source: 'perf/perf.css:153' },
	{ px: 17, family: 'perf', selector: 'h2', source: 'perf/perf.css:212' },
	{ px: 14, family: 'perf', selector: 'h3', source: 'perf/perf.css:216' },
	{ px: 12, family: 'perf', selector: '.legend', source: 'perf/perf.css:223' },
	{ px: 12, family: 'perf', selector: '.pair', source: 'perf/perf.css:277' },
	{ px: 11, family: 'perf', selector: '.track', source: 'perf/perf.css:297' },
	{ px: 12, family: 'perf', selector: 'table', source: 'perf/perf.css:317' },
	{ px: 11, family: 'perf', selector: 'h3 small', source: 'perf/perf.css:419' },
	{ px: 12, family: 'perf', selector: '.history', source: 'perf/perf.css:438' },
	{ px: 11, family: 'perf', selector: '.trend-detail > svg', source: 'perf/perf.css:565' },
	{
		px: 14,
		family: 'dotcom',
		selector: '.modalContent',
		source: 'tla/components/MaybeForceUserRefresh/MaybeForceUserRefresh.module.css:18',
	},
	{
		px: 16,
		family: 'dotcom',
		selector: '.modalTitle',
		source: 'tla/components/MaybeForceUserRefresh/MaybeForceUserRefresh.module.css:29',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.anonDotDevLink > div',
		source: 'tla/components/TlaAnonDotDevLink/TlaAnonDotDevLink.module.css:11',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.tlaButton',
		source: 'tla/components/TlaButton/button.module.css:19',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.ctaButton',
		source: 'tla/components/TlaCtaButton/cta-button.module.css:15',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.content h1',
		source: 'tla/components/TlaFileError/TlaFileError.module.css:21',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.content p',
		source: 'tla/components/TlaFileError/TlaFileError.module.css:29',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.link',
		source: 'tla/components/TlaFileError/TlaFileError.module.css:37',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.byline',
		source: 'tla/components/TlaSidebar/components/notifications.module.css:44',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.time',
		source: 'tla/components/TlaSidebar/components/notifications.module.css:63',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.message',
		source: 'tla/components/dialogs/TlaInviteDialog.module.css:21',
	},
	{
		px: 16,
		family: 'dotcom',
		selector: '.dialogBody .header',
		source: 'tla/components/dialogs/TlaInviteExpiredDialog.module.css:20',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.message',
		source: 'tla/components/dialogs/TlaInviteExpiredDialog.module.css:27',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authDescription',
		source: 'tla/components/dialogs/auth.module.css:76',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.legalDescription',
		source: 'tla/components/dialogs/auth.module.css:87',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authCtaButton',
		source: 'tla/components/dialogs/auth.module.css:106',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authDivider',
		source: 'tla/components/dialogs/auth.module.css:126',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authLabel',
		source: 'tla/components/dialogs/auth.module.css:150',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authInput',
		source: 'tla/components/dialogs/auth.module.css:161',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authError',
		source: 'tla/components/dialogs/auth.module.css:178',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authTermsOfUse a',
		source: 'tla/components/dialogs/auth.module.css:205',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authCheckboxLabel',
		source: 'tla/components/dialogs/auth.module.css:221',
	},
	{
		px: 20,
		family: 'dotcom',
		selector: '.authOtpBox',
		source: 'tla/components/dialogs/auth.module.css:263',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authResendWrapper',
		source: 'tla/components/dialogs/auth.module.css:304',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authResendButton',
		source: 'tla/components/dialogs/auth.module.css:318',
	},
	{
		px: 16,
		family: 'dotcom',
		selector: '.authInput',
		source: 'tla/components/dialogs/auth.module.css:352',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.authInput::placeholder',
		source: 'tla/components/dialogs/auth.module.css:356',
	},
	{
		px: 16,
		family: 'dotcom',
		selector: '.feedbackDialogTextArea',
		source: 'tla/components/dialogs/dialogs.module.css:31',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.cookieText',
		source: 'tla/components/dialogs/dialogs.module.css:75',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.cookieButton',
		source: 'tla/components/dialogs/dialogs.module.css:104',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.memberRole',
		source: 'tla/components/dialogs/dialogs.module.css:282',
	},
	{
		px: 13,
		family: 'dotcom',
		selector: '.libraryName',
		source: 'tla/components/dialogs/dialogs.module.css:341',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.libraryCount',
		source: 'tla/components/dialogs/dialogs.module.css:352',
	},
	{
		px: 12,
		family: 'dotcom',
		selector: '.inlineButton',
		source: 'tla/components/dialogs/dialogs.module.css:462',
	},
	{ px: 16, family: 'dotcom', selector: '.tla select', source: 'tla.css:16' },
	{ px: 12, family: 'dotcom', selector: '.tla .tl-container', source: 'tla.css:88' },
	{ px: 12, family: 'dotcom', selector: 'body', source: 'globals.css:72' },
	{ px: 12, family: 'dotcom', selector: '.error-page__content h1', source: 'globals.css:169' },
	{ px: 12, family: 'dotcom', selector: '.error-page__content p', source: 'globals.css:176' },
	{
		px: 12,
		family: 'dotcom',
		selector: '.error-page__container button',
		source: 'globals.css:185',
	},
	{ px: 16, family: 'dotcom', selector: '.board-history__month-header', source: 'globals.css:219' },
	{ px: 14, family: 'dotcom', selector: '.iframe-warning__link', source: 'globals.css:286' },
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-preview-more',
		source: 'canvas/canvas.css:329',
	},
	{ px: 12, family: 'commenting', selector: '.tlui-cmt-author', source: 'ui/comments.css:59' },
	{ px: 12, family: 'commenting', selector: '.tlui-cmt-time', source: 'ui/comments.css:69' },
	{ px: 12, family: 'commenting', selector: '.tlui-cmt-text', source: 'ui/comments.css:85' },
	{ px: 12, family: 'commenting', selector: '.tlui-cmt-see-more', source: 'ui/comments.css:135' },
	{ px: 12, family: 'commenting', selector: '.tlui-cmt-input', source: 'ui/comments.css:254' },
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-input__placeholder',
		source: 'ui/comments.css:283',
	},
	{
		px: 16,
		family: 'commenting',
		selector: '.tlui-cmt-input__placeholder',
		source: 'ui/comments.css:296',
	},
	{ px: 14, family: 'commenting', selector: '.tlui-cmt-pin', source: 'ui/comments.css:384' },
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-count-badge',
		source: 'ui/comments.css:413',
	},
	{ px: 10, family: 'commenting', selector: '.tlui-cmt-reaction', source: 'ui/comments.css:436' },
	{
		px: 13,
		family: 'commenting',
		selector: '.tlui-cmt-reaction__emoji',
		source: 'ui/comments.css:454',
	},
	{
		px: 21,
		family: 'commenting',
		selector: '.tlui-cmt-emoji-picker__item',
		source: 'ui/comments.css:489',
	},
	{
		px: 28,
		family: 'commenting',
		selector: '.tlui-cmt-empty__icon',
		source: 'ui/comments.css:524',
	},
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-empty__message',
		source: 'ui/comments.css:530',
	},
	{
		px: 14,
		family: 'commenting',
		selector: '.tlui-button:is(.tlui-cmt-icon-btn, .tlui-cmt-thread__action, .tlui-cmt-header-btn)',
		source: 'ui/comments.css:632',
	},
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-thread__resolved',
		source: 'ui/comments.css:666',
	},
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-list__header-title',
		source: 'ui/comments.css:784',
	},
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-list__empty',
		source: 'ui/comments.css:804',
	},
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-list__item-preview',
		source: 'ui/comments.css:857',
	},
	{
		px: 11,
		family: 'commenting',
		selector: '.tlui-cmt-list__item-meta',
		source: 'ui/comments.css:874',
	},
	{
		px: 12,
		family: 'commenting',
		selector: '.tlui-cmt-card__replies',
		source: 'ui/comments.css:906',
	},
	{
		px: 12,
		family: 'libraries',
		selector: '.tlui-libraries-panel',
		source: 'canvas/canvas.css:28',
	},
	{
		px: 12,
		family: 'libraries',
		selector: '.tlui-libraries-sheet__close',
		source: 'canvas/canvas.css:93',
	},
	{
		px: 11,
		family: 'libraries',
		selector: '.tlui-libraries-tile__placeholder',
		source: 'canvas/canvas.css:421',
	},
	{
		px: 12,
		family: 'libraries',
		selector: '.tlui-libraries-menu__item',
		source: 'canvas/canvas.css:505',
	},
	{
		px: 12,
		family: 'libraries',
		selector: '.tlui-libraries-browse__added',
		source: 'canvas/canvas.css:898',
	},
	{
		px: 12,
		family: 'libraries',
		selector: '.tlui-libraries-details__facts',
		source: 'canvas/canvas.css:1117',
	},
	{ px: 11, family: 'mentions', selector: '.tlui-cmt-avatar', source: 'mentions/mentions.css:12' },
	{
		px: 10,
		family: 'mentions',
		selector: '.tlui-cmt-mention-list__item .tlui-cmt-avatar',
		source: 'mentions/mentions.css:55',
	},
	{
		px: 12,
		family: 'mentions',
		selector: '.tlui-cmt-mention-list__name',
		source: 'mentions/mentions.css:67',
	},
	{
		px: 12,
		family: 'mentions',
		selector: '.tlui-cmt-mention-list__secondary',
		source: 'mentions/mentions.css:82',
	},
	{
		px: 12,
		family: 'mentions',
		selector: '.tlui-menu.tlui-cmt-mention-list--empty',
		source: 'mentions/mentions.css:95',
	},
	{
		px: 14,
		family: 'dotcom',
		selector: '<strong style={{ fontSize: 14 }}>',
		source: 'tla/components/TlaEditor/SlurpFailure.tsx:27',
		inline: true,
	},
]

const sortedUnique = (sizes: number[]) => [...new Set(sizes)].sort((a, b) => a - b)
const DISTINCT = sortedUnique(HARDCODED.map((h) => h.px))
const ALL_SIZES = sortedUnique([...DISTINCT, ...CLASSES.map((c) => c.px)])
const COUNT_12 = HARDCODED.filter((h) => h.px === 12).length
const COUNT_SMALL = HARDCODED.filter((h) => h.px === 11 || h.px === 12).length
const countOf = (px: number, family: Family) =>
	HARDCODED.filter((h) => h.px === px && h.family === family).length

const PAGE_CSS = `
.page {
	min-height: 100vh;
	background: var(--tl-color-background);
	color: var(--tl-color-text);
	font-family: var(--tla-font-ui);
	padding: 24px 40px 80px;
	box-sizing: border-box;
}
.page__header { max-width: 800px; margin-bottom: 32px; }
.page__title { font-size: 28px; font-weight: 700; margin: 0 0 12px; }
.page__lede { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0; }
.page__lede strong { color: var(--tl-color-text-0); font-weight: 600; }
.page__lede code, .section__note code, .callout code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 40px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 800px; }
.stats { display: flex; gap: 16px; flex-wrap: wrap; }
.stat { border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 20px; min-width: 150px; background: var(--tl-color-panel); }
.stat[data-accent] { border-color: var(--tl-color-warning, #cb4b16); }
.stat__n { font-size: 26px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-accent] .stat__n { color: var(--tl-color-warning, #cb4b16); }
.stat__label { font-size: 12px; color: var(--tl-color-text-1); margin-top: 4px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }
.ts { border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 14px 16px; background: var(--tl-color-panel); display: flex; flex-direction: column; gap: 8px; overflow: hidden; }
.ts__render { color: var(--tl-color-text); line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ts__meta { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.ts__px { font-size: 12px; font-weight: 700; font-family: ui-monospace, monospace; color: var(--tl-color-text-0); }
.ts__sel { font-size: 11px; font-family: ui-monospace, monospace; color: var(--tl-color-text-1); }
.ts__tag { font-size: 9px; text-transform: uppercase; letter-spacing: 0.04em; font-family: ui-monospace, monospace; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--tl-color-warning, #cb4b16) 16%, transparent); color: var(--tl-color-warning, #cb4b16); }
.ts__family { font-size: 9px; text-transform: uppercase; letter-spacing: 0.04em; font-family: ui-monospace, monospace; padding: 1px 6px; border-radius: 999px; background: var(--tl-color-low); color: var(--tl-color-text-1); }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; }
.matrix th, .matrix td { text-align: right; padding: 6px 14px; border-bottom: 1px solid var(--tl-color-divider); }
.matrix th:first-child, .matrix td:first-child { text-align: left; padding-left: 0; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix td[data-zero] { color: var(--tl-color-text-3); opacity: 0.4; }
.ts__src { font-size: 10px; font-family: ui-monospace, monospace; color: var(--tl-color-text-3); border-top: 1px dashed var(--tl-color-divider); padding-top: 6px; }
.callout { font-size: 13px; line-height: 1.7; color: var(--tl-color-text-1); background: var(--tl-color-low); border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 18px; max-width: 860px; }
.callout strong { color: var(--tl-color-text-0); font-weight: 600; }
.callout em { font-style: italic; }
`
