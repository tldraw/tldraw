import {
	Editor,
	SvgExportContext,
	TLAssetId,
	TLImageAsset,
	TLShapeId,
	TLVideoAsset,
	react,
	useDelaySvgExport,
	useEditor,
	useSvgExportContext,
} from '@tldraw/editor'
import { useEffect, useRef, useState } from 'react'

/**
 * Options for {@link useImageOrVideoAsset}.
 *
 * @public
 */
export interface UseImageOrVideoAssetOptions {
	/** The asset ID you want a URL for. */
	assetId: TLAssetId | null
	/**
	 * The shape the asset is being used for. We won't update the resolved URL while the shape is
	 * off-screen.
	 */
	shapeId?: TLShapeId
	/**
	 * The width at which the asset will be displayed, in shape-space pixels.
	 */
	width: number
}

/**
 * This is a handy helper hook that resolves an asset to an optimized URL for a given shape, or its
 * {@link @tldraw/editor#Editor.createTemporaryAssetPreview | placeholder} if the asset is still
 * uploading. This is used in particular for high-resolution images when you want lower and higher
 * resolution depending on the size of the image on the canvas and the zoom level.
 *
 * For image scaling to work, you need to implement scaled URLs in
 * {@link @tldraw/tlschema#TLAssetStore.resolve}.
 *
 * @public
 */
export function useImageOrVideoAsset({ shapeId, assetId, width }: UseImageOrVideoAssetOptions) {
	const editor = useEditor()
	const exportInfo = useSvgExportContext()
	const exportIsReady = useDelaySvgExport()

	// We use a state to store the result of the asset resolution, and we're going to avoid updating this whenever we can
	const [result, setResult] = useState<{
		asset: (TLImageAsset | TLVideoAsset) | null
		url: string | null
	}>(() => ({
		asset: assetId ? (editor.getAsset<TLImageAsset | TLVideoAsset>(assetId) ?? null) : null,
		url: null as string | null,
	}))

	// A flag for whether we've resolved the asset URL at least once, after which we can debounce
	const didAlreadyResolve = useRef(false)

	// Track the previous assetId to detect when the asset itself changes
	const previousAssetId = useRef<TLAssetId | null>(null)

	// Track whether we should run immediately (skip debouncing) for the next resolution
	const shouldRunImmediately = useRef(false)

	// The last url passed to setResult, or undefined once the asset changes or vanishes. resolve()
	// skips a url equal to this one, so a plain null here would swallow a legitimate null result
	// (an asset still uploading) and leave the previous asset on screen
	const previousUrl = useRef<string | null | undefined>(undefined)

	useEffect(() => {
		// Check if the assetId changed (not just resolution/scale updates)
		const assetIdChanged = previousAssetId.current !== assetId
		previousAssetId.current = assetId

		if (assetIdChanged) {
			// New asset: skip the debounce and drop the stale url (see previousUrl)
			shouldRunImmediately.current = true
			previousUrl.current = undefined
		}

		if (!assetId) {
			// Asset detached: without this the last resolved url keeps rendering
			if (assetIdChanged) setResult({ asset: null, url: null })
			return
		}

		let isCancelled = false
		let cancelDebounceFn: (() => void) | undefined
		// Bumped when the asset record disappears, so a resolution already in flight for the old
		// record cannot put it back on screen
		let generation = 0

		const cleanupEffectScheduler = react('update state', () => {
			if (
				!exportInfo &&
				shapeId &&
				editor.getCurrentPageShapeIds().has(shapeId) &&
				!editor.getUnculledShapeIds().has(shapeId)
			)
				return

			// Get the fresh asset
			const asset = editor.getAsset<TLImageAsset | TLVideoAsset>(assetId)
			if (!asset) {
				// Record gone (failed upload, deleted before undo): reset so a record that comes back
				// with the same src resolves like a new asset
				shouldRunImmediately.current = true
				previousUrl.current = undefined
				generation++
				cancelDebounceFn?.()
				setResult((prev) =>
					prev.asset === null && prev.url === null ? prev : { asset: null, url: null }
				)
				return
			}

			// Set initial preview for the shape if it has no source (if it was pasted into a local project as base64)
			if (!asset.props.src) {
				const preview = editor.getTemporaryAssetPreview(asset.id)
				if (preview) {
					if (previousUrl.current !== preview) {
						previousUrl.current = preview // just for kicks, let's save the url as the previous URL
						setResult((prev) => ({ ...prev, isPlaceholder: true, url: preview })) // set the preview as the URL
						exportIsReady() // let the SVG export know we're ready for export
					}
					return
				}
			}

			// aside ...we could bail here if the only thing that has changed is the shape has changed from culled to not culled

			const screenScale = exportInfo
				? exportInfo.scale * (width / asset.props.w)
				: editor.getEfficientZoomLevel() * (width / asset.props.w)

			const resolveGeneration = generation
			function resolve(asset: TLImageAsset | TLVideoAsset, url: string | null) {
				if (isCancelled) return // don't update if the hook has remounted
				if (resolveGeneration !== generation) return // the record was deleted meanwhile
				if (previousUrl.current === url) return // don't update the state if the url is the same
				didAlreadyResolve.current = true // mark that we've resolved our first image
				previousUrl.current = url // keep the url around to compare with the next one
				setResult({ asset, url })
				exportIsReady() // let the SVG export know we're ready for export
			}

			// Debounce fetching potentially multiple image variations (e.g. during zoom or resize).
			// Don't debounce when the asset itself changes - resolve immediately.
			if (didAlreadyResolve.current && !shouldRunImmediately.current) {
				let tick = 0

				const resolveAssetAfterAWhile = () => {
					tick++
					if (tick > 500 / 16) {
						// debounce for 500ms
						resolveAssetUrl(editor, assetId, screenScale, exportInfo, (url) => resolve(asset, url))
						cancelDebounceFn?.()
					}
				}

				cancelDebounceFn?.()
				editor.on('tick', resolveAssetAfterAWhile)
				cancelDebounceFn = () => editor.off('tick', resolveAssetAfterAWhile)
			} else {
				// Resolve immediately when: first resolution, or the asset itself changed.
				// Cancel any pending debounce to prevent stale updates.
				cancelDebounceFn?.()
				resolveAssetUrl(editor, assetId, screenScale, exportInfo, (url) => resolve(asset, url))
				// Reset the flag after immediate resolution so subsequent updates are debounced
				shouldRunImmediately.current = false
			}
		})

		return () => {
			cleanupEffectScheduler()
			cancelDebounceFn?.()
			isCancelled = true
		}
	}, [editor, assetId, exportInfo, exportIsReady, shapeId, width])

	return result
}

function resolveAssetUrl(
	editor: Editor,
	assetId: TLAssetId,
	screenScale: number,
	exportInfo: SvgExportContext | null,
	callback: (url: string | null) => void
) {
	editor
		.resolveAssetUrl(assetId, {
			screenScale,
			shouldResolveToOriginal: exportInfo ? exportInfo.pixelRatio === null : false,
			dpr: exportInfo?.pixelRatio ?? undefined,
		})
		// There's a weird bug with out debounce function that doesn't
		// make it work right with async functions, so we use a callback
		// here instead of returning a promise.
		.then((url) => {
			callback(url)
		})
}
