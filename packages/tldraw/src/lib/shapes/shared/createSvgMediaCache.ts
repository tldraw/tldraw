import { SvgExportContext, TLAsset, WeakCache } from '@tldraw/editor'

// Resolution depends on the export's scale and pixel ratio as well as the displayed width.
// Let the embedded data URLs go when the export finishes, even if history retains the asset.
export function createSvgMediaCache() {
	const exportsByContext = new WeakCache<
		SvgExportContext,
		WeakCache<TLAsset, Map<number, Promise<string | null>>>
	>()

	return function getSvgMedia(
		ctx: SvgExportContext,
		asset: TLAsset,
		width: number,
		load: () => Promise<string | null>
	) {
		const assets = exportsByContext.get(ctx, () => new WeakCache())
		const sizes = assets.get(asset, () => new Map())
		const cached = sizes.get(width)
		if (cached) return cached

		const promise = load().catch((error) => {
			// Skip just this asset and let a later request retry.
			sizes.delete(width)
			console.error(`Could not export ${asset.type} ${asset.id}`, error)
			return null
		})
		sizes.set(width, promise)
		return promise
	}
}
