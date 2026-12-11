/* eslint-disable tldraw/jsx-no-literals */
import { ReactNode, useEffect, useRef, useState } from 'react'
import { Helmet } from 'react-helmet-async'
import {
	AssetRecordType,
	Box,
	createShapeId,
	Editor,
	Tldraw,
	TldrawUiButtonIcon,
	TldrawUiContextualToolbar,
	TldrawUiToolbar,
	TldrawUiToolbarButton,
	TldrawUiToolbarToggleGroup,
	TldrawUiToolbarToggleItem,
	startEditingShapeWithRichText,
	toRichText,
} from 'tldraw'
import 'tldraw/tldraw.css'
import '../tla/styles/tla.css'
import { assetUrls } from '../utils/assetUrls'
import { Specimen, SPECIMEN_CSS } from './dev-components-kit'
import { DevComponentsNav } from './dev-components-nav'
import { IsolationProviders, MinimalEditorHarness } from './dev-editor-harness'

/**
 * Dev-only inventory of toolbars: the SDK's toolbar primitive in each orientation, its buttons and
 * toggle groups (the only radio semantics in the UI), and the contextual toolbar, bare and in the
 * three places the SDK uses it.
 *
 * Route: /dev/components/toolbars.
 */

const TOOLS = [
	{ value: 'select', icon: 'tool-pointer' },
	{ value: 'hand', icon: 'tool-hand' },
	{ value: 'draw', icon: 'tool-pencil' },
	{ value: 'eraser', icon: 'tool-eraser' },
] as const

const MORE_TOOLS = [
	...TOOLS,
	{ value: 'arrow', icon: 'tool-arrow' },
	{ value: 'text', icon: 'tool-text' },
	{ value: 'note', icon: 'tool-note' },
	{ value: 'frame', icon: 'tool-frame' },
] as const

export function Component() {
	return (
		<div
			className="tla tl-container tla-theme-container tla-theme__light tl-theme__light"
			style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'auto' }}
		>
			<Helmet>
				<title>Toolbars — dev</title>
			</Helmet>
			<style>{SPECIMEN_CSS + PAGE_CSS}</style>

			<div className="page">
				<DevComponentsNav />
				<header className="page__header">
					<h1 className="page__title">Toolbars</h1>
					<p className="page__lede">
						<code>TldrawUiToolbar</code> wraps Radix&rsquo;s toolbar in the SDK&rsquo;s row, column
						or grid layout. Its toggle group is the only radio group in the UI: there is no radio
						component. <code>TldrawUiContextualToolbar</code> floats a toolbar over a screen
						rectangle the caller supplies.
					</p>
				</header>

				<IsolationProviders>
					<section className="section">
						<h2 className="section__title">Orientation</h2>
						<div className="grid">
							<Specimen
								label="horizontal"
								code={`<TldrawUiToolbar label orientation="horizontal">`}
								meta="TldrawUiRow layout · arrow keys move left and right"
								source="primitives/TldrawUiToolbar.tsx"
							>
								<ToolButtons orientation="horizontal" />
							</Specimen>
							<Specimen
								label="vertical"
								code={`<TldrawUiToolbar label orientation="vertical">`}
								meta="TldrawUiColumn layout · arrow keys move up and down"
								source="primitives/TldrawUiToolbar.tsx"
							>
								<ToolButtons orientation="vertical" />
							</Specimen>
							<Specimen
								label="grid"
								code={`<TldrawUiToolbar label orientation="grid">`}
								meta="TldrawUiGrid layout, four columns · Radix orientation horizontal"
								source="primitives/TldrawUiToolbar.tsx"
							>
								<ToolButtons orientation="grid" />
							</Specimen>
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Buttons</h2>
						<div className="grid">
							{(['icon', 'tool', 'menu'] as const).map((type) => (
								<Specimen
									key={type}
									label={`type="${type}"`}
									code={`<TldrawUiToolbarButton type="${type}" />`}
									meta="default · isActive · disabled"
									source={`.tlui-button__${type}`}
								>
									<TldrawUiToolbar label={`${type} buttons`}>
										<TldrawUiToolbarButton type={type} title="Default">
											<TldrawUiButtonIcon icon="tool-pencil" />
										</TldrawUiToolbarButton>
										<TldrawUiToolbarButton type={type} title="Active" isActive>
											<TldrawUiButtonIcon icon="tool-pencil" />
										</TldrawUiToolbarButton>
										<TldrawUiToolbarButton type={type} title="Disabled" disabled>
											<TldrawUiButtonIcon icon="tool-pencil" />
										</TldrawUiToolbarButton>
									</TldrawUiToolbar>
								</Specimen>
							))}
						</div>
					</section>

					<section className="section">
						<h2 className="section__title">Toggle groups</h2>
						<p className="section__note">
							The roles under each group are read from the rendered DOM and update as you click.
						</p>
						<div className="grid">
							<Specimen
								label={`type="single"`}
								code={`<TldrawUiToolbarToggleGroup type="single" value>`}
								meta="one value at a time; the style panel's pickers use this · an item's title feeds only its tooltip, so aria-label names it"
								source="primitives/TldrawUiToolbar.tsx"
							>
								<SingleToggleGroup />
							</Specimen>
							<Specimen
								label={`type="multiple"`}
								code={`<TldrawUiToolbarToggleGroup type="multiple" value>`}
								meta="any number of values · the group keeps role=radiogroup"
								source="primitives/TldrawUiToolbar.tsx"
							>
								<MultipleToggleGroup />
							</Specimen>
						</div>
					</section>
				</IsolationProviders>

				<section className="section">
					<h2 className="section__title">Contextual toolbars</h2>
					<p className="section__note">
						Each sits in its own editor. The bare one is anchored to the dashed box; the others
						appear when their shape is selected, as in the app.
					</p>
					<div className="grid grid--wide">
						<Specimen
							label="TldrawUiContextualToolbar, bare"
							code={`<TldrawUiContextualToolbar label getSelectionBounds={() => box} />`}
							meta="getSelectionBounds returns the dashed box's window rect"
							source="primitives/TldrawUiContextualToolbar.tsx"
						>
							<MinimalEditorHarness height={260} bare>
								<BareContextualToolbar />
							</MinimalEditorHarness>
						</Specimen>
						<Specimen
							label="image toolbar"
							code={`<DefaultImageToolbar />`}
							meta="one image selected, select tool idle"
							source="Toolbar/DefaultImageToolbar.tsx"
						>
							<ShapeEditor kind="image" />
						</Specimen>
						<Specimen
							label="video toolbar"
							code={`<DefaultVideoToolbar />`}
							meta="one video selected · the video has no source file"
							source="Toolbar/DefaultVideoToolbar.tsx"
						>
							<ShapeEditor kind="video" />
						</Specimen>
						<Specimen
							label="rich text toolbar"
							code={`<DefaultRichTextToolbar />`}
							meta="needs a text selection inside text being edited; a click elsewhere on the page clears it"
							source="Toolbar/DefaultRichTextToolbar.tsx"
						>
							<ShapeEditor kind="text" />
						</Specimen>
					</div>
				</section>
			</div>
		</div>
	)
}

