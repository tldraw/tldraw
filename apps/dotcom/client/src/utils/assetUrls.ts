import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite'
import { Image } from 'tldraw'

export const assetUrls = getAssetUrlsByImport()

let didPreloadIcons = false
async function preloadIcons() {
	if (didPreloadIcons) return
	didPreloadIcons = true
	const urlsToPreload = new Set(
		Object.values(assetUrls.icons).map((url) => {
			// some of our urls include # fragments. we don't need to preload them all individually:
			// only the ones with something unique before the hash. this regex strips the hash and
			// everything after it.
			return url.replace(/#.*$/, '')
		})
	)

	await Promise.allSettled(Array.from(urlsToPreload, preloadIcon))
}

function preloadIcon(url: string) {
	return new Promise((resolve, reject) => {
		const image = Image()
		// this isn't known by typescript but it works
		;(image as any).fetchPriority = 'low'
		image.onload = resolve
		image.onerror = reject
		image.referrerPolicy = 'strict-origin-when-cross-origin'
		// Set crossOrigin before src; otherwise the fetch starts in no-cors mode and misses the CORS
		// cache shared with AssetUrlsProvider and the HTML sprite preload.
		image.crossOrigin = 'anonymous'
		image.src = url
	})
}

preloadIcons()
