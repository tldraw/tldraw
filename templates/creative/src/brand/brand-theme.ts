import {
	DEFAULT_THEME,
	Editor,
	TLDefaultColor,
	TLPageId,
	TLTheme,
	react,
	structuredClone,
} from 'tldraw'
import { BrandKit, DEFAULT_BRAND_ID, getBrandKit } from './brand-kits'

declare module 'tldraw' {
	interface TLThemes {
		brand: TLTheme
	}
}

function mix(a: string, b: string, t: number) {
	const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
	const [ca, cb] = [parse(a), parse(b)]
	return (
		'#' +
		ca
			.map((c, i) =>
				Math.round(c + (cb[i] - c) * t)
					.toString(16)
					.padStart(2, '0')
			)
			.join('')
	)
}

function brandColor(solid: string, background: string): TLDefaultColor {
	const semi = mix(solid, background, 0.82)
	return {
		solid,
		semi,
		pattern: mix(solid, background, 0.35),
		fill: solid,
		linedFill: mix(solid, background, 0.15),
		frameHeadingStroke: solid,
		frameHeadingFill: semi,
		frameStroke: solid,
		frameFill: mix(solid, background, 0.94),
		frameText: solid,
		noteFill: semi,
		noteText: mix(solid, '#000000', 0.6),
		highlightSrgb: mix(solid, '#ffffff', 0.55),
		highlightP3: mix(solid, '#ffffff', 0.55),
	}
}

/** Palette slots that hold each brand colour, so shapes recolour when a page switches brand. */
export const BRAND_SLOTS = {
	primary: 'blue',
	secondary: 'violet',
	accent: 'orange',
	ink: 'black',
	paper: 'light-blue',
} as const

/**
 * A brand kit as a tldraw theme. The kit's colours replace palette slots rather than adding new
 * colours, so shapes keep their colour names and recolour when a page switches brand.
 */
export function brandToTheme(kit: BrandKit): TLTheme {
	const theme = structuredClone(DEFAULT_THEME)
	theme.id = 'brand'
	const slots = {
		[BRAND_SLOTS.primary]: kit.colors.primary.hex,
		[BRAND_SLOTS.secondary]: kit.colors.secondary.hex,
		[BRAND_SLOTS.accent]: kit.colors.accent.hex,
		[BRAND_SLOTS.ink]: kit.colors.ink.hex,
		[BRAND_SLOTS.paper]: kit.colors.paper.hex,
	}
	for (const mode of ['light', 'dark'] as const) {
		const background = mode === 'light' ? '#ffffff' : '#101011'
		for (const [slot, hex] of Object.entries(slots)) {
			theme.colors[mode][slot as (typeof BRAND_SLOTS)[keyof typeof BRAND_SLOTS]] = brandColor(
				hex,
				background
			)
		}
	}
	// The canvas is a neutral studio surface, so each piece of collateral's own paper reads against it.
	theme.colors.light.background = '#e7e5e0'
	theme.fonts = { ...theme.fonts, serif: kit.fonts.heading, sans: kit.fonts.body }
	return theme
}

export function getPageBrandId(editor: Editor, pageId: TLPageId = editor.getCurrentPageId()) {
	const brandId = editor.getPage(pageId)?.meta.brandId
	return typeof brandId === 'string' ? brandId : DEFAULT_BRAND_ID
}

export function setPageBrand(editor: Editor, brandId: string) {
	const page = editor.getCurrentPage()
	editor.updatePage({ id: page.id, meta: { ...page.meta, brandId } })
}

/** Keeps the editor's theme in step with the current page's brand. Returns a cleanup function. */
export function syncBrandTheme(editor: Editor) {
	return react('sync brand theme', () => {
		const kit = getBrandKit(getPageBrandId(editor))
		editor.updateThemes((themes) => ({ ...themes, brand: brandToTheme(kit) }))
		editor.setCurrentTheme('brand')
	})
}
