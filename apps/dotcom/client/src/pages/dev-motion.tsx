/* eslint-disable tldraw/jsx-no-literals */
import { ReactNode, useLayoutEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { CssDeclaration, scanDeclarations, scanKeyframes, scanMediaRules } from './dev-css-scan'

/**
 * Dev-only inventory of motion: every transition and animation timing in the loaded stylesheets,
 * the @keyframes they run, and what honours a reduced-motion preference.
 *
 * Route: /dev/components/motion.
 */

interface Timing {
	kind: 'transition' | 'animation'
	ms?: number
	easing?: string
	declaration: CssDeclaration
}

const TIME = /^-?(\d*\.?\d+)(m?s)$/
const EASING =
	/^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|(cubic-bezier|steps|linear)\(.*\))$/

/** Splits on `separator` outside parentheses. */
function splitTopLevel(value: string, separator: string): string[] {
	const parts: string[] = []
	let depth = 0
	let current = ''
	for (const char of value) {
		if (char === '(') depth++
		if (char === ')') depth--
		if (char === separator && depth === 0) {
			if (current.trim()) parts.push(current.trim())
			current = ''
		} else {
			current += char
		}
	}
	if (current.trim()) parts.push(current.trim())
	return parts
}

function toMs(text: string) {
	const match = text.match(TIME)
	if (!match) return undefined
	return match[2] === 's' ? Number(match[1]) * 1000 : Number(match[1])
}

/** The timings in one declaration: a shorthand's items, or a longhand's comma-separated values. */
function parseTimings(declaration: CssDeclaration): Timing[] {
	const kind = declaration.property.startsWith('transition') ? 'transition' : 'animation'
	const items = splitTopLevel(declaration.value, ',')
	if (declaration.property.endsWith('-duration')) {
		return items.map((item) => ({ kind, ms: toMs(item), declaration }))
	}
	if (declaration.property.endsWith('-timing-function')) {
		return items.map((item) => ({ kind, easing: item, declaration }))
	}
	return items.flatMap((item) => {
		const parts = splitTopLevel(item, ' ')
		if (parts.length === 1 && /^(none|all)$/.test(parts[0])) return []
		const duration = parts.find((part) => TIME.test(part))
		return [
			{
				kind,
				ms: duration ? toMs(duration) : undefined,
				easing: parts.find((part) => EASING.test(part)) ?? 'ease',
				declaration,
			},
		]
	})
}

const TIMING_PROPERTY = /^(transition|animation)(-duration|-timing-function)?$/

function useMotion() {
	const [state, setState] = useState<{
		timings: Timing[]
		keyframes: ReturnType<typeof scanKeyframes>
		animationNames: string[]
		reducedMotion: ReturnType<typeof scanMediaRules>
	}>({ timings: [], keyframes: [], animationNames: [], reducedMotion: [] })
	useLayoutEffect(() => {
		const declarations = scanDeclarations((property) => TIMING_PROPERTY.test(property))
		const animationValues = scanDeclarations((p) => p === 'animation' || p === 'animation-name')
		setState({
			timings: declarations.flatMap(parseTimings),
			keyframes: scanKeyframes(),
			animationNames: animationValues.map((d) => d.value),
			reducedMotion: scanMediaRules((condition) => condition.includes('prefers-reduced-motion')),
		})
	}, [])
	return state
}

