/* eslint-disable tldraw/jsx-no-literals */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import { Editor, PORTRAIT_BREAKPOINT, Tldraw } from 'tldraw'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { assetUrls } from '../utils/assetUrls'
import { SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { scanMediaRules } from './dev-css-scan'

/**
 * Dev-only inventory of breakpoints: the SDK's steps, measured by resizing a real editor, and the
 * width and height media queries in the loaded stylesheets.
 *
 * Route: /dev/components/breakpoints.
 */

const STEP_NAMES = Object.entries(PORTRAIT_BREAKPOINT)
	.sort((a, b) => a[1] - b[1])
	.map(([name]) => name)

const MAX_WIDTH = 1600

interface Step {
	index: number
	name: string
	/** The narrowest editor width, in px, at this step or above. */
	from?: number
}

function nextFrame() {
	return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

/**
 * Resizes the editor's frame and reads the step the SDK's UI reports at that width. The editor
 * only notices a resize through a 200ms throttle, so the bounds are updated here directly.
 */
async function stepAt(editor: Editor, frame: HTMLElement, width: number) {
	frame.style.width = `${width}px`
	editor.updateViewportScreenBounds(editor.getContainer())
	await nextFrame()
	const layout = frame.querySelector('.tlui-layout')
	return layout ? Number(layout.getAttribute('data-breakpoint')) : undefined
}

/**
 * For each step, the narrowest width at which the editor reports that step or a higher one, as the
 * editor measures itself: the frame's border makes the editor narrower than the frame.
 */
async function measureSteps(editor: Editor, frame: HTMLElement): Promise<Step[]> {
	const steps: Step[] = []
	for (let index = 0; index < STEP_NAMES.length; index++) {
		let low = 1
		let high = MAX_WIDTH
		if (((await stepAt(editor, frame, high)) ?? -1) < index) {
			steps.push({ index, name: STEP_NAMES[index] })
			continue
		}
		while (low < high) {
			const mid = Math.floor((low + high) / 2)
			if (((await stepAt(editor, frame, mid)) ?? -1) >= index) high = mid
			else low = mid + 1
		}
		await stepAt(editor, frame, low)
		steps.push({ index, name: STEP_NAMES[index], from: editor.getViewportScreenBounds().w })
	}
	return steps
}

const WIDTH_OR_HEIGHT = /\b(min-|max-)?(width|height)\b/

export function Component() {
	const frameRef = useRef<HTMLDivElement>(null)
	const [steps, setSteps] = useState<Step[]>()
	const [width, setWidth] = useState(720)
	const [current, setCurrent] = useState<{ step?: number; editorWidth: number }>()
	const [editor, setEditor] = useState<Editor>()
	const [queries, setQueries] = useState<ReturnType<typeof scanMediaRules>>([])

	useLayoutEffect(() => {
		setQueries(scanMediaRules((condition) => WIDTH_OR_HEIGHT.test(condition)))
	}, [])

	const onMount = (mounted: Editor) => {
		const frame = frameRef.current
		if (!frame) return
		setEditor(mounted)
		void (async () => {
			await nextFrame()
			setSteps(await measureSteps(mounted, frame))
		})()
	}

	useEffect(() => {
		const frame = frameRef.current
		if (!frame || !editor || !steps) return
		let cancelled = false
		void stepAt(editor, frame, width).then((step) => {
			if (!cancelled) setCurrent({ step, editorWidth: editor.getViewportScreenBounds().w })
		})
		return () => {
			cancelled = true
		}
	}, [width, editor, steps])

	const byCondition = [...groupBy(queries, (q) => q.condition).entries()].sort(
		(a, b) => firstPx(a[0]) - firstPx(b[0])
	)

	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Breakpoints — dev</title>
			</Helmet>
			<style>{PAGE_CSS + SPECIMEN_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Breakpoints</h1>
					<p className="page__lede">
						Two systems measure different widths. The SDK&rsquo;s UI picks a step from the
						editor&rsquo;s own width in JS (<code>useBreakpoint()</code>) and writes it to{' '}
						<code>data-breakpoint</code> on <code>.tlui-layout</code>; the stylesheets&rsquo; media
						queries read the window&rsquo;s width.
					</p>
				</header>

				<section className="section">
					<h2 className="section__title">SDK steps (live)</h2>
					<p className="section__note">
						Measured by resizing the editor below and searching for the width at which each step
						begins. The pixel values aren&rsquo;t exported; the names are, as{' '}
						<code>PORTRAIT_BREAKPOINT</code>.
					</p>
					{steps ? (
						<table className="matrix">
							<thead>
								<tr>
									<th>step</th>
									<th>name</th>
									<th>editor width</th>
								</tr>
							</thead>
							<tbody>
								{steps.map((step, i) => {
									const next = steps[i + 1]?.from
									return (
										<tr key={step.name} data-current={step.index === current?.step || undefined}>
											<td>{step.index}</td>
											<td>{step.name}</td>
											<td>
												{step.from === undefined
													? `not reached at ${MAX_WIDTH}px`
													: `${step.from}px${next === undefined ? ' and wider' : ` – ${next - 1}px`}`}
											</td>
										</tr>
									)
								})}
							</tbody>
						</table>
					) : (
						<p className="section__note">Measuring…</p>
					)}
				</section>

				<section className="section">
					<h2 className="section__title">Editor at a chosen width (live)</h2>
					<label className="widthControl">
						<input
							type="range"
							min={240}
							max={1400}
							value={width}
							disabled={!steps}
							onChange={(e) => setWidth(Number(e.currentTarget.value))}
						/>
						<span>
							editor {current?.editorWidth ?? '—'}px
							{current?.step !== undefined &&
								` · step ${current.step} (${STEP_NAMES[current.step]})`}
						</span>
					</label>
					<div ref={frameRef} className="frame" style={{ width: MAX_WIDTH }}>
						<Tldraw assetUrls={assetUrls} onMount={onMount} />
					</div>
				</section>

				<section className="section">
					<h2 className="section__title">Media queries on width or height (live)</h2>
					<table className="matrix">
						<thead>
							<tr>
								<th>condition</th>
								<th>stylesheets</th>
								<th>rules inside</th>
							</tr>
						</thead>
						<tbody>
							{byCondition.map(([condition, rules]) => (
								<tr key={condition}>
									<td>{condition}</td>
									<td>{[...new Set(rules.map((r) => r.source))].join(', ')}</td>
									<td>{rules.reduce((sum, r) => sum + r.ruleCount, 0)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</section>
			</div>
		</div>
	)
}

function firstPx(condition: string) {
	const match = condition.match(/(\d+)px/)
	return match ? Number(match[1]) : Infinity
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
.page__lede, .section__note { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 12px; max-width: 820px; }
.page__lede code, .section__note code { font-family: ui-monospace, monospace; font-size: 0.9em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 40px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 8px; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; }
.matrix th, .matrix td { text-align: left; padding: 5px 16px 5px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: top; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix tr[data-current] td { color: var(--tl-color-primary); font-weight: 600; }
.widthControl { display: flex; align-items: center; gap: 12px; font-family: ui-monospace, monospace; font-size: 12px; margin-bottom: 12px; }
.widthControl input { width: 320px; }
.frame { position: relative; height: 480px; max-width: none; border: 1px solid var(--tl-color-divider); border-radius: 8px; overflow: hidden; }
`
