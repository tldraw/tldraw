/* eslint-disable tldraw/jsx-no-literals */
import { ReactNode, useLayoutEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import { DEFAULT_THEME, TLDefaultColor } from 'tldraw'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'

/**
 * Dev-only inventory of colour: the CSS tokens the SDK and dotcom declare per theme, read from the
 * loaded stylesheets, and the shape palette from the SDK's default theme object.
 *
 * Route: /dev/components/colors.
 */

const THEMES = ['light', 'dark'] as const
type Theme = (typeof THEMES)[number]

const THEME_CLASSES: Record<Theme, string> = {
	light: 'tl-theme__light tla-theme__light',
	dark: 'tl-theme__dark tla-theme__dark',
}

const THEME_SELECTOR = /\.tla?-theme__(light|dark)\b/
const COLOR_TOKEN = /^--tla?-color-/

/** Every colour token the loaded stylesheets declare under a light or dark theme selector. */
function readColorTokenNames(): string[] {
	const names = new Set<string>()
	const visit = (rules: CSSRuleList) => {
		for (const rule of Array.from(rules)) {
			if (rule instanceof CSSStyleRule) {
				if (!THEME_SELECTOR.test(rule.selectorText)) continue
				for (const name of Array.from(rule.style)) {
					if (COLOR_TOKEN.test(name)) names.add(name)
				}
			} else if (rule instanceof CSSGroupingRule) {
				visit(rule.cssRules)
			}
		}
	}
	for (const sheet of Array.from(document.styleSheets)) {
		try {
			visit(sheet.cssRules)
		} catch {
			// A cross-origin stylesheet can't be read, and declares none of these tokens.
		}
	}
	return [...names].sort()
}

const GROUPS: ReadonlyArray<readonly [string, RegExp]> = [
	['Text', /^--tl-color-text/],
	['Named', /^--tl-color-(primary|success|info|warning|danger)$/],
	['Surfaces', /^--tl-color-(background|panel|low|overlay|tooltip|divider)/],
	['Muted and hint', /^--tl-color-(muted|hint)/],
	['Selection and focus', /^--tl-color-(selection|selected|focus)/],
	['Canvas', /^--tl-color-grid/],
	['dotcom', /^--tla-color-/],
]

function groupOf(name: string) {
	const group = GROUPS.find(([, test]) => test.test(name))
	return group ? group[0] : 'Other'
}

interface TokenRow {
	name: string
	values: Record<Theme, string>
}

function useColorTokens(root: HTMLElement | null): TokenRow[] {
	const [rows, setRows] = useState<TokenRow[]>([])
	useLayoutEffect(() => {
		if (!root) return
		const probes = THEMES.map((theme) => {
			const probe = document.createElement('div')
			probe.className = THEME_CLASSES[theme]
			root.appendChild(probe)
			return [theme, getComputedStyle(probe), probe] as const
		})
		setRows(
			readColorTokenNames().map((name) => ({
				name,
				values: Object.fromEntries(
					probes.map(([theme, style]) => [theme, style.getPropertyValue(name).trim()])
				) as Record<Theme, string>,
			}))
		)
		for (const [, , probe] of probes) probe.remove()
	}, [root])
	return rows
}

const Swatch = ({ theme, color }: { theme: Theme; color: string }): ReactNode => (
	<span className={`swatchCell ${THEME_CLASSES[theme]}`}>
		<span className="swatch" style={{ background: color }} />
	</span>
)

const SHAPE_COLORS = Object.entries(DEFAULT_THEME.colors.light).flatMap(([name, value]) =>
	typeof value === 'object' ? [name] : []
)
const SHAPE_SINGLES = Object.entries(DEFAULT_THEME.colors.light).flatMap(([name, value]) =>
	typeof value === 'string' ? [name] : []
)
const VARIANTS = Object.keys(
	DEFAULT_THEME.colors.light[SHAPE_COLORS[0] as keyof typeof DEFAULT_THEME.colors.light] as object
) as Array<keyof TLDefaultColor>

/** Colours both systems declare, as [theme object key, CSS token]. */
const DECLARED_TWICE: ReadonlyArray<readonly [string, string]> = [
	['background', '--tl-color-background'],
	['text', '--tl-color-text'],
	['selectionFill', '--tl-color-selection-fill'],
	['selectionStroke', '--tl-color-selection-stroke'],
	['selectedContrast', '--tl-color-selected-contrast'],
]

/** The browser's own serialisation of a colour, so two notations of one colour compare equal. */
function resolveColor(root: HTMLElement, color: string) {
	const probe = document.createElement('span')
	probe.style.color = color
	root.appendChild(probe)
	const resolved = getComputedStyle(probe).color
	probe.remove()
	return resolved
}

function shapeColor(theme: Theme, name: string, variant?: keyof TLDefaultColor): string {
	const value = (DEFAULT_THEME.colors[theme] as unknown as Record<string, string | TLDefaultColor>)[
		name
	]
	if (typeof value === 'string') return value
	return variant ? value[variant] : ''
}

export function Component() {
	const [root, setRoot] = useState<HTMLDivElement | null>(null)
	const tokens = useColorTokens(root)
	const groups = [...GROUPS.map(([label]) => label), 'Other']
		.map((label) => [label, tokens.filter((t) => groupOf(t.name) === label)] as const)
		.filter(([, rows]) => rows.length > 0)
	const sdkCount = tokens.filter((t) => t.name.startsWith('--tl-')).length
	const missing = tokens.filter((t) => THEMES.some((theme) => !t.values[theme]))

	return (
		<div
			ref={setRoot}
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Colour — dev</title>
			</Helmet>
			<style>{PAGE_CSS + SPECIMEN_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Colour</h1>
					<p className="page__lede">
						Two colour systems. The UI is coloured by CSS custom properties that each theme class
						redeclares: <code>--tl-color-*</code> from the SDK and <code>--tla-color-*</code> from
						dotcom. Shapes are coloured from the theme object in JS (
						<code>DEFAULT_THEME.colors</code>), which the style panel also reads for its swatches;
						nothing writes those values into CSS custom properties.
					</p>
				</header>

				<section className="section">
					<div className="stats">
						<Stat n={String(sdkCount)} label="SDK colour tokens" />
						<Stat n={String(tokens.length - sdkCount)} label="dotcom colour tokens" />
						<Stat n={String(SHAPE_COLORS.length)} label="shape colours" />
						<Stat n={String(VARIANTS.length)} label="variants per shape colour" />
						<Stat
							n={String(missing.length)}
							label="tokens missing from a theme"
							accent={missing.length > 0}
						/>
					</div>
				</section>

				<section className="section">
					<h2 className="section__title">UI tokens (live)</h2>
					<p className="section__note">
						Every <code>--tl-color-*</code> and <code>--tla-color-*</code> declared under a{' '}
						<code>.tl-theme__*</code> or <code>.tla-theme__*</code> selector in the loaded
						stylesheets, resolved in each theme. Swatches sit on that theme&rsquo;s background, so
						the translucent tokens show as they would in use.
					</p>
					{groups.map(([label, rows]) => (
						<div key={label} className="tokenGroup">
							<h3 className="tokenGroup__title">
								{label} · {rows.length}
							</h3>
							<table className="tokens">
								<thead>
									<tr>
										<th>token</th>
										{THEMES.map((theme) => (
											<th key={theme} colSpan={2}>
												{theme}
											</th>
										))}
									</tr>
								</thead>
								<tbody>
									{rows.map((row) => (
										<tr key={row.name}>
											<td className="tokens__name">{row.name}</td>
											{THEMES.map((theme) => (
												<TokenCells key={theme} theme={theme} value={row.values[theme]} />
											))}
										</tr>
									))}
								</tbody>
							</table>
						</div>
					))}
				</section>

				<section className="section">
					<h2 className="section__title">Declared in both systems (live)</h2>
					<p className="section__note">
						The canvas colours the theme object and the CSS tokens both declare, each resolved by
						the browser so different notations of one colour compare equal.
					</p>
					<table className="tokens">
						<thead>
							<tr>
								<th>theme object</th>
								<th>CSS token</th>
								{THEMES.map((theme) => (
									<th key={theme}>{theme}</th>
								))}
							</tr>
						</thead>
						<tbody>
							{DECLARED_TWICE.map(([key, token]) => (
								<tr key={key}>
									<td className="tokens__name">{key}</td>
									<td className="tokens__name">{token}</td>
									{THEMES.map((theme) => {
										const fromTheme = root ? resolveColor(root, shapeColor(theme, key)) : ''
										const fromToken = tokens.find((t) => t.name === token)?.values[theme] ?? ''
										const same = root !== null && fromTheme === resolveColor(root, fromToken)
										return (
											<td
												key={theme}
												className="tokens__value"
												data-missing={same ? undefined : true}
											>
												{same ? 'match' : `${fromTheme} ≠ ${fromToken}`}
											</td>
										)
									})}
								</tr>
							))}
						</tbody>
					</table>
				</section>

				<section className="section">
					<h2 className="section__title">Shape palette</h2>
					<p className="section__note">
						<code>DEFAULT_THEME.colors</code>: each shape colour carries {VARIANTS.length} variants,
						one per way a shape uses it (stroke, fills, note, frame, highlight).
					</p>
					{THEMES.map((theme) => (
						<div key={theme} className="tokenGroup">
							<h3 className="tokenGroup__title">{theme}</h3>
							<div className="paletteScroll">
								<table className="palette">
									<thead>
										<tr>
											<th />
											{VARIANTS.map((variant) => (
												<th key={variant}>{variant}</th>
											))}
										</tr>
									</thead>
									<tbody>
										{SHAPE_COLORS.map((name) => (
											<tr key={name}>
												<td className="tokens__name">{name}</td>
												{VARIANTS.map((variant) => (
													<td key={variant} title={shapeColor(theme, name, variant)}>
														<Swatch theme={theme} color={shapeColor(theme, name, variant)} />
													</td>
												))}
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</div>
					))}
					<div className="tokenGroup">
						<h3 className="tokenGroup__title">Canvas colours · {SHAPE_SINGLES.length}</h3>
						<table className="tokens">
							<thead>
								<tr>
									<th>key</th>
									{THEMES.map((theme) => (
										<th key={theme} colSpan={2}>
											{theme}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{SHAPE_SINGLES.map((name) => (
									<tr key={name}>
										<td className="tokens__name">{name}</td>
										{THEMES.map((theme) => (
											<TokenCells key={theme} theme={theme} value={shapeColor(theme, name)} />
										))}
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</section>
			</div>
		</div>
	)
}

const TokenCells = ({ theme, value }: { theme: Theme; value: string }): ReactNode => (
	<>
		<td className="tokens__swatch">
			<Swatch theme={theme} color={value} />
		</td>
		<td className="tokens__value" data-missing={value ? undefined : true}>
			{value || 'not declared'}
		</td>
	</>
)

const Stat = ({ n, label, accent }: { n: string; label: string; accent?: boolean }) => (
	<div className="stat" data-accent={accent || undefined}>
		<div className="stat__n">{n}</div>
		<div className="stat__label">{label}</div>
	</div>
)

const PAGE_CSS = `
.page {
	min-height: 100vh;
	background: var(--tl-color-background);
	color: var(--tl-color-text);
	font-family: var(--tla-font-ui);
	padding: 24px 40px 80px;
	box-sizing: border-box;
}
.page__header { max-width: 820px; margin-bottom: 32px; }
.page__title { font-size: 28px; font-weight: 700; margin: 0 0 12px; }
.page__lede { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0; }
.page__lede code, .section__note code { font-family: ui-monospace, monospace; font-size: 0.9em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 44px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 820px; }
.stats { display: flex; gap: 16px; flex-wrap: wrap; }
.stat { border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 20px; min-width: 150px; background: var(--tl-color-panel); }
.stat[data-accent] { border-color: var(--tl-color-warning); }
.stat__n { font-size: 24px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-accent] .stat__n { color: var(--tl-color-warning); }
.stat__label { font-size: 12px; color: var(--tl-color-text-1); margin-top: 4px; }
.tokenGroup { margin-bottom: 28px; }
.tokenGroup__title { font-size: 13px; font-weight: 600; margin: 0 0 8px; color: var(--tl-color-text-1); }
.tokens, .palette { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; }
.tokens th, .palette th { text-align: left; font-weight: 500; color: var(--tl-color-text-3); padding: 4px 12px 4px 0; border-bottom: 1px solid var(--tl-color-divider); }
.tokens td, .palette td { padding: 3px 12px 3px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: middle; }
.tokens__name { white-space: nowrap; padding-right: 24px; }
.tokens__value { color: var(--tl-color-text-1); min-width: 220px; }
.tokens__value[data-missing] { color: var(--tl-color-warning); }
.swatchCell { display: inline-flex; padding: 4px; border-radius: 6px; background: var(--tl-color-background); border: 1px solid var(--tl-color-divider); }
.swatch { display: block; width: 40px; height: 22px; border-radius: 3px; }
.paletteScroll { overflow-x: auto; }
.palette th { white-space: nowrap; font-size: 11px; }
.palette .swatch { width: 28px; }
`