export function Component() {
	const { timings, keyframes, animationNames, reducedMotion } = useMotion()
	const [played, setPlayed] = useState(false)

	const durations = [
		...groupBy(
			timings.filter((t) => t.ms !== undefined),
			(t) => t.ms ?? 0
		),
	].sort((a, b) => a[0] - b[0])
	const easings = [
		...groupBy(
			timings.filter((t) => t.easing),
			(t) => t.easing ?? ''
		),
	].sort((a, b) => b[1].length - a[1].length)
	const combos = [
		...groupBy(
			timings.filter((t) => t.ms !== undefined && t.easing),
			(t) => `${t.ms}ms ${t.easing}`
		),
	].sort((a, b) => (a[1][0].ms ?? 0) - (b[1][0].ms ?? 0) || b[1].length - a[1].length)
	const declarations = new Set(timings.map((t) => t.declaration))

	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Motion — dev</title>
			</Helmet>
			<style>{PAGE_CSS + SPECIMEN_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Motion</h1>
					<p className="page__lede">
						Neither the SDK nor dotcom declares a duration or easing token: every timing below is
						written where it is used. Read from the transition and animation declarations in the
						loaded stylesheets.
					</p>
				</header>

				<section className="section">
					<div className="stats">
						<Stat n={String(declarations.size)} label="timing declarations" />
						<Stat n={String(durations.length)} label="distinct durations" accent />
						<Stat n={String(easings.length)} label="distinct easings" />
						<Stat n={String(keyframes.length)} label="@keyframes" />
						<Stat n={String(reducedMotion.length)} label="reduced-motion queries" />
					</div>
				</section>

				<section className="section">
					<h2 className="section__title">Every duration and easing pair (live)</h2>
					<p className="section__note">
						Each pair moves a dot with its own duration and easing. Pairs whose easing is the
						default come from shorthands that name no easing.
					</p>
					<button type="button" className="play" onClick={() => setPlayed((p) => !p)}>
						{played ? 'Play back' : 'Play'}
					</button>
					<div className="lanes">
						{combos.map(([label, uses]) => (
							<div key={label} className="lane">
								<span className="lane__label">{label}</span>
								<span className="lane__uses">{uses.length}×</span>
								<span className="lane__track">
									<span
										className="lane__dot"
										data-played={played || undefined}
										style={{
											transition: `transform ${uses[0].ms}ms ${uses[0].easing}`,
										}}
									/>
								</span>
							</div>
						))}
					</div>
				</section>

				<section className="section">
					<h2 className="section__title">Durations</h2>
					<TimingTable rows={durations.map(([ms, uses]) => [`${ms}ms`, uses])} />
				</section>

				<section className="section">
					<h2 className="section__title">Easings</h2>
					<TimingTable rows={easings} />
				</section>

				<section className="section">
					<h2 className="section__title">@keyframes</h2>
					<table className="matrix">
						<thead>
							<tr>
								<th>name</th>
								<th>stylesheet</th>
								<th>animation declarations naming it</th>
							</tr>
						</thead>
						<tbody>
							{keyframes.map(({ name, source }, i) => (
								<tr key={`${i} ${source} ${name}`}>
									<td>{name}</td>
									<td>{source}</td>
									<td>
										{
											animationNames.filter((value) =>
												splitTopLevel(value, ' ').some((part) => part.replace(/,$/, '') === name)
											).length
										}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>

				<section className="section">
					<h2 className="section__title">Reduced motion</h2>
					<p className="section__note">
						The operating system&rsquo;s setting reaches CSS only through these queries. The
						editor&rsquo;s own &ldquo;Reduce motion&rdquo; setting sets the user&rsquo;s{' '}
						<code>animationSpeed</code> to 0, which camera animations and the image and video shapes
						read in JS; no stylesheet reads it.
					</p>
					<table className="matrix">
						<thead>
							<tr>
								<th>condition</th>
								<th>stylesheet</th>
								<th>rules inside</th>
							</tr>
						</thead>
						<tbody>
							{reducedMotion.map(({ condition, source, ruleCount }) => (
								<tr key={`${source} ${condition}`}>
									<td>{condition}</td>
									<td>{source}</td>
									<td>{ruleCount}</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>
			</div>
		</div>
	)
}

function TimingTable({ rows }: { rows: Array<readonly [string, Timing[]]> }) {
	return (
		<table className="matrix">
			<thead>
				<tr>
					<th>value</th>
					<th>uses</th>
					<th>files</th>
					<th>example</th>
				</tr>
			</thead>
			<tbody>
				{rows.map(([label, uses]) => (
					<tr key={label}>
						<td>{label}</td>
						<td>{uses.length}</td>
						<td>{new Set(uses.map((u) => u.declaration.source)).size}</td>
						<td className="matrix__example">
							{uses[0].declaration.selector} {'{'} {uses[0].declaration.property}:{' '}
							{uses[0].declaration.value} {'}'}
						</td>
					</tr>
				))}
			</tbody>
		</table>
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
.section { margin-bottom: 40px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 8px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 820px; }
.section__note code { font-family: ui-monospace, monospace; font-size: 0.9em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.stats { display: flex; gap: 16px; flex-wrap: wrap; }
.stat { border: 1px solid var(--tl-color-divider); border-radius: 8px; padding: 16px 20px; min-width: 140px; background: var(--tl-color-panel); }
.stat[data-accent] { border-color: var(--tl-color-warning); }
.stat__n { font-size: 24px; font-weight: 700; font-family: ui-monospace, monospace; }
.stat[data-accent] .stat__n { color: var(--tl-color-warning); }
.stat__label { font-size: 12px; color: var(--tl-color-text-1); margin-top: 4px; }
.play { font: inherit; font-size: 13px; padding: 6px 14px; margin-bottom: 12px; border-radius: 6px; border: 1px solid var(--tl-color-divider); background: var(--tl-color-panel); color: var(--tl-color-text); cursor: pointer; }
.lanes { display: grid; gap: 6px; max-width: 760px; }
.lane { display: grid; grid-template-columns: 260px 40px 1fr; align-items: center; gap: 12px; font-family: ui-monospace, monospace; font-size: 12px; }
.lane__uses { color: var(--tl-color-text-3); text-align: right; }
.lane__track { position: relative; height: 14px; border-radius: 7px; background: var(--tl-color-low); }
.lane__dot { position: absolute; left: 0; top: 1px; width: 12px; height: 12px; border-radius: 50%; background: var(--tl-color-primary); }
.lane__dot[data-played] { transform: translateX(calc(400px)); }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; max-width: 1100px; }
.matrix th, .matrix td { text-align: left; padding: 5px 16px 5px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix__example { color: var(--tl-color-text-1); max-width: 560px; overflow-wrap: anywhere; }
`
