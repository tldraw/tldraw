import { Image, noop } from '@tldraw/editor'
import { createContext, useContext, useEffect } from 'react'
import { TLUiAssetUrls, defaultUiAssetUrls } from '../assetUrls'

/** @internal */
type UiAssetUrlsContextType = TLUiAssetUrls | null

const AssetUrlsContext = createContext<UiAssetUrlsContextType>(null)

/** @public */
export interface AssetUrlsProviderProps {
	assetUrls: TLUiAssetUrls
	children: React.ReactNode
}

/**
 * Provides asset URLs (icons, fonts, translations, embed icons) to the editor's UI.
 * Required when using `TldrawUiTranslationProvider` without `TldrawUiContextProvider`.
 *
 * @public @react
 */
export function AssetUrlsProvider({ assetUrls, children }: AssetUrlsProviderProps) {
	useEffect(() => {
		// Many icon URLs point at the same sprite sheet and differ only by their
		// `#fragment` identifier (e.g. `0_merged.svg#tool-arrow`). The fragment
		// doesn't change the underlying resource, so preload each unique resource
		// once rather than creating hundreds of redundant Image decodes.
		// Embed icons are only shown in EmbedDialog (via CSS background-image), so load them on demand.
		const preloaded = new Set<string>()
		for (const src of Object.values(assetUrls.icons)) {
			if (!src) continue

			const resource = src.split('#')[0]
			if (preloaded.has(resource)) continue
			preloaded.add(resource)

			const image = Image()
			image.crossOrigin = 'anonymous'
			image.src = src
			image.decode().catch(noop)
		}
	}, [assetUrls])

	return <AssetUrlsContext.Provider value={assetUrls}>{children}</AssetUrlsContext.Provider>
}

/** @public */
export function useAssetUrls() {
	const assetUrls = useContext(AssetUrlsContext)
	if (!assetUrls) {
		throw new Error('useAssetUrls must be used within an AssetUrlsProvider')
	}

	return assetUrls
}

/**
 * Like {@link useAssetUrls}, but falls back to the default asset URLs instead of throwing when
 * there's no provider. Components exported for use outside `<Tldraw>` (such as
 * `@tldraw/commenting`'s comment list) render `TldrawUiIcon`, and must not crash there.
 *
 * @internal
 */
export function useAssetUrlsOrDefaults(): TLUiAssetUrls {
	return useContext(AssetUrlsContext) ?? defaultUiAssetUrls
}
