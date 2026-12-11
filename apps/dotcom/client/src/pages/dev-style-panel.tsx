/* eslint-disable tldraw/jsx-no-literals */
import { ReactNode, useEffect, useRef, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import {
	ArrowShapeArrowheadEndStyle,
	ArrowShapeArrowheadStartStyle,
	ArrowShapeKindStyle,
	createShapeId,
	DefaultColorStyle,
	DefaultDashStyle,
	DefaultFillStyle,
	DefaultFontStyle,
	DefaultHorizontalAlignStyle,
	DefaultSizeStyle,
	DefaultStylePanel,
	DefaultTextAlignStyle,
	DefaultVerticalAlignStyle,
	Editor,
	EditorProvider,
	GeoShapeGeoStyle,
	LineShapeSplineStyle,
	SharedStyleMap,
	StyleProp,
	StylePanelArrowheadPicker,
	StylePanelArrowKindPicker,
	StylePanelColorPicker,
	StylePanelDashPicker,
	StylePanelFillPicker,
	StylePanelFontPicker,
	StylePanelGeoShapePicker,
	StylePanelLabelAlignPicker,
	StylePanelOpacityPicker,
	StylePanelSizePicker,
	StylePanelSplinePicker,
	StylePanelTextAlignPicker,
	Tldraw,
	TldrawUiSlider,
	useEditor,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { assetUrls } from '../utils/assetUrls'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders } from './dev-editor-harness'

/**
 * Dev-only inventory of the style panel: the panel as the app shows it, the panel with every
 * style present, each picker alone, and the slider the opacity picker is built on.
 *
 * Route: /dev/components/style-panel.
 */

const EVERY_STYLE: readonly StyleProp<unknown>[] = [
	DefaultColorStyle,
	DefaultFillStyle,
	DefaultDashStyle,
	DefaultSizeStyle,
	DefaultFontStyle,
	DefaultTextAlignStyle,
	DefaultHorizontalAlignStyle,
	DefaultVerticalAlignStyle,
	GeoShapeGeoStyle,
	ArrowShapeKindStyle,
	ArrowShapeArrowheadStartStyle,
	ArrowShapeArrowheadEndStyle,
	LineShapeSplineStyle,
]

const PICKERS: ReadonlyArray<{ name: string; reads: string; Picker(): ReactNode }> = [
	{ name: 'StylePanelColorPicker', reads: 'DefaultColorStyle', Picker: StylePanelColorPicker },
	{
		name: 'StylePanelOpacityPicker',
		reads: 'editor.getSharedOpacity()',
		Picker: StylePanelOpacityPicker,
	},
	{ name: 'StylePanelFillPicker', reads: 'DefaultFillStyle', Picker: StylePanelFillPicker },
	{ name: 'StylePanelDashPicker', reads: 'DefaultDashStyle', Picker: StylePanelDashPicker },
	{ name: 'StylePanelSizePicker', reads: 'DefaultSizeStyle', Picker: StylePanelSizePicker },
	{ name: 'StylePanelFontPicker', reads: 'DefaultFontStyle', Picker: StylePanelFontPicker },
	{
		name: 'StylePanelTextAlignPicker',
		reads: 'DefaultTextAlignStyle',
		Picker: StylePanelTextAlignPicker,
	},
	{
		name: 'StylePanelLabelAlignPicker',
		reads: 'DefaultHorizontalAlignStyle, DefaultVerticalAlignStyle',
		Picker: StylePanelLabelAlignPicker,
	},
	{ name: 'StylePanelGeoShapePicker', reads: 'GeoShapeGeoStyle', Picker: StylePanelGeoShapePicker },
	{
		name: 'StylePanelArrowKindPicker',
		reads: 'ArrowShapeKindStyle',
		Picker: StylePanelArrowKindPicker,
	},
	{
		name: 'StylePanelArrowheadPicker',
		reads: 'ArrowShapeArrowheadStartStyle, ArrowShapeArrowheadEndStyle',
		Picker: StylePanelArrowheadPicker,
	},
	{ name: 'StylePanelSplinePicker', reads: 'LineShapeSplineStyle', Picker: StylePanelSplinePicker },
]

/** Every style the panel can show, at the editor's value for the next shape, or all mixed. */
function useEveryStyle(mixed: boolean) {
	const editor = useEditor()
	return useValue(
		'every style',
		() => {
			const styles = new SharedStyleMap()
			for (const style of EVERY_STYLE) {
				if (mixed) styles.set(style, { type: 'mixed' })
				else styles.applyValue(style, editor.getStyleForNextShape(style))
			}
			return styles
		},
		[editor, mixed]
	)
}

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Style panel — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Style panel</h1>
					<p className="page__lede">
						<code>DefaultStylePanel</code> shows a picker for each style in the map it&rsquo;s
						given; by default that&rsquo;s the styles of the selected shapes, or of the current
						tool. The pickers are built on the toolbar&rsquo;s toggle group, a dropdown, and{' '}
						<code>TldrawUiSlider</code>.
					</p>
				</header>

				<section className="section">
					<h2 className="section__title">As the app shows it</h2>
					<div className="grid grid--full">
						<Specimen
							label="a rectangle selected"
							code={`<DefaultStylePanel />`}
							meta="styles from useRelevantStyles(): the selection's shared styles"
							source="StylePanel/DefaultStylePanel.tsx"
						>
							<SelectedShapeEditor kind="geo" />
						</Specimen>
						<Specimen
							label="an arrow selected"
							code={`<DefaultStylePanel />`}
							meta="the arrow's styles: no geo or label alignment, plus arrow kind and arrowheads"
							source="StylePanel/DefaultStylePanel.tsx"
						>
							<SelectedShapeEditor kind="arrow" />
						</Specimen>
					</div>
				</section>

				<EveryStyleSections />

				<IsolationProviders>
					<SliderSection />
				</IsolationProviders>
			</div>
		</div>
	)
}