function ToolButtons({ orientation }: { orientation: 'horizontal' | 'vertical' | 'grid' }) {
	const [active, setActive] = useState('select')
	return (
		<TldrawUiToolbar label={`${orientation} tools`} orientation={orientation}>
			{MORE_TOOLS.map((tool) => (
				<TldrawUiToolbarButton
					key={tool.value}
					type="tool"
					title={tool.value}
					aria-label={tool.value}
					isActive={active === tool.value}
					onClick={() => setActive(tool.value)}
				>
					<TldrawUiButtonIcon icon={tool.icon} />
				</TldrawUiToolbarButton>
			))}
		</TldrawUiToolbar>
	)
}

function SingleToggleGroup() {
	const [value, setValue] = useState('draw')
	return (
		<AriaReadout>
			<TldrawUiToolbar label="single toggle">
				<TldrawUiToolbarToggleGroup type="single" value={value}>
					{TOOLS.map((tool) => (
						<TldrawUiToolbarToggleItem
							key={tool.value}
							type="icon"
							value={tool.value}
							title={tool.value}
							aria-label={tool.value}
							data-isactive={value === tool.value}
							onClick={() => setValue(tool.value)}
						>
							<TldrawUiButtonIcon icon={tool.icon} />
						</TldrawUiToolbarToggleItem>
					))}
				</TldrawUiToolbarToggleGroup>
			</TldrawUiToolbar>
		</AriaReadout>
	)
}

function MultipleToggleGroup() {
	const [value, setValue] = useState<string[]>(['draw'])
	return (
		<AriaReadout>
			<TldrawUiToolbar label="multiple toggle">
				<TldrawUiToolbarToggleGroup type="multiple" value={value}>
					{TOOLS.map((tool) => (
						<TldrawUiToolbarToggleItem
							key={tool.value}
							type="icon"
							value={tool.value}
							title={tool.value}
							aria-label={tool.value}
							data-isactive={value.includes(tool.value)}
							onClick={() =>
								setValue((current) =>
									current.includes(tool.value)
										? current.filter((v) => v !== tool.value)
										: [...current, tool.value]
								)
							}
						>
							<TldrawUiButtonIcon icon={tool.icon} />
						</TldrawUiToolbarToggleItem>
					))}
				</TldrawUiToolbarToggleGroup>
			</TldrawUiToolbar>
		</AriaReadout>
	)
}

/** The toggle group's role and each item's role and state, as rendered. */
function AriaReadout({ children }: { children: ReactNode }) {
	const ref = useRef<HTMLDivElement>(null)
	const [lines, setLines] = useState<string[]>([])
	useEffect(() => {
		const root = ref.current
		if (!root) return
		const read = () => {
			const group = root.querySelector('.tlui-toolbar-toggle-group')
			if (!group) return
			const items = Array.from(group.querySelectorAll('.tlui-toolbar-toggle-group-item'))
			setLines([
				`group role="${group.getAttribute('role')}"`,
				...items.map((item) => {
					const state = ['aria-checked', 'aria-pressed']
						.filter((name) => item.hasAttribute(name))
						.map((name) => `${name}="${item.getAttribute(name)}"`)
					return `${item.getAttribute('aria-label') ?? '(no name)'}: role="${item.getAttribute('role') ?? '(none)'}" ${state.join(' ')}`
				}),
			])
		}
		read()
		const observer = new MutationObserver(read)
		observer.observe(root, { attributes: true, subtree: true })
		return () => observer.disconnect()
	}, [])
	return (
		<div ref={ref} className="ariaReadout">
			{children}
			<pre className="ariaReadout__lines">{lines.join('\n')}</pre>
		</div>
	)
}

