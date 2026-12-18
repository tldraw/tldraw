import { BRAND_KITS } from './brand-kits'

/**
 * Loads every brand font into the document before the editor mounts. tldraw measures text in a
 * theme's sans and serif fonts without waiting for them to load, and keeps the measurement, so
 * text measured in a fallback font stays at the fallback's width. The editor reuses these faces
 * rather than loading its own, because they match the family and descriptors it would use.
 */
export async function preloadBrandFonts() {
	const faces = BRAND_KITS.flatMap((kit) => [
		...(kit.fonts.heading.faces ?? []),
		...(kit.fonts.body.faces ?? []),
	])
	await Promise.allSettled(
		faces.map((face) => {
			const fontFace = new FontFace(face.family, `url(${JSON.stringify(face.src.url)})`, {
				weight: face.weight,
				style: face.style,
			})
			document.fonts.add(fontFace)
			return fontFace.load()
		})
	)
}
