import {
	DefaultFontStyle,
	EditorAtom,
	SafeId,
	SvgExportDef,
	TLDefaultFillStyle,
	TLShapeUtilCanvasSvgDef,
	debugFlags,
	getGlobalDocument,
	last,
	suffixSafeId,
	tlenv,
	useColorMode,
	useEditor,
	useSharedSafeId,
	useUniqueSafeId,
	useValue,
} from '@tldraw/editor'
import { useEffect, useRef, useState } from 'react'

/** @public */
export function getFillDefForExport(fill: TLDefaultFillStyle): SvgExportDef {
	return {
		key: `${DefaultFontStyle.id}:${fill}`,
		async getElement() {
			if (fill !== 'pattern') return null

			return <HashPatternForExport />
		},
	}
}

function HashPatternForExport() {
	const patternId = useSharedSafeId('hash_pattern')
	const maskId = useUniqueSafeId()
	const editor = useEditor()
	const colorMode = useColorMode()
	const colors = editor.getCurrentTheme().colors[colorMode]
	const t = 8 / 12
	return (
		<>
			<mask id={maskId}>
				<rect x="0" y="0" width="8" height="8" fill="white" />
				<g strokeLinecap="round" stroke="black">
					<line x1={t * 1} y1={t * 3} x2={t * 3} y2={t * 1} />
					<line x1={t * 5} y1={t * 7} x2={t * 7} y2={t * 5} />
					<line x1={t * 9} y1={t * 11} x2={t * 11} y2={t * 9} />
				</g>
			</mask>
			<pattern
				id={suffixSafeId(patternId, `${colorMode}_0`)}
				width="8"
				height="8"
				patternUnits="userSpaceOnUse"
			>
				<rect x="0" y="0" width="8" height="8" fill={colors.solid} mask={`url(#${maskId})`} />
			</pattern>
		</>
	)
}

export function getFillDefForCanvas(): TLShapeUtilCanvasSvgDef {
	return {
		key: `${DefaultFontStyle.id}:pattern`,
		component: PatternFillDefForCanvas,
	}
}
const TILE_PATTERN_SIZE = 8

const generateImage = (dpr: number, currentZoom: number, solid: string) => {
	return new Promise<Blob>((resolve, reject) => {
		const size = TILE_PATTERN_SIZE * currentZoom * dpr

		const canvasEl = getGlobalDocument().createElement('canvas')
		canvasEl.width = size
		canvasEl.height = size

		const ctx = canvasEl.getContext('2d')
		if (!ctx) {
			reject()
			return
		}

		ctx.fillStyle = solid
		ctx.fillRect(0, 0, size, size)

		// This essentially generates an inverse of the pattern we're drawing.
		ctx.globalCompositeOperation = 'destination-out'

		ctx.lineCap = 'round'
		ctx.lineWidth = 1.25 * currentZoom * dpr

		const t = 8 / 12
		const s = (v: number) => v * currentZoom * dpr

		ctx.beginPath()
		ctx.moveTo(s(t * 1), s(t * 3))
		ctx.lineTo(s(t * 3), s(t * 1))

		ctx.moveTo(s(t * 5), s(t * 7))
		ctx.lineTo(s(t * 7), s(t * 5))

		ctx.moveTo(s(t * 9), s(t * 11))
		ctx.lineTo(s(t * 11), s(t * 9))
		ctx.stroke()

		canvasEl.toBlob((blob) => {
			if (!blob || debugFlags.throwToBlob.get()) {
				reject()
			} else {
				resolve(blob)
			}
		})
	})
}

// Generating the pattern images is expensive (canvas draw + encode), but the result only depends
// on the device pixel ratio, zoom level, and solid color. Cache the blobs at the module level so
// the work is done once and reused across editor mounts and instances. Object URLs are still
// created and revoked per-instance; only the underlying blobs are shared.
const patternImageBlobCache = new Map<string, Promise<Blob>>()

function getPatternImageBlob(dpr: number, zoom: number, solid: string): Promise<Blob> {
	const key = `${dpr}_${zoom}_${solid}`
	let blob = patternImageBlobCache.get(key)
	if (!blob) {
		blob = generateImage(dpr, zoom, solid)
		// Don't keep a rejected promise around (e.g. the throwToBlob debug flag), so a later call
		// can retry once the failure condition is gone.
		blob.catch(() => patternImageBlobCache.delete(key))
		patternImageBlobCache.set(key, blob)
	}
	return blob
}

