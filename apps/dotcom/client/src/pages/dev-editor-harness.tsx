/* eslint-disable tldraw/jsx-no-literals */
import { ReactNode, useState } from 'react'
import { IntlProvider } from 'react-intl'
import 'tldraw/tldraw.css'
import { ContainerProvider, Editor, EditorProvider, TldrawUiContextProvider } from 'tldraw'
import translationsEnJson from '../../public/tla/locales-compiled/en.json'
import { assetUrls } from '../utils/assetUrls'
import { GalleryTldraw } from './dev-gallery-theme'

/**
 * Shared harnesses for rendering otherwise-mocked dotcom components live in the
 * /dev/components gallery. A component is "mockable" because it needs host
 * context; these supply that context cheaply so the real component can render.
 *
 * The split mirrors the coupling itself: most components need only React
 * context (intl + the SDK UI providers + a container element for portals), which
 * IsolationProviders gives without an editor; a few are bound to the editor
 * runtime (useEditor / the menu schema) and need MinimalEditorHarness.
 */

const Providers = ({
	children,
	container,
}: {
	children: ReactNode
	container?: HTMLElement
}): ReactNode => {
	const ui = <TldrawUiContextProvider forceMobile={false}>{children}</TldrawUiContextProvider>
	return (
		<IntlProvider defaultLocale="en" locale="en" messages={translationsEnJson}>
			{container ? <ContainerProvider container={container}>{ui}</ContainerProvider> : ui}
		</IntlProvider>
	)
}

/**
 * Lightweight: the dotcom message catalogue (the SDK translation provider merges a
 * parent IntlProvider's messages into its own, so dotcom strings resolve through
 * useTranslation and <F>) + the SDK UI context (assets, tooltips, SDK
 * translations) + a container element (so useContainer resolves,
 * e.g. TlaMenuSelect). No editor. Use to wrap a whole page so its components
 * render live.
 *
 * The portal container must sit inside the page's themed `.tla` wrapper: portals
 * into document.body lose the theme variables, so a select's dropdown renders
 * with no background. `display: contents` keeps the container out of layout
 * while the variables still inherit through it.
 */
export function IsolationProviders({ children }: { children: ReactNode }): ReactNode {
	const [container, setContainer] = useState<HTMLDivElement | null>(null)
	return (
		<div ref={setContainer} style={{ display: 'contents' }}>
			{container && <Providers container={container}>{children}</Providers>}
		</div>
	)
}

/**
 * Full: a minimal, empty, in-memory <Tldraw hideUi> supplying editor + container
 * context, for components truly bound to the editor runtime (the SDK
 * TldrawUiMenu* action-dropdown system). Heavier — mounts a real editor — so use
 * only when a component needs one. Fake content, real function.
 */
export function MinimalEditorHarness({
	children,
	height = 360,
	bare,
}: {
	children: ReactNode
	height?: number
	/** Fill the parent with no frame — for embedding inside a card's own stage. */
	bare?: boolean
}): ReactNode {
	return (
		<div
			style={{
				position: 'relative',
				height,
				width: bare ? '100%' : undefined,
				maxWidth: bare ? undefined : 640,
				border: bare ? undefined : '1px solid var(--tl-color-divider)',
				borderRadius: bare ? undefined : 8,
				overflow: 'hidden',
			}}
		>
			<GalleryTldraw hideUi assetUrls={assetUrls}>
				<Providers>{children}</Providers>
			</GalleryTldraw>
		</div>
	)
}

const HIDDEN_HOST = {
	position: 'absolute',
	width: 1,
	height: 1,
	overflow: 'hidden',
	opacity: 0,
	pointerEvents: 'none',
} as const

/**
 * Provides a hidden editor to UI rendered outside it. A popover's open state is keyed by its id and
 * the editor, so two copies of a picker on one editor open and close together; each panel that
 * repeats a picker gets its own.
 */
export function HostedEditor({ children }: { children: ReactNode }) {
	const [editor, setEditor] = useState<Editor>()
	return (
		<>
			<div aria-hidden style={HIDDEN_HOST}>
				<GalleryTldraw hideUi assetUrls={assetUrls} onMount={setEditor} />
			</div>
			{editor ? (
				<EditorProvider editor={editor}>
					<IsolationProviders>{children}</IsolationProviders>
				</EditorProvider>
			) : (
				<span>Starting an editor…</span>
			)}
		</>
	)
}