/**
 * Provides a hidden editor to UI rendered outside it. A popover's open state is keyed by its id and
 * the editor, so two copies of a picker on one editor open and close together; each panel that
 * repeats a picker gets its own.
 */
function HostedEditor({ children }: { children: ReactNode }) {
	const [editor, setEditor] = useState<Editor>()
	return (
		<>
			<div className="hostEditor" aria-hidden>
				<Tldraw hideUi assetUrls={assetUrls} onMount={setEditor} />
			</div>
			{editor ? (
				<EditorProvider editor={editor}>
					<IsolationProviders>{children}</IsolationProviders>
				</EditorProvider>
			) : (
				<span className="section__note">Starting an editor…</span>
			)}
		</>
	)
}

function EveryStylePanel({ mixed }: { mixed: boolean }) {
	const styles = useEveryStyle(mixed)
	return (
		<div className="panelStage">
			<DefaultStylePanel styles={styles} />
		</div>
	)
}

function PickerCards() {
	const styles = useEveryStyle(false)
	return (
		<div className="grid">
			{PICKERS.map(({ name, reads, Picker }) => (
				<Specimen
					key={name}
					label={name}
					code={`<DefaultStylePanel styles><${name} /></DefaultStylePanel>`}
					meta={`reads ${reads}`}
					source="StylePanel/DefaultStylePanelContent.tsx"
				>
					<DefaultStylePanel styles={styles}>
						<Picker />
					</DefaultStylePanel>
				</Specimen>
			))}
		</div>
	)
}

function EveryStyleSections() {
	return (
		<>
			<section className="section">
				<h2 className="section__title">Every style</h2>
				<p className="section__note">
					Passed a map holding every style, at the editor&rsquo;s values for the next shape;
					clicking a picker changes those values. Each panel has its own editor. The mixed panel
					marks every style as mixed, as when the selected shapes disagree; opacity stays shared
					because it isn&rsquo;t a style.
				</p>
				<div className="grid grid--wide">
					<Specimen
						label="shared values"
						code={`<DefaultStylePanel styles={everyStyle} />`}
						meta="no shape selected; values are the next shape's"
						source="StylePanel/DefaultStylePanel.tsx"
					>
						<HostedEditor>
							<EveryStylePanel mixed={false} />
						</HostedEditor>
					</Specimen>
					<Specimen
						label="mixed values"
						code={`<DefaultStylePanel styles={everyStyleMixed} />`}
						meta="each style set to { type: 'mixed' }"
						source="StylePanel/DefaultStylePanel.tsx"
					>
						<HostedEditor>
							<EveryStylePanel mixed />
						</HostedEditor>
					</Specimen>
				</div>
			</section>

			<section className="section">
				<h2 className="section__title">Each picker</h2>
				<p className="section__note">
					Each in its own panel shell. The cards share one editor, so a change in one shows in the
					others.
				</p>
				<HostedEditor>
					<PickerCards />
				</HostedEditor>
			</section>
		</>
	)
}

const OPACITIES = [0.1, 0.25, 0.5, 0.75, 1] as const

