import { SvgExportContext, TLAsset, WeakCache } from '@tldraw/editor'

interface AssetCache {
	urlsByWidth: Map<number, Promise<string | null>>
	mediaByUrl: Map<string, Promise<string | null>>
}

export function createSvgMediaCache() {
	// A new export may request a different resolution or get fresh content at the same URL.
	const exportsByContext = new WeakCache<SvgExportContext, WeakCache<TLAsset, AssetCache>>()

	return async function getSvgMedia(
		ctx: SvgExportContext,
		asset: TLAsset,
		width: number,
		convert: (url: string) => Promise<string>
	) {
		const assets = exportsByContext.get(ctx, () => new WeakCache())
		const { urlsByWidth, mediaByUrl } = assets.get(asset, () => ({
			urlsByWidth: new Map(),
			mediaByUrl: new Map(),
		}))

		// Multiple widths often resolve to the same original file. Decode it only once.
		const url = await getOrLoad(urlsByWidth, width, async () =>
			ctx.resolveAssetUrl(asset.id, width)
		)
		if (!url) return null
		return getOrLoad(mediaByUrl, url, () => convert(url))

		function getOrLoad<K>(
			cache: Map<K, Promise<string | null>>,
			key: K,
			load: () => Promise<string | null>
		) {
			const cached = cache.get(key)
			if (cached) return cached

			const promise = load().catch((error) => {
				cache.delete(key)
				console.error(`Could not export ${asset.type} ${asset.id}`, error)
				return null
			})
			cache.set(key, promise)
			return promise
		}
	}
}
