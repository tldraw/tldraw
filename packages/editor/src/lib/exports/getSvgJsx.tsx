import { useAtom, useValue } from '@tldraw/state-react'
import { DefaultColorStyle, TLFontFace, TLShape, TLShapeId } from '@tldraw/tlschema'
import { hasOwnProperty, promiseWithResolve, uniqueId } from '@tldraw/utils'
import {
	Fragment,
	ReactElement,
	ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
} from 'react'
import { flushSync } from 'react-dom'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { InnerShape, InnerShapeBackground } from '../components/Shape'
import type { Editor, TLRenderingShape } from '../editor/Editor'
import { getColorValue } from '../editor/managers/ThemeManager/defaultThemes'
import { ShapeUtil } from '../editor/shapes/ShapeUtil'
import { TLSvgExportOptions, TLSvgJsxOptions } from '../editor/types/misc-types'
import {
	SvgExportContext,
	SvgExportContextProvider,
	SvgExportDef,
} from '../editor/types/SvgExportContext'
import { useEditor } from '../hooks/useEditor'
import { useEvent } from '../hooks/useEvent'
import { SafeId, suffixSafeId, useUniqueSafeId } from '../hooks/useSafeId'
import { Box } from '../primitives/Box'
import { Mat } from '../primitives/Mat'
import { ExportDelay } from './ExportDelay'

interface SvgExportProps {
	bbox: Box
	width: number
	height: number
	scale: number
	pixelRatio: number | null
	preserveAspectRatio?: string
	colorMode: 'light' | 'dark'
	backgroundColor: string
	trimPadding: number
	/** Set when the export is one frame-like shape: the frame isn't drawn, and its color is the background. */
	singleFrameShapeId: TLShapeId | null
	renderingShapes: TLRenderingShape[]
}

function getSvgExportProps(
	editor: Editor,
	ids: TLShapeId[],
	opts: TLSvgExportOptions = {}
): SvgExportProps | undefined {
	const {
		scale = 1,
		background = editor.getInstanceState().exportBackground,
		padding = 'auto',
		darkMode,
	} = opts
	const colorMode = darkMode === undefined ? editor.getColorMode() : darkMode ? 'dark' : 'light'
	const shapeIdsToInclude = editor.getShapeAndDescendantIds(ids)
	const renderingShapes = editor
		.getUnorderedRenderingShapes(false)
		.filter(({ id }) => shapeIdsToInclude.has(id))

	const singleShape = ids.length === 1 ? editor.getShape(ids[0]) : null
	const frame = singleShape && editor.isShapeFrameLike(singleShape) ? singleShape : null
	const singleFrameShapeId = frame?.id ?? null

	let bbox: Box
	let trimPadding = 0
	if (opts.bounds) {
		bbox = opts.bounds.clone()
		if (padding !== 'auto') bbox.expandBy(padding)
	} else {
		// Only trim padding added for visual overflow. Frames and enclosing images have exact bounds.
		const renderPadding = padding === 'auto' ? editor.options.defaultSvgPadding : padding
		const { box, paddingApplied } = getExportDefaultBounds(
			editor,
			renderingShapes,
			renderPadding,
			singleFrameShapeId
		)
		if (!box) return
		bbox = box
		if (padding === 'auto' && paddingApplied) trimPadding = renderPadding
	}

	return {
		bbox,
		width: bbox.width * scale,
		height: bbox.height * scale,
		scale,
		pixelRatio: opts.pixelRatio ?? null,
		preserveAspectRatio: opts.preserveAspectRatio,
		colorMode,
		backgroundColor: getExportBackgroundColor(editor, colorMode, background, frame),
		trimPadding,
		singleFrameShapeId,
		renderingShapes,
	}
}

function getExportBackgroundColor(
	editor: Editor,
	colorMode: 'light' | 'dark',
	background: boolean,
	shape: TLShape | null
) {
	if (!background) return 'transparent'
	const colors = editor.getCurrentTheme().colors[colorMode]
	if (!shape) return colors.background

	// the frame-like shape's own util decides this - it may not be the default 'frame' util
	const { showColors } = editor.getShapeUtil(shape).options as { showColors?: boolean }
	// the color style may live under any prop key, so look it up through the style map and
	// fall back to a literal `color` prop for frame-like shapes that don't use the style
	const color = showColors
		? (editor.getShapeStyleIfExists(shape, DefaultColorStyle) ??
			('color' in shape.props ? shape.props.color : null))
		: null
	return typeof color === 'string' ? getColorValue(colors, color, 'frameFill') : colors.solid
}

