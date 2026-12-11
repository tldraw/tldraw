/* eslint-disable tldraw/jsx-no-literals */
import { useEffect, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import {
	BreakPointProvider,
	TldrawUiKbd,
	tlenv,
	useActions,
	useTools,
	useTranslation,
} from 'tldraw'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { HostedEditor, IsolationProviders } from './dev-editor-harness'

/**
 * Dev-only inventory of keyboard shortcuts as the UI renders them: TldrawUiKbd's notation, its
 * hiding on small layouts, and every shortcut in the action and tool registries.
 *
 * Route: /dev/components/kbd.
 */

const NOTATION = [
	{ input: 'v', note: 'one key' },
	{ input: 'cmd+z', note: 'cmd: ⌘ on Mac, Ctrl elsewhere' },
	{ input: 'cmd+shift+z', note: 'modifiers in order' },
	{ input: 'ctrl+shift+c', note: 'ctrl: ⌃ on Mac' },
	{ input: 'alt+i', note: 'alt: ⌥ on Mac' },
	{ input: '$!z', note: 'the older symbols: $ cmd, ! shift, ? alt' },
	{ input: 'cmd+=', note: 'a symbol key' },
	{ input: 'cmd++', note: 'a + key after a separator' },
	{ input: '[[Esc]]', note: 'double brackets keep a word as one key' },
	{ input: 'cmd+u,ctrl+u', note: 'alternatives: only the first renders' },
]

export function Component() {
	const [detected] = useState(tlenv.isDarwin)
	const [isDarwin, setIsDarwin] = useState(tlenv.isDarwin)

	useEffect(() => {
		return () => {
			tlenv.isDarwin = detected
		}
	}, [detected])

	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Kbd — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Kbd</h1>
					<p className="page__lede">
						<code>TldrawUiKbd</code> is the only keyboard-shortcut element: menus, the command
						palette and the comments menu all use it. It turns a shortcut string into one{' '}
						<code>&lt;span&gt;</code> per key, choosing symbols by platform.
					</p>
				</header>

				<section className="section">
					<label className="platform">
						<input
							type="checkbox"
							checked={isDarwin}
							onChange={(e) => {
								// kbd() reads the flag while rendering, so it must change before the remount.
								tlenv.isDarwin = e.currentTarget.checked
								setIsDarwin(e.currentTarget.checked)
							}}
						/>
						Render as Mac (this browser is detected as {detected ? 'Mac' : 'not Mac'}). Sets{' '}
						<code>tlenv.isDarwin</code>, which every shortcut on the page reads.
					</label>
				</section>

				<IsolationProviders>
					<section className="section" key={String(isDarwin)}>
						<h2 className="section__title">Notation</h2>
						<table className="matrix">
							<thead>
								<tr>
									<th>string</th>
									<th>rendered</th>
									<th>spans</th>
									<th>note</th>
								</tr>
							</thead>
							<tbody>
								{NOTATION.map(({ input, note }) => (
									<NotationRow key={input} input={input} note={note} />
								))}
							</tbody>
						</table>
					</section>

					<section className="section">
						<h2 className="section__title">Small layouts</h2>
						<p className="section__note">
							Below the <code>MOBILE</code> breakpoint step the element renders nothing unless{' '}
							<code>visibleOnMobileLayout</code> is set; menus set it only where the shortcut is the
							item&rsquo;s point. Both specimens sit under a forced-mobile breakpoint.
						</p>
						<div className="grid">
							<Specimen
								label="default"
								code={`<BreakPointProvider forceMobile><TldrawUiKbd>cmd+z</TldrawUiKbd>`}
								meta="renders null"
								source="primitives/TldrawUiKbd.tsx"
							>
								<BreakPointProvider forceMobile>
									<span className="kbdSlot">
										<TldrawUiKbd>cmd+z</TldrawUiKbd>
									</span>
								</BreakPointProvider>
							</Specimen>
							<Specimen
								label="visibleOnMobileLayout"
								code={`<BreakPointProvider forceMobile><TldrawUiKbd visibleOnMobileLayout>cmd+z</TldrawUiKbd>`}
								meta="renders"
								source="primitives/TldrawUiKbd.tsx"
							>
								<BreakPointProvider forceMobile>
									<span className="kbdSlot">
										<TldrawUiKbd visibleOnMobileLayout>cmd+z</TldrawUiKbd>
									</span>
								</BreakPointProvider>
							</Specimen>
						</div>
					</section>
				</IsolationProviders>

				<HostedEditor>
					<ShortcutRegistry key={String(isDarwin)} />
				</HostedEditor>
			</div>
		</div>
	)
}

