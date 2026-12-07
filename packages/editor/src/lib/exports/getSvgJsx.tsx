import { useAtom, useValue } from '@tldraw/state-react'
import { DefaultColorStyle, TLShape, TLShapeId } from '@tldraw/tlschema'
import { TLFontFace } from '@tldraw/tlschema'
import { hasOwnProperty, promiseWithResolve, uniqueId } from '@tldraw/utils'
import {
	ComponentType,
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
		// should we include the background in the export? or is it transparent?
		background = editor.getInstanceState().exportBackground,
		preserveAspectRatio,
	} = opts

	// Resolve the padding mode:
	// - 'auto' (or undefined): render with default padding, then trim to actual visual content
	// - number: fixed padding, no trimming
	const isAutoTrim = typeof opts.padding !== 'number'
	const renderPadding =
		typeof opts.padding === 'number' ? opts.padding : editor.options.defaultSvgPadding

	const colorMode: 'light' | 'dark' =
		opts.darkMode !== undefined ? (opts.darkMode ? 'dark' : 'light') : editor.getColorMode()

	// ---Figure out which shapes we need to include
	const shapeIdsToInclude = editor.getShapeAndDescendantIds(ids)
	const renderingShapes = editor
		.getUnorderedRenderingShapes(false)
		.filter(({ id }) => shapeIdsToInclude.has(id))

	// --- Common bounding box of all shapes
	const singleFrameShape = ids.length === 1 ? editor.getShape(ids[0]) : null
	const singleFrameShapeId =
		singleFrameShape && editor.isShapeFrameLike(singleFrameShape) ? ids[0] : null

	let bbox: null | Box = null
	let paddingWasApplied = false
	if (opts.bounds) {
		// Explicit bounds: use exact bounds when auto, expand by padding when fixed
		bbox = isAutoTrim ? opts.bounds.clone() : opts.bounds.clone().expandBy(renderPadding)
	} else {
		const result = getExportDefaultBounds(
			editor,
			renderingShapes,
			renderPadding,
			singleFrameShapeId
		)
		bbox = result.box
		paddingWasApplied = result.paddingApplied
	}

	// no unmasked shapes to export
	if (!bbox) return

	// When auto-trim is active and padding was applied by getExportDefaultBounds,
	// the padding region is trimmable: exports will scan pixels from each edge inward
	// and trim to the actual visual content bounds. This ensures visual overflow
	// (strokes, arrowheads) is captured without unnecessary whitespace.
	const trimPadding = isAutoTrim && paddingWasApplied ? renderPadding : 0

	return {
		bbox,
		// We want the svg image to be BIGGER THAN USUAL to account for image quality
		width: bbox.width * scale,
		height: bbox.height * scale,
		scale,
		pixelRatio: opts.pixelRatio ?? null,
		preserveAspectRatio,
		colorMode,
		backgroundColor: getExportBackgroundColor(editor, colorMode, background, singleFrameShapeId),
		trimPadding,
		singleFrameShapeId,
		renderingShapes,
	}
}