function BareContextualToolbar() {
	const targetRef = useRef<HTMLDivElement>(null)
	const getSelectionBounds = () => {
		const target = targetRef.current
		if (!target) return undefined
		const rect = target.getBoundingClientRect()
		return new Box(rect.x, rect.y, rect.width, rect.height)
	}
	return (
		<>
			<div ref={targetRef} className="contextTarget" />
			<TldrawUiContextualToolbar
				label="Bare contextual toolbar"
				getSelectionBounds={getSelectionBounds}
			>
				<TldrawUiToolbarButton type="icon" title="Align left">
					<TldrawUiButtonIcon icon="align-left" />
				</TldrawUiToolbarButton>
				<TldrawUiToolbarButton type="icon" title="Align center">
					<TldrawUiButtonIcon icon="align-center-horizontal" />
				</TldrawUiToolbarButton>
				<TldrawUiToolbarButton type="icon" title="Align right">
					<TldrawUiButtonIcon icon="align-right" />
				</TldrawUiToolbarButton>
			</TldrawUiContextualToolbar>
		</>
	)
}

const SHAPE_ID = createShapeId('specimen')

function placeShape(editor: Editor, kind: 'image' | 'video' | 'text') {
	const center = editor.getViewportPageBounds().center
	if (kind === 'text') {
		editor.createShape({
			id: SHAPE_ID,
			type: 'text',
			x: center.x - 120,
			y: center.y - 20,
			props: { richText: toRichText('Select this text to format it') },
		})
		return
	}
	const assetId = AssetRecordType.createId()
	const w = 240
	const h = 140
	if (kind === 'image') {
		editor.createAssets([
			{
				id: assetId,
				typeName: 'asset',
				type: 'image',
				props: {
					name: '404-Sad-tldraw.svg',
					src: `${window.location.origin}/404-Sad-tldraw.svg`,
					w: 36,
					h: 36,
					mimeType: 'image/svg+xml',
					isAnimated: false,
				},
				meta: {},
			},
		])
	} else {
		editor.createAssets([
			{
				id: assetId,
				typeName: 'asset',
				type: 'video',
				props: { name: 'video.mp4', src: null, w, h, mimeType: 'video/mp4', isAnimated: true },
				meta: {},
			},
		])
	}
	editor.createShape({
		id: SHAPE_ID,
		type: kind,
		x: center.x - w / 2,
		y: center.y - h / 2 + 30,
		props: { assetId, w, h },
	})
	editor.select(SHAPE_ID)
}

function ShapeEditor({ kind }: { kind: 'image' | 'video' | 'text' }) {
	const [editor, setEditor] = useState<Editor>()
	const selectText = async () => {
		if (!editor) return
		editor.select(SHAPE_ID)
		startEditingShapeWithRichText(editor, SHAPE_ID)
		for (let i = 0; i < 30 && !editor.getRichTextEditor(); i++) {
			await new Promise((resolve) => requestAnimationFrame(resolve))
		}
		const textEditor = editor.getRichTextEditor()
		if (!textEditor) return
		// A new text editor moves the caret to the end 100ms after it's created unless select-all
		// was requested; the request has to arrive once the editor exists to be seen.
		editor.emit('select-all-text', { shapeId: SHAPE_ID })
		textEditor.chain().focus().selectAll().run()
	}
	return (
		<div className="editorStage">
			{kind === 'text' && (
				<button type="button" className="stageButton" disabled={!editor} onClick={selectText}>
					Edit and select the text
				</button>
			)}
			<Tldraw
				assetUrls={assetUrls}
				onMount={(mounted) => {
					placeShape(mounted, kind)
					setEditor(mounted)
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
.ariaReadout { display: flex; flex-direction: column; align-items: center; gap: 12px; }
.ariaReadout__lines { margin: 0; font-size: 11px; line-height: 1.5; color: var(--tl-color-text-1); text-align: left; }
.contextTarget { position: absolute; left: 50%; top: 60%; width: 160px; height: 60px; transform: translate(-50%, -50%); border: 1px dashed var(--tl-color-text-3); border-radius: 4px; pointer-events: none; }
.editorStage { position: relative; width: 100%; height: 320px; border-radius: 4px; overflow: hidden; }
.stageButton { position: absolute; z-index: 1000; top: 8px; left: 50%; transform: translateX(-50%); font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 6px; border: 1px solid var(--tl-color-divider); background: var(--tl-color-panel); color: var(--tl-color-text); cursor: pointer; }
`
