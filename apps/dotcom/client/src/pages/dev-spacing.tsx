/* eslint-disable tldraw/jsx-no-literals */
import { ReactNode, useLayoutEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { CssDeclaration, scanDeclarations } from './dev-css-scan'

/**
 * Dev-only inventory of spacing and corner radius: the SDK's two scales, and how the loaded
 * stylesheets' padding, margin, gap and border-radius values use them.
 *
 * Route: /dev/components/spacing.
 */

interface Family {
	key: 'space' | 'radius'
	title: string
	property: RegExp
}

const FAMILIES: readonly Family[] = [
	{ key: 'space', title: 'Spacing', property: /^(padding|margin|gap|row-gap|column-gap)(-|$)/ },
	{ key: 'radius', title: 'Radius', property: /radius$/ },
]

type PartKind = 'token' | 'other variable' | 'px literal' | 'relative or computed'

interface Part {
	kind: PartKind
	text: string
	px?: number
	declaration: CssDeclaration
}

/** A value's space-separated parts, keeping whatever is inside parentheses together. */
function splitValue(value: string): string[] {
	const parts: string[] = []
	let depth = 0
	let current = ''
	for (const char of value) {
		if (char === '(') depth++
		if (char === ')') depth--
		if ((char === ' ' || char === '/') && depth === 0) {
			if (current) parts.push(current)
			current = ''
		} else {
			current += char
		}
	}
	if (current) parts.push(current)
	return parts
}

const IGNORED = /^(0|0px|auto|inherit|initial|unset|none)$/

function classify(family: Family, declaration: CssDeclaration): Part[] {
	return splitValue(declaration.value).flatMap((text): Part[] => {
		if (IGNORED.test(text)) return []
		if (new RegExp(`^var\\(--tl-${family.key}-\\d+\\)$`).test(text)) {
			return [{ kind: 'token', text, declaration }]
		}
		if (text.startsWith('var(')) return [{ kind: 'other variable', text, declaration }]
		const px = text.match(/^-?(\d*\.?\d+)px$/)
		if (px) return [{ kind: 'px literal', text, px: Number(px[1]), declaration }]
		return [{ kind: 'relative or computed', text, declaration }]
	})
}

function useScale(root: HTMLElement | null, key: Family['key']) {
	const [scale, setScale] = useState<Array<{ token: string; px: number }>>([])
	useLayoutEffect(() => {
		if (!root) return
		const style = getComputedStyle(root)
		const found = []
		for (let i = 0; i <= 12; i++) {
			const token = `--tl-${key}-${i}`
			const value = style.getPropertyValue(token).trim()
			if (value) found.push({ token, px: parseFloat(value) })
		}
		setScale(found)
	}, [root, key])
	return scale
}

function useParts(family: Family) {
	const [parts, setParts] = useState<Part[]>([])
	useLayoutEffect(() => {
		setParts(
			scanDeclarations((property) => family.property.test(property)).flatMap((d) =>
				classify(family, d)
			)
		)
	}, [family])
	return parts
}

export function Component() {
	const [root, setRoot] = useState<HTMLDivElement | null>(null)
	return (
		<div
			ref={setRoot}
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Spacing and radius — dev</title>
			</Helmet>
			<style>{PAGE_CSS + SPECIMEN_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Spacing and radius</h1>
					<p className="page__lede">
						The SDK declares a spacing scale (<code>--tl-space-*</code>) and a radius scale (
						<code>--tl-radius-*</code>) on <code>.tl-container</code>; dotcom declares neither of
						its own. Below each scale, every padding, margin, gap and border-radius value in the
						loaded stylesheets, split into its parts as the browser serialises it (repeated sides
						collapse, invalid declarations are dropped) and sorted by whether it uses the scale.
					</p>
				</header>
				{FAMILIES.map((family) => (
					<FamilySection key={family.key} family={family} root={root} />
				))}
			</div>
		</div>
	)
}

function FamilySection({ family, root }: { family: Family; root: HTMLElement | null }) {
	const scale = useScale(root, family.key)
	const parts = useParts(family)
	const tokenPx = new Map(scale.map((s) => [s.px, s.token]))
	const count = (kind: PartKind) => parts.filter((p) => p.kind === kind).length
	const literals = parts.filter((p) => p.kind === 'px literal')
	const onScale = literals.filter((p) => p.px !== undefined && tokenPx.has(p.px))

	const byValue = [...groupBy(literals, (p) => p.px ?? 0).entries()].sort(
		(a, b) => b[1].length - a[1].length || a[0] - b[0]
	)
	const bySource = [...groupBy(parts, (p) => p.declaration.source).entries()].sort(
		(a, b) => b[1].length - a[1].length
	)

	return (
		<>
			<section className="section">
				<h2 className="section__title">{family.title} scale (live)</h2>
				<div className="scale">
					{scale.map(({ token, px }) => (
						<div key={token} className="scale__row">
							<span className="scale__token">{token}</span>
							<span className="scale__px">{px}px</span>
							{family.key === 'space' ? (
								<span className="scale__bar" style={{ width: `var(${token})` }} />
							) : (
								<span className="scale__box" style={{ borderRadius: `var(${token})` }} />
							)}
						</div>
					))}
				</div>
			</section>

			<section className="section">
				<h2 className="section__title">{family.title} values in use (live)</h2>
				<div className="stats">
					<Stat n={String(parts.length)} label="value parts" />
					<Stat n={String(count('token'))} label="use the scale" />
					<Stat n={String(literals.length)} label="raw px literals" accent />
					<Stat n={String(onScale.length)} label="literals equal to a scale step" />
					<Stat n={String(count('other variable'))} label="use another variable" />
					<Stat n={String(count('relative or computed'))} label="relative or computed" />
				</div>
			</section>

			<section className="section">
				<h3 className="tokenGroup__title">Raw px literals, by value</h3>
				<table className="matrix">
					<thead>
						<tr>
							<th>value</th>
							<th>uses</th>
							<th>scale step with that value</th>
							<th>files</th>
							<th>example</th>
						</tr>
					</thead>
					<tbody>
						{byValue.map(([px, uses]) => (
							<tr key={px}>
								<td>{px}px</td>
								<td>{uses.length}</td>
								<td>{tokenPx.get(px) ?? '—'}</td>
								<td>{new Set(uses.map((u) => u.declaration.source)).size}</td>
								<td className="matrix__example">
									{uses[0].declaration.selector} {'{'} {uses[0].declaration.property}:{' '}
									{uses[0].declaration.value} {'}'}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</section>

			<section className="section">
				<h3 className="tokenGroup__title">By stylesheet</h3>
				<table className="matrix">
					<thead>
						<tr>
							<th>stylesheet</th>
							<th>value parts</th>
							<th>use the scale</th>
							<th>raw px</th>
						</tr>
					</thead>
					<tbody>
						{bySource.map(([source, sourceParts]) => (
							<tr key={source}>
								<td>{source}</td>
								<td>{sourceParts.length}</td>
								<td>{sourceParts.filter((p) => p.kind === 'token').length}</td>
								<td>{sourceParts.filter((p) => p.kind === 'px literal').length}</td>
							</tr>
						))}
					</tbody>
				</table>
			</section>
		</>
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

const Stat = ({ n, label, accent }: { n: string; label: string; accent?: boolean }): ReactNode => (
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
.page__lede code { font-family: ui-monospace, monospace; font-size: 0.9em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 36px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 12px; }
.tokenGroup__title { font-size: 13px; font-weight: 600; margin: 0 0 8px; color: var(--tl-color-text-1); }
.stats { display: flex; gap: 16px; flex-wrap: wrap; }
.stat { border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 20px; min-width: 140px; background: var(--tl-color-panel); }
.stat[data-accent] { border-color: var(--tl-color-warning); }
.stat__n { font-size: 24px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-accent] .stat__n { color: var(--tl-color-warning); }
.stat__label { font-size: 12px; color: var(--tl-color-text-1); margin-top: 4px; }
.scale { display: grid; gap: 8px; max-width: 560px; }
.scale__row { display: grid; grid-template-columns: 140px 48px 1fr; align-items: center; gap: 12px; font-family: ui-monospace, monospace; font-size: 12px; }
.scale__px { color: var(--tl-color-text-3); }
.scale__bar { display: block; height: 14px; background: var(--tl-color-primary); border-radius: 2px; }
.scale__box { display: block; width: 56px; height: 40px; background: var(--tl-color-panel); border: 1px solid var(--tl-color-text-3); }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; max-width: 1100px; }
.matrix th, .matrix td { text-align: left; padding: 5px 16px 5px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix__example { color: var(--tl-color-text-1); max-width: 560px; overflow-wrap: anywhere; }
`