function SliderSection() {
	const [index, setIndex] = useState(4)
	return (
		<section className="section">
			<h2 className="section__title">Slider</h2>
			<p className="section__note">
				<code>TldrawUiSlider</code> takes an index into a list of steps; its label is a translation
				key. The attributes below are read from the rendered thumb.
			</p>
			<div className="grid">
				<Specimen
					label="opacity steps"
					code={`<TldrawUiSlider steps={4} value label="opacity-style.…" title="Opacity" ariaValueModifier={25} />`}
					meta="the opacity picker's configuration"
					source="primitives/TldrawUiSlider.tsx"
				>
					<ThumbReadout>
						<div className="sliderStage">
							<TldrawUiSlider
								steps={OPACITIES.length - 1}
								value={index}
								label={`opacity-style.${OPACITIES[index]}`}
								title="Opacity"
								onValueChange={setIndex}
								ariaValueModifier={25}
							/>
						</div>
					</ThumbReadout>
				</Specimen>
				<Specimen
					label="no value"
					code={`<TldrawUiSlider steps={4} value={null} label="style-panel.mixed" title="Opacity" />`}
					meta="value null renders the track alone: no range and no thumb, so nothing takes focus"
					source="primitives/TldrawUiSlider.tsx"
				>
					<ThumbReadout>
						<div className="sliderStage">
							<TldrawUiSlider
								steps={4}
								value={null}
								label="style-panel.mixed"
								title="Opacity"
								onValueChange={() => {}}
							/>
						</div>
					</ThumbReadout>
				</Specimen>
			</div>
		</section>
	)
}

/** The slider thumb's ARIA attributes, as rendered. */
function ThumbReadout({ children }: { children: ReactNode }) {
	const ref = useRef<HTMLDivElement>(null)
	const [lines, setLines] = useState<string[]>([])
	useEffect(() => {
		const root = ref.current
		if (!root) return
		const read = () => {
			const thumb = root.querySelector('[role="slider"]')
			if (!thumb) {
				setLines(['no element with role="slider"'])
				return
			}
			setLines(
				['role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext']
					.filter((name) => thumb.hasAttribute(name))
					.map((name) => `${name}="${thumb.getAttribute(name)}"`)
			)
		}
		read()
		const observer = new MutationObserver(read)
		observer.observe(root, { attributes: true, subtree: true, childList: true })
		return () => observer.disconnect()
	}, [])
	return (
		<div ref={ref} className="readout">
			{children}
			<pre className="readout__lines">{lines.join('\n')}</pre>
		</div>
	)
}

const SELECTED_ID = createShapeId('selected')

function SelectedShapeEditor({ kind }: { kind: 'geo' | 'arrow' }) {
	return (
		<div className="editorStage">
			<Tldraw
				assetUrls={assetUrls}
				onMount={(editor) => {
					const center = editor.getViewportPageBounds().center
					if (kind === 'geo') {
						editor.createShape({
							id: SELECTED_ID,
							type: 'geo',
							x: center.x - 180,
							y: center.y - 50,
							props: { w: 160, h: 100 },
						})
					} else {
						editor.createShape({
							id: SELECTED_ID,
							type: 'arrow',
							x: center.x - 200,
							y: center.y,
							props: { start: { x: 0, y: 0 }, end: { x: 160, y: -60 } },
						})
					}
					editor.select(SELECTED_ID)
				}}
			/>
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
.page__header { max-width: 760px; margin-bottom: 40px; }
.page__title { font-size: 28px; font-weight: 700; margin: 0 0 12px; }
.page__lede { font-size: 14px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0; }
.page__lede code, .section__note code { font-family: ui-monospace, monospace; font-size: 0.92em; background: var(--tl-color-low); padding: 1px 4px; border-radius: 3px; }
.section { margin-bottom: 48px; }
.section__title { font-size: 18px; font-weight: 600; margin: 0 0 6px; }
.section__note { font-size: 13px; line-height: 1.6; color: var(--tl-color-text-1); margin: 0 0 16px; max-width: 760px; }
.grid--wide { grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); }
.grid--full { grid-template-columns: 1fr; }
.editorStage { position: relative; width: 100%; height: 460px; border-radius: 4px; overflow: hidden; }
.panelStage { display: flex; justify-content: center; }
.hostEditor { position: absolute; width: 1px; height: 1px; overflow: hidden; opacity: 0; pointer-events: none; }
.sliderStage { width: 160px; }
.readout { display: flex; flex-direction: column; align-items: center; gap: 12px; }
.readout__lines { margin: 0; font-size: 11px; line-height: 1.5; color: var(--tl-color-text-1); text-align: left; }
`