function createSvgExportContext(
	editor: Editor,
	exportProps: SvgExportProps,
	methods: Pick<SvgExportContext, 'addExportDef' | 'waitUntil'> &
		Partial<Pick<SvgExportContext, 'resolveAssetUrl'>>
): SvgExportContext {
	const { colorMode, scale, pixelRatio } = exportProps
	return {
		isDarkMode: colorMode === 'dark',
		colorMode,
		scale,
		pixelRatio,
		addExportDef: methods.addExportDef,
		waitUntil: methods.waitUntil,
		resolveAssetUrl:
			methods.resolveAssetUrl ??
			(async (assetId, width) => {
				const asset = editor.getAsset(assetId)
				if (!asset || (asset.type !== 'image' && asset.type !== 'video')) return null

				return await editor.resolveAssetUrl(assetId, {
					screenScale: scale * (width / asset.props.w),
					shouldResolveToOriginal: pixelRatio === null,
					dpr: pixelRatio ?? undefined,
				})
			}),
	}
}

/**
 * Renders the export's shapes to SVG elements in z-order, and the clip paths they use, by id. Defs that
 * shapes add through `context.addExportDef` go to the context, not here.
 */
async function renderShapesToSvg(
	editor: Editor,
	exportProps: SvgExportProps,
	opts: {
		context: SvgExportContext
		idPrefix: SafeId
		renderShape?: TLSvgJsxOptions['renderShape']
	}
): Promise<{ elements: ReactElement[]; defs: Record<string, ReactElement> }> {
	const { bbox, singleFrameShapeId, renderingShapes } = exportProps
	const { context, idPrefix, renderShape } = opts
	const defs: Record<string, ReactElement> = {}

	const layers = await Promise.all(
		renderingShapes.map(async ({ id, opacity, index, backgroundIndex }) => {
			if (id === singleFrameShapeId) return []

			// The browser yields before mounting. Stale dimensions can clip a shape after a rotation.
			const shape = editor.getShape(id)
			if (!shape || editor.isShapeOfType(shape, 'group')) return []
			const util = editor.getShapeUtil(shape)

			// Don't await a missing hook: that would change the order in which shapes register defs.
			let parts = renderShape ? await renderShape(shape, context) : undefined
			if (!parts && (util.toSvg || util.toBackgroundSvg)) {
				const [foreground, background] = await Promise.all([
					util.toSvg?.(shape, context),
					util.toBackgroundSvg?.(shape, context),
				])
				parts = { foreground, background }
			}

			let foreground: ReactElement | undefined
			let background: ReactElement | undefined
			if (parts) {
				const props = getSvgGroupProps(editor, shape, opacity, idPrefix, defs)
				if (parts.foreground) {
					foreground = (
						<g key={`fg_${id}`} {...props}>
							{parts.foreground}
						</g>
					)
				}
				if (parts.background) {
					background = (
						<g key={`bg_${id}`} {...props}>
							{parts.background}
						</g>
					)
				}
			} else {
				const props = { shape, util, bbox, opacity }
				foreground = <ForeignObjectShape key={`fg_${id}`} {...props} />
				if (util.backgroundComponent) {
					background = <ForeignObjectShape key={`bg_${id}`} {...props} background />
				}
			}

			const elements = []
			if (foreground) elements.push({ zIndex: index, element: foreground })
			if (background) elements.push({ zIndex: backgroundIndex, element: background })
			return elements
		})
	)

	return {
		elements: layers
			.flat()
			.sort((a, b) => a.zIndex - b.zIndex)
			.map(({ element }) => element),
		defs,
	}
}

function getSvgGroupProps(
	editor: Editor,
	shape: TLShape,
	opacity: number,
	idPrefix: SafeId,
	defs: Record<string, ReactElement>
) {
	const pageTransform = editor.getShapePageTransform(shape)
	const scale = 'scale' in shape.props ? shape.props.scale : 1
	let transform = pageTransform.toCssString()
	if (scale !== 1) transform += ` scale(${scale}, ${scale})`

	const mask = editor.getShapeMask(shape.id)
	if (!mask) return { transform, opacity }

	// A frame's mask is in page space, but the clip path lives inside the scaled group.
	const id = suffixSafeId(idPrefix, shape.id)
	const points = Mat.applyToPoints(Mat.Inverse(pageTransform), mask)
	const path = points.map(({ x, y }) => `${x / scale},${y / scale}`).join('L')
	defs[id] = (
		<clipPath id={id}>
			<path d={`M${path}Z`} />
		</clipPath>
	)
	return { transform, opacity, clipPath: `url(#${id})` }
}

let idCounter = 1

