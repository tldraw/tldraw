/* eslint-disable tldraw/jsx-no-literals */
import { useLayoutEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { CssDeclaration, scanDeclarations } from './dev-css-scan'

/**
 * Dev-only inventory of dividers: the elements whose class names a divider or separator, and the
 * one-pixel borders that separate groups without an element.
 *
 * Route: /dev/components/dividers.
 */

const DIVIDER_CLASS = /divider|separator/i
const BORDER_SIDE = /^border(-(top|bottom|left|right|block|inline)(-(start|end))?)?$/
const ONE_PIXEL_LINE = /^1px\s+solid\s+(.+)$/

interface DividerRule {
	selector: string
	/** True when the selector only matches inside a parent or alongside a sibling. */
	contextual: boolean
	declarations: CssDeclaration[]
}

interface DividerClass {
	/** The class a bare element can carry. */
	className: string
	source: string
	rules: DividerRule[]
}

interface BorderLine {
	declaration: CssDeclaration
	colour: string
}

function lastClass(selector: string) {
	const classes = selector.match(/\.[A-Za-z_][\w-]*/g)
	return classes ? classes[classes.length - 1].slice(1) : undefined
}

function useDividers() {
	const [state, setState] = useState<{ classes: DividerClass[]; borders: BorderLine[] }>({
		classes: [],
		borders: [],
	})
	useLayoutEffect(() => {
		const all = scanDeclarations(() => true)
		const bySelector = new Map<string, CssDeclaration[]>()
		for (const declaration of all) {
			if (
				!declaration.selector.split(',').some((part) => DIVIDER_CLASS.test(lastClass(part) ?? ''))
			) {
				continue
			}
			const key = `${declaration.source} ${declaration.selector}`
			bySelector.set(key, [...(bySelector.get(key) ?? []), declaration])
		}
		const byClass = new Map<string, DividerClass>()
		for (const declarations of bySelector.values()) {
			const { selector, source } = declarations[0]
			for (const part of selector.split(',').map((p) => p.trim())) {
				const className = lastClass(part)
				if (!className || !DIVIDER_CLASS.test(className)) continue
				const contextual = !new RegExp(`^\\.${className}(::?[\\w-]+(\\([^)]*\\))?)*$`).test(part)
				const entry = byClass.get(className) ?? { className, source, rules: [] }
				entry.rules.push({ selector: part, contextual, declarations })
				byClass.set(className, entry)
			}
		}
		const classes = [...byClass.values()]
		const borders = all.flatMap((declaration): BorderLine[] => {
			if (!BORDER_SIDE.test(declaration.property)) return []
			const match = declaration.value.match(ONE_PIXEL_LINE)
			return match ? [{ declaration, colour: match[1] }] : []
		})
		setState({ classes, borders })
	}, [])
	return state
}

export function Component() {
	const { classes, borders } = useDividers()
	const byColour = [...groupBy(borders, (b) => b.colour)].sort((a, b) => b[1].length - a[1].length)
	const elementClasses = classes

	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Dividers — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Dividers</h1>
					<p className="page__lede">
						There is no divider component. Some surfaces add an element whose class draws a line;
						the SDK&rsquo;s menus, style panel and toolbar instead border every group but the last.
						Both are read from the loaded stylesheets.
					</p>
				</header>

				<section className="section">
					<div className="stats">
						<Stat n={String(elementClasses.length)} label="divider element classes" />
						<Stat n={String(borders.length)} label="1px border declarations" />
						<Stat n={String(byColour.length)} label="colours those borders use" accent />
					</div>
				</section>

				<section className="section">
					<h2 className="section__title">Divider elements (live)</h2>
					<p className="section__note">
						Each class on a bare element in a 200px box. A selector marked contextual only matches
						inside its parent or next to a sibling, so the bare element may draw nothing.
					</p>
					<table className="matrix">
						<thead>
							<tr>
								<th>bare element</th>
								<th>draws alone</th>
								<th>rules</th>
								<th>stylesheet</th>
							</tr>
						</thead>
						<tbody>
							{classes.map((c) => (
								<DividerRow key={c.className} divider={c} />
							))}
						</tbody>
					</table>
				</section>

				<section className="section">
					<h2 className="section__title">One-pixel borders, by colour (live)</h2>
					<p className="section__note">
						Every <code>border</code> or border-side declaration that is <code>1px solid</code>,
						dividers and outlines alike, grouped by its colour.
					</p>
					{byColour.map(([colour, lines]) => (
						<details key={colour} className="colourGroup">
							<summary>
								<span className="swatch" style={{ background: colour }} />
								<code>{colour}</code> · {plural(lines.length, 'declaration')} in{' '}
								{plural(new Set(lines.map((l) => l.declaration.source)).size, 'stylesheet')}
							</summary>
							<table className="matrix">
								<tbody>
									{lines.map(({ declaration: d }, i) => (
										<tr key={i}>
											<td>{d.selector}</td>
											<td>{d.property}</td>
											<td>{d.source}</td>
										</tr>
									))}
								</tbody>
							</table>
						</details>
					))}
				</section>
			</div>
		</div>
	)
}