function getExportBackgroundColor(
	editor: Editor,
	colorMode: 'light' | 'dark',
	background: boolean,
	singleFrameShapeId: TLShapeId | null
) {
	if (!background) return 'transparent'
	const colors = editor.getCurrentTheme().colors[colorMode]
	if (!singleFrameShapeId) return colors.background

	// the frame-like shape's own util decides this - it may not be the default 'frame' util
	const shape = editor.getShape(singleFrameShapeId)!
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

	// Then render everything. The shapes with assets should all hit the cache
	const unorderedShapeElementPromises = renderingShapes.map(
		async ({ id, opacity, index, backgroundIndex }) => {
			// Don't render the frame if we're only exporting a single frame and it's children
			if (id === singleFrameShapeId) return []

			const shape = editor.getShape(id)!

			if (editor.isShapeOfType(shape, 'group')) return []

			const elements = []
			const util = editor.getShapeUtil(shape)

			// no await without a hook: the browser export's timing (and so its defs' order) stays as it was
			let parts = renderShape ? await renderShape(shape, context) : undefined
			if (!parts && (util.toSvg || util.toBackgroundSvg)) {
				// If the shape has any sort of custom svg export, let's use that.
				const [foreground, background] = await Promise.all([
					util.toSvg?.(shape, context),
					util.toBackgroundSvg?.(shape, context),
				])
				parts = { foreground, background }
			}

			if (parts) {
				const pageTransform = editor.getShapePageTransform(shape)
				let pageTransformString = pageTransform!.toCssString()
				let scale = 1
				if ('scale' in shape.props) {
					if (shape.props.scale !== 1) {
						scale = shape.props.scale
						pageTransformString = `${pageTransformString} scale(${shape.props.scale}, ${shape.props.scale})`
					}
				}

				// Create svg mask if shape has a frame as parent
				const pageMask = editor.getShapeMask(shape.id)
				const shapeMask = pageMask
					? Mat.From(Mat.Inverse(pageTransform)).applyToPoints(pageMask)
					: null
				const shapeMaskId = suffixSafeId(idPrefix, shape.id)
				if (shapeMask) {
					// Create a clip path and add it to defs
					defs[shapeMaskId] = (
						<clipPath id={shapeMaskId}>
							{/* Create a polyline mask that does the clipping */}
							<path d={`M${shapeMask.map(({ x, y }) => `${x / scale},${y / scale}`).join('L')}Z`} />
						</clipPath>
					)
				}

				if (parts.foreground) {
					elements.push({
						zIndex: index,
						element: (
							<g
								key={`fg_${shape.id}`}
								transform={pageTransformString}
								opacity={opacity}
								clipPath={pageMask ? `url(#${shapeMaskId})` : undefined}
							>
								{parts.foreground}
							</g>
						),
					})
				}
				if (parts.background) {
					elements.push({
						zIndex: backgroundIndex,
						element: (
							<g
								key={`bg_${shape.id}`}
								transform={pageTransformString}
								opacity={opacity}
								clipPath={pageMask ? `url(#${shapeMaskId})` : undefined}
							>
								{parts.background}
							</g>
						),
					})
				}
			} else {
				// If the shape doesn't have a custom svg export, we'll use its normal HTML
				// renderer in a foreignObject.
				elements.push({
					zIndex: index,
					element: (
						<ForeignObjectShape
							key={`fg_${shape.id}`}
							shape={shape}
							util={util}
							component={InnerShape}
							className="tl-shape"
							bbox={bbox}
							opacity={opacity}
						/>
					),
				})

				if (util.backgroundComponent) {
					elements.push({
						zIndex: backgroundIndex,
						element: (
							<ForeignObjectShape
								key={`bg_${shape.id}`}
								shape={shape}
								util={util}
								component={InnerShapeBackground}
								className="tl-shape tl-shape-background"
								bbox={bbox}
								opacity={opacity}
							/>
						),
					})
				}
			}

			return elements
		}
	)

	const unorderedShapeElements = (await Promise.all(unorderedShapeElementPromises)).flat()

	return {
		elements: unorderedShapeElements
			.sort((a, b) => a.zIndex - b.zIndex)
			.map(({ element }) => element),
		defs,
	}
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

/**
 * Calculates the default bounds for an SVG export. This function handles:
 * 1. Computing masked page bounds for each shape
 * 2. Container logic: if a shape is marked as an export bounds container and it
 *    contains all other shapes, use its bounds and skip padding
 * 3. Otherwise, create a union of all shape bounds and apply padding
 *
 * The container logic is useful for cases like annotating on an image - if the image
 * contains all annotations, we want to export exactly the image bounds without extra padding.
 *
 * @param editor - The editor instance
 * @param renderingShapes - The shapes to include in the export
 * @param padding - Padding to add around the bounds (only applied if no container bounds)
 * @param singleFrameShapeId - If exporting a single frame, this is its ID (skips padding)
 * @returns The calculated bounds box, or null if no shapes to export
 */
export function getExportDefaultBounds(
	editor: Editor,
	renderingShapes: TLRenderingShape[],
	padding: number,
	singleFrameShapeId: TLShapeId | null
): { box: Box; paddingApplied: boolean } | { box: null; paddingApplied: false } {
	let isBoundedByContainer = false
	let bbox: null | Box = null

	for (const { id } of renderingShapes) {
		const maskedPageBounds = editor.getShapeMaskedPageBounds(id)
		if (!maskedPageBounds) continue

		// Check if this shape is an export bounds container (e.g., an image being annotated)
		const shape = editor.getShape(id)!
		const isContainer = editor.getShapeUtil(shape).isExportBoundsContainer(shape)

		if (bbox) {
			// Container logic: if this is a container and it contains all shapes processed so far,
			// use the container's bounds instead of the union. This prevents extra padding around
			// things like annotated images.
			if (isContainer && Box.ContainsApproximately(maskedPageBounds, bbox)) {
				isBoundedByContainer = true
				bbox = maskedPageBounds.clone()
			} else {
				// If we were previously bounded by a container but this shape extends outside it,
				// we're no longer bounded by a container
				if (isBoundedByContainer && !Box.ContainsApproximately(bbox, maskedPageBounds)) {
					isBoundedByContainer = false
				}
				// Expand the bounding box to include this shape
				bbox.union(maskedPageBounds)
			}
		} else {
			// First shape sets the initial bounds
			isBoundedByContainer = isContainer
			bbox = maskedPageBounds.clone()
		}
	}

	// No unmasked shapes to export
	if (!bbox) return { box: null, paddingApplied: false }

	// Only apply padding if:
	// - Not exporting a single frame (frames have their own padding rules)
	// - Not bounded by a container (containers define their own bounds precisely)
	const paddingApplied = !singleFrameShapeId && !isBoundedByContainer
	if (paddingApplied) {
		bbox.expandBy(padding)
	}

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
		defsById: Record<
			string,
			{ pending: false; element: ReactNode } | { pending: true; element: Promise<ReactNode> }
		>
		shapeElements: ReactElement[] | null
	}>('export state', { defsById: {}, shapeElements: null })
	const { defsById, shapeElements } = useValue(stateAtom)

	const addExportDef = useEvent((def: SvgExportDef) => {
		stateAtom.update((state) => {
			if (hasOwnProperty(state.defsById, def.key)) return state

			const promise = Promise.resolve(def.getElement())
			waitUntil(
				promise.then((result) => {
					stateAtom.update((state) => ({
						...state,
						defsById: { ...state.defsById, [def.key]: { pending: false, element: result } },
					}))
				})
			)
			return {
				...state,
				defsById: { ...state.defsById, [def.key]: { pending: true, element: promise } },
			}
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
				stateAtom.update((state) => {
					const defsById = { ...state.defsById }
					for (const [key, element] of Object.entries(defs)) {
						defsById[key] = { pending: false, element }
					}
					return { ...state, shapeElements: elements, defsById }
				})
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
			defs={Object.entries(defsById).map(([key, def]) => [key, def.pending ? null : def.element])}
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
	className,
	component: Component,
	bbox,
	opacity,
}: {
	shape: TLShape
	util: ShapeUtil
	className?: string
	component: ComponentType<{ shape: TLShape; util: ShapeUtil }>
	bbox: Box
	opacity: number
}) {
	const editor = useEditor()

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
					className={className}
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