/** See {@link Editor.getSvgJsx}. */
export async function getSvgJsx(editor: Editor, ids: TLShapeId[], opts: TLSvgJsxOptions = {}) {
	const exportProps = getSvgExportProps(editor, ids, opts)
	if (!exportProps) return

	const exportDelay = new ExportDelay(editor.options.maxExportDelayMs)
	const defsById = new Map<string, ReactNode>()
	let isDone = false

	const context = createSvgExportContext(editor, exportProps, {
		// if the caller mounts the result, effects can still call this, and ExportDelay would throw
		waitUntil: (promise) => {
			if (!isDone) exportDelay.waitUntil(promise)
		},
		addExportDef: (def) => {
			if (isDone || defsById.has(def.key)) return
			defsById.set(def.key, null)
			exportDelay.waitUntil(
				Promise.resolve(def.getElement()).then((element) => {
					if (!isDone) defsById.set(def.key, element)
				})
			)
		},
		resolveAssetUrl: opts.resolveAssetUrl,
	})

	const { elements, defs } = await renderShapesToSvg(editor, exportProps, {
		context,
		idPrefix: `export_jsx_${idCounter++}` as SafeId,
		renderShape: opts.renderShape,
	})
	await exportDelay.resolve()
	isDone = true

	return {
		jsx: (
			<SvgExportRoot
				editor={editor}
				exportProps={exportProps}
				context={context}
				defs={[...defsById, ...Object.entries(defs)]}
				// a string render has no XMLSerializer to add this, and an SVG file isn't valid without it
				xmlns="http://www.w3.org/2000/svg"
			>
				{elements}
			</SvgExportRoot>
		) as ReactElement,
		width: exportProps.width,
		height: exportProps.height,
		trimPadding: exportProps.trimPadding,
	}
}

/**
 * The export as a component that collects its shapes once it's mounted. Unlike {@link getSvgJsx}, it
 * embeds fonts, and shapes drawn as HTML can delay the export from their effects.
 */
export function getMountableSvgJsx(
	editor: Editor,
	ids: TLShapeId[],
	opts: TLSvgExportOptions = {}
) {
	const editorDocument = editor.getContainerDocument()
	if (!editorDocument) throw Error('No document')

	const exportProps = getSvgExportProps(editor, ids, opts)
	if (!exportProps) return

	try {
		editorDocument.body.focus?.() // weird but necessary
	} catch {
		// not implemented
	}

	const exportDelay = new ExportDelay(editor.options.maxExportDelayMs)

	const initialEffectPromise = promiseWithResolve<void>()
	exportDelay.waitUntil(initialEffectPromise)

	const svg = (
		<SvgExport
			editor={editor}
			exportProps={exportProps}
			onMount={initialEffectPromise.resolve}
			onError={exportDelay.fail}
			waitUntil={exportDelay.waitUntil}
		/>
	)

	return {
		jsx: svg,
		width: exportProps.width,
		height: exportProps.height,
		exportDelay,
		trimPadding: exportProps.trimPadding,
	}
}

/** An enclosing image or other bounds container defines the exact export area for its annotations. */
export function getExportDefaultBounds(
	editor: Editor,
	renderingShapes: TLRenderingShape[],
	padding: number,
	singleFrameShapeId: TLShapeId | null
): { box: Box; paddingApplied: boolean } | { box: null; paddingApplied: false } {
	let isBoundedByContainer = false
	let bbox: null | Box = null

	for (const { id, shape, util } of renderingShapes) {
		const bounds = editor.getShapeMaskedPageBounds(id)
		if (!bounds) continue

		const isContainer = util.isExportBoundsContainer(shape)
		if (!bbox || (isContainer && Box.ContainsApproximately(bounds, bbox))) {
			bbox = bounds.clone()
			isBoundedByContainer = isContainer
			continue
		}

		if (isBoundedByContainer && !Box.ContainsApproximately(bbox, bounds)) {
			isBoundedByContainer = false
		}
		bbox.union(bounds)
	}

	if (!bbox) return { box: null, paddingApplied: false }

	const paddingApplied = !singleFrameShapeId && !isBoundedByContainer
	if (paddingApplied) bbox.expandBy(padding)
	return { box: bbox, paddingApplied }
}