function plural(n: number, noun: string) {
	return `${n} ${noun}${n === 1 ? '' : 's'}`
}

/** What a bare element with this class draws: its own box, or a pseudo-element. */
function drawnBy(element: Element) {
	const draws = (style: CSSStyleDeclaration, rect: { width: number; height: number }) => {
		const filled =
			style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent'
		const bordered = ['Top', 'Right', 'Bottom', 'Left'].some(
			(side) => parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0
		)
		return (filled && rect.width > 0 && rect.height > 0) || bordered
	}
	const parts: string[] = []
	if (draws(getComputedStyle(element), element.getBoundingClientRect())) parts.push('the element')
	for (const pseudo of ['::before', '::after']) {
		const style = getComputedStyle(element, pseudo)
		if (style.content === 'none' || style.content === 'normal') continue
		const rect = { width: parseFloat(style.width) || 0, height: parseFloat(style.height) || 0 }
		if (draws(style, rect)) parts.push(pseudo)
	}
	return parts
}

function DividerRow({ divider }: { divider: DividerClass }) {
	const [element, setElement] = useState<HTMLDivElement | null>(null)
	const [drawn, setDrawn] = useState<string[]>()
	useLayoutEffect(() => {
		if (element) setDrawn(drawnBy(element))
	}, [element])
	return (
		<tr>
			<td>
				<div className="dividerBox">
					<div ref={setElement} className={divider.className} />
				</div>
			</td>
			<td>{drawn && (drawn.length > 0 ? drawn.join(', ') : 'nothing')}</td>
			<td className="matrix__decls">
				{divider.rules.map((rule) => (
					<div key={rule.selector} className="rule">
						<div>
							{rule.selector}
							{rule.contextual && <span className="tag">contextual</span>}
						</div>
						{rule.declarations.map((d) => `  ${d.property}: ${d.value}`).join('\n')}
					</div>
				))}
			</td>
			<td>{divider.source}</td>
		</tr>
	)
}

function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
	const groups = new Map<K, T[]>()
	for (const item of items) {
		const k = key(item)
		const group = groups.get(k)
		if (group) group.push(item)
		else groups.set(k, [item])
	}
	return groups
}

function Stat({ n, label, accent }: { n: string; label: string; accent?: boolean }) {
	return (
		<div className="stat" data-accent={accent || undefined}>
			<div className="stat__n">{n}</div>
			<div className="stat__label">{label}</div>
		</div>
	)
}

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
.section { margin-bottom: 40px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 8px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 820px; }
.section__note code, .colourGroup code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.stats { display: flex; gap: 16px; flex-wrap: wrap; }
.stat { border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 20px; min-width: 140px; background: var(--tl-color-panel); }
.stat[data-accent] { border-color: var(--tl-color-warning); }
.stat__n { font-size: 24px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-accent] .stat__n { color: var(--tl-color-warning); }
.stat__label { font-size: 12px; color: var(--tl-color-text-1); margin-top: 4px; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; max-width: 1200px; }
.matrix th, .matrix td { text-align: left; padding: 8px 16px 8px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix__decls { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--tl-color-text-1); }
.matrix td:last-child { overflow-wrap: anywhere; min-width: 160px; }
.rule + .rule { margin-top: 8px; }
.dividerBox { position: relative; display: flex; flex-direction: column; justify-content: center; width: 200px; min-height: 32px; padding: 8px; box-sizing: border-box; background: var(--tl-color-panel); border-radius: 4px; outline: 1px dashed var(--tl-color-text-3); outline-offset: -1px; }
.tag { margin-left: 8px; font-size: 10px; padding: 1px 5px; border-radius: 3px; background: var(--tl-color-low); color: var(--tl-color-text-3); }
.colourGroup { margin-bottom: 8px; font-size: 13px; }
.colourGroup summary { cursor: pointer; display: flex; align-items: center; gap: 8px; }
.colourGroup .matrix { margin: 8px 0 16px 24px; }
.swatch { display: inline-block; width: 14px; height: 14px; border-radius: 3px; border: 1px solid var(--tl-color-text-3); }
`
