import { TLThemeFont } from 'tldraw'

export interface BrandKit {
	id: string
	name: string
	/** Hex colours. Each maps onto one slot of tldraw's colour palette, see `brandToTheme`. */
	colors: {
		primary: string
		secondary: string
		accent: string
		ink: string
		muted: string
		paper: string
	}
	/** `heading` replaces tldraw's serif font, `body` replaces sans. */
	fonts: {
		heading: TLThemeFont
		body: TLThemeFont
	}
	/** Sent to the image provider with every prompt, so generations stay on brand. */
	promptGuidance: string
}

// Fictional sample clients. Replace these with your clients' kits, or load them from your DAM.
// System font stacks need no `faces`; for a licensed brand font, add `faces` with its URLs.
export const BRAND_KITS: BrandKit[] = [
	{
		id: 'northwind',
		name: 'Northwind Foods',
		colors: {
			primary: '#1f6b3a',
			secondary: '#c8102e',
			accent: '#f2a900',
			ink: '#1b1b1b',
			muted: '#8a8577',
			paper: '#fbf7ef',
		},
		fonts: {
			heading: { fontFamily: "Georgia, 'Times New Roman', serif" },
			body: { fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif" },
		},
		promptGuidance: 'Warm natural light, rustic wood surfaces, fresh herbs, appetising close-ups.',
	},
	{
		id: 'lumen',
		name: 'Lumen Bank',
		colors: {
			primary: '#2346d8',
			secondary: '#0b1f4d',
			accent: '#19c3a6',
			ink: '#0b1324',
			muted: '#6b7590',
			paper: '#f5f7fc',
		},
		fonts: {
			heading: { fontFamily: "'Avenir Next', Avenir, 'Segoe UI', sans-serif" },
			body: { fontFamily: "'Segoe UI', Roboto, 'Helvetica Neue', sans-serif" },
		},
		promptGuidance: 'Clean, optimistic, generous whitespace, real people in everyday settings.',
	},
	{
		id: 'atelier',
		name: 'Atelier Nove',
		colors: {
			primary: '#111111',
			secondary: '#7a1e2c',
			accent: '#c9a96e',
			ink: '#111111',
			muted: '#9b9b9b',
			paper: '#ffffff',
		},
		fonts: {
			heading: { fontFamily: "Didot, 'Bodoni 72', 'Playfair Display', serif" },
			body: { fontFamily: "'Gill Sans', 'Gill Sans MT', Calibri, sans-serif" },
		},
		promptGuidance:
			'Editorial fashion photography, studio backdrop, ghost mannequin for product shots.',
	},
]

export const DEFAULT_BRAND_ID = BRAND_KITS[0].id

export function getBrandKit(id: string | undefined): BrandKit {
	return BRAND_KITS.find((kit) => kit.id === id) ?? BRAND_KITS[0]
}