function NotationRow({ input, note }: { input: string; note: string }) {
	const [cell, setCell] = useState<HTMLTableCellElement | null>(null)
	const [spans, setSpans] = useState<number>()
	useEffect(() => {
		if (cell) setSpans(cell.querySelectorAll('kbd > span').length)
	}, [cell, input])
	return (
		<tr>
			<td>{input}</td>
			<td ref={setCell}>
				<TldrawUiKbd visibleOnMobileLayout>{input}</TldrawUiKbd>
			</td>
			<td>{spans}</td>
			<td className="matrix__note">{note}</td>
		</tr>
	)
}

function ShortcutRegistry() {
	const actions = useActions()
	const tools = useTools()
	const msg = useTranslation()
	const rows = [
		...Object.values(tools).map((item) => ({
			source: 'tool',
			id: item.id,
			label: item.label,
			kbd: item.kbd,
		})),
		...Object.values(actions).map((item) => ({
			source: 'action',
			id: item.id,
			label: typeof item.label === 'string' ? item.label : item.label?.default,
			kbd: item.kbd,
		})),
	].filter((row) => row.kbd)
	const strings = rows.map((row) => row.kbd ?? '')
	const duplicates = new Set(strings.filter((s, i) => strings.indexOf(s) !== i))
	const withAlternatives = strings.filter((s) => s.includes(',')).length

	return (
		<section className="section">
			<h2 className="section__title">Every registered shortcut (live)</h2>
			<p className="section__note">
				Read from <code>useTools()</code> and <code>useActions()</code> in an editor with the
				default UI context: {rows.length} shortcuts, {withAlternatives} with alternatives
				{duplicates.size > 0 &&
					`, ${duplicates.size} ${duplicates.size === 1 ? 'string' : 'strings'} used more than once`}
				.
			</p>
			<table className="matrix">
				<thead>
					<tr>
						<th>source</th>
						<th>id</th>
						<th>label</th>
						<th>string</th>
						<th>rendered</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => (
						<tr
							key={`${row.source} ${row.id}`}
							data-duplicate={duplicates.has(row.kbd ?? '') || undefined}
						>
							<td>{row.source}</td>
							<td>{row.id}</td>
							<td>{row.label ? msg(row.label) : ''}</td>
							<td>{row.kbd}</td>
							<td>
								<TldrawUiKbd visibleOnMobileLayout>{row.kbd ?? ''}</TldrawUiKbd>
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</section>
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
.page__header { max-width: 760px; margin-bottom: 32px; }
.page__title { font-size: 28px; font-weight: 700; margin: 0 0 12px; }
.page__lede { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0; }
.page__lede code, .section__note code, .platform code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 40px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 760px; }
.platform { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--tl-color-text-1); }
.kbdSlot { display: inline-flex; min-width: 80px; min-height: 24px; align-items: center; justify-content: center; border: 1px dashed var(--tl-color-divider); border-radius: 4px; padding: 4px; }
.matrix { border-collapse: collapse; font-size: 12px; font-family: ui-monospace, monospace; }
.matrix th, .matrix td { text-align: left; padding: 6px 16px 6px 0; border-bottom: 1px solid var(--tl-color-divider); vertical-align: middle; }
.matrix th { color: var(--tl-color-text-3); font-weight: 500; }
.matrix__note { color: var(--tl-color-text-1); }
.matrix tr[data-duplicate] td { color: var(--tl-color-warning); }
`