function SvgExport({
	editor,
	exportProps,
	onMount,
	onError,
	waitUntil,
}: {
	editor: Editor
	exportProps: SvgExportProps
	onMount(): void
	onError(error: unknown): void
	waitUntil(promise: Promise<void>): void
}) {
	const { renderingShapes } = exportProps
	const masksId = useUniqueSafeId()

	const stateAtom = useAtom<{
		defsById: Record<string, ReactNode>
		shapeElements: ReactElement[] | null
	}>('export state', { defsById: {}, shapeElements: null })
	const { defsById, shapeElements } = useValue(stateAtom)

	const addExportDef = useEvent((def: SvgExportDef) => {
		stateAtom.update((state) => {
			if (hasOwnProperty(state.defsById, def.key)) return state

			waitUntil(
				Promise.resolve(def.getElement()).then((element) => {
					stateAtom.update((state) => ({
						...state,
						defsById: { ...state.defsById, [def.key]: element },
					}))
				})
			)
			// Reserve the key so duplicate requests and out-of-order resolutions preserve the first def.
			return { ...state, defsById: { ...state.defsById, [def.key]: null } }
		})
	})

	const exportContext = useMemo(
		() => createSvgExportContext(editor, exportProps, { waitUntil, addExportDef }),
		[editor, exportProps, waitUntil, addExportDef]
	)

	const didRenderRef = useRef(false)
	useLayoutEffect(() => {
		if (didRenderRef.current) {
			throw new Error('SvgExport should only render once - do not use with react strict mode')
		}
		didRenderRef.current = true
		// the promise is caught at the end: a throwing `toSvg` would otherwise leave `onMount`
		// pending forever, so the export would wait out its max delay and snapshot an empty svg
		;(async () => {
			const { elements, defs } = await renderShapesToSvg(editor, exportProps, {
				context: exportContext,
				idPrefix: masksId,
			})

			flushSync(() => {
				stateAtom.update((state) => ({
					shapeElements: elements,
					defsById: { ...state.defsById, ...defs },
				}))
			})
		})().catch(onError)
	}, [editor, exportProps, exportContext, masksId, onError, stateAtom])

	useEffect(() => {
		const fontsInUse = new Set<TLFontFace>()
		for (const { id } of renderingShapes) {
			for (const font of editor.fonts.getShapeFontFaces(id)) {
				fontsInUse.add(font)
			}
		}

		for (const font of fontsInUse) {
			addExportDef({
				key: uniqueId(),
				getElement: async () => {
					const declaration = await editor.fonts.toEmbeddedCssDeclaration(font)
					return <style nonce={editor.options.nonce}>{declaration}</style>
				},
			})
		}
	}, [editor, renderingShapes, addExportDef])

	useEffect(() => {
		if (shapeElements === null) return
		onMount()
	}, [onMount, shapeElements])

	return (
		<SvgExportRoot
			editor={editor}
			exportProps={exportProps}
			context={exportContext}
			defs={Object.entries(defsById)}
		>
			{shapeElements}
		</SvgExportRoot>
	)
}

function SvgExportRoot({
	editor,
	exportProps,
	context,
	defs,
	xmlns,
	children,
}: {
	editor: Editor
	exportProps: SvgExportProps
	context: SvgExportContext
	defs: [key: string, element: ReactNode][]
	xmlns?: string
	children: ReactNode
}) {
	const { bbox, colorMode } = exportProps
	return (
		<SvgExportContextProvider editor={editor} context={context}>
			<svg
				xmlns={xmlns}
				preserveAspectRatio={exportProps.preserveAspectRatio}
				direction="ltr"
				width={exportProps.width}
				height={exportProps.height}
				viewBox={`${bbox.minX} ${bbox.minY} ${bbox.width} ${bbox.height}`}
				strokeLinecap="round"
				strokeLinejoin="round"
				style={{ backgroundColor: exportProps.backgroundColor }}
				data-color-mode={colorMode}
				className={`tl-container tl-theme__force-sRGB ${colorMode === 'dark' ? 'tl-theme__dark' : 'tl-theme__light'}`}
			>
				<defs>
					{defs.map(([key, element]) => (
						<Fragment key={key}>{element}</Fragment>
					))}
				</defs>
				{children}
			</svg>
		</SvgExportContextProvider>
	)
}

function ForeignObjectShape({
	shape,
	util,
	background = false,
	bbox,
	opacity,
}: {
	shape: TLShape
	util: ShapeUtil
	background?: boolean
	bbox: Box
	opacity: number
}) {
	const editor = useEditor()
	const Component = background ? InnerShapeBackground : InnerShape

	const transform = Mat.Translate(-bbox.minX, -bbox.minY).multiply(
		editor.getShapePageTransform(shape.id)!
	)

	const bounds = editor.getShapeGeometry(shape.id).bounds
	const width = Math.max(bounds.width, 1)
	const height = Math.max(bounds.height, 1)

	return (
		<ErrorBoundary fallback={() => null}>
			<foreignObject
				x={bbox.minX}
				y={bbox.minY}
				width={bbox.w}
				height={bbox.h}
				className="tl-shape-foreign-object tl-export-embed-styles"
			>
				<div
					className={background ? 'tl-shape tl-shape-background' : 'tl-shape'}
					data-shape-type={shape.type}
					style={{
						clipPath: editor.getShapeClipPath(shape.id),
						transform: transform.toCssString(),
						width,
						height,
						opacity,
					}}
				>
					<Component shape={shape} util={util} />
				</div>
			</foreignObject>
		</ErrorBoundary>
	)
}