function getPatternLodForZoomLevel(zoom: number) {
	return Math.ceil(Math.log2(Math.max(1, zoom)))
}

interface PatternRequest {
	id: SafeId
	zoom: number
	mode: 'light' | 'dark'
}

// Keep previously used levels mounted so zooming back doesn't reload their images.
const requestedPatterns = new EditorAtom<PatternRequest[]>('requested patterns', () => [])

export function usePatternId(scale: number, isExport: boolean) {
	const editor = useEditor()
	const mode = useColorMode()
	const patternId = useSharedSafeId('hash_pattern')
	const lod = useValue(
		'fill pattern',
		() => {
			if (isExport) return 0
			const effectiveZoom = editor.getEfficientZoomLevel() * scale
			if (effectiveZoom <= 0.18) return null
			// Imported shapes can have arbitrarily large scales. Bound the raster size by
			// the largest scale achievable with dynamic sizing and this camera.
			const steps = editor.getCameraOptions().zoomSteps
			return getPatternLodForZoomLevel(Math.min(effectiveZoom, last(steps)! / steps[0]))
		},
		[editor, isExport, scale]
	)
	const id = lod === null ? null : suffixSafeId(patternId, `${mode}_${lod}`)

	useEffect(() => {
		if (isExport || !id || lod === null) return
		requestedPatterns.update(editor, (patterns) =>
			patterns.some((pattern) => pattern.id === id)
				? patterns
				: [...patterns, { id, zoom: 2 ** lod, mode }]
		)
	}, [editor, isExport, id, lod, mode])

	return id
}

function PatternFillDefForCanvas() {
	const editor = useEditor()
	const patterns = useValue(requestedPatterns.getAtom(editor))
	return (
		<g data-testid="ready-pattern-fill-defs">
			{patterns.map((pattern) => (
				<PatternTile key={pattern.id} {...pattern} />
			))}
		</g>
	)
}

function PatternTile({ id, zoom, mode }: PatternRequest) {
	const editor = useEditor()
	const dpr = useValue('devicePixelRatio', () => editor.getInstanceState().devicePixelRatio, [
		editor,
	])
	const solid = useValue('pattern color', () => editor.getCurrentTheme().colors[mode].solid, [
		editor,
		mode,
	])
	const [url, setUrl] = useState<string>()
	const containerRef = useRef<SVGPatternElement>(null)

	useEffect(() => {
		if (process.env.NODE_ENV === 'test') return
		let cancelled = false
		let objectUrl: string | undefined
		getPatternImageBlob(dpr, zoom, solid).then(
			(blob) => {
				if (cancelled) return
				objectUrl = URL.createObjectURL(blob)
				setUrl(objectUrl)
			},
			() => {
				if (!cancelled) setUrl(undefined)
			}
		)
		return () => {
			cancelled = true
			if (objectUrl) URL.revokeObjectURL(objectUrl)
		}
	}, [dpr, zoom, solid])

	useEffect(() => {
		if (url && tlenv.isSafari) {
			const htmlLayer = findHtmlLayerParent(containerRef.current!)
			if (htmlLayer) {
				// Wait for `patternContext` to be picked up
				editor.timers.requestAnimationFrame(() => {
					htmlLayer.style.display = 'none'

					// Wait for 'display = "none"' to take effect
					editor.timers.requestAnimationFrame(() => {
						htmlLayer.style.display = ''
					})
				})
			}
		}
	}, [editor, url])

	return (
		<pattern
			ref={containerRef}
			id={id}
			width={TILE_PATTERN_SIZE}
			height={TILE_PATTERN_SIZE}
			patternUnits="userSpaceOnUse"
		>
			{url ? (
				<image href={url} width={TILE_PATTERN_SIZE} height={TILE_PATTERN_SIZE} />
			) : (
				<rect fill={solid} width={TILE_PATTERN_SIZE} height={TILE_PATTERN_SIZE} />
			)}
		</pattern>
	)
}

function findHtmlLayerParent(element: Element): HTMLElement | null {
	if (element.classList.contains('tl-html-layer')) return element as HTMLElement
	if (element.parentElement) return findHtmlLayerParent(element.parentElement)
	return null
}
