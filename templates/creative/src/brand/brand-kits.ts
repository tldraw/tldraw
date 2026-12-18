import { TLThemeFont } from 'tldraw'
import type { LayoutId } from '../collateral/layouts'
import type { BrandLook } from './brand-look'

export interface BrandColor {
	name: string
	hex: string
}

export interface BrandKit {
	id: string
	name: string
	tagline: string
	colors: {
		primary: BrandColor
		secondary: BrandColor
		accent: BrandColor
		ink: BrandColor
		paper: BrandColor
	}
	fonts: { heading: TLThemeFont; body: TLThemeFont }
	/** SVG path data for the logo mark, drawn in a 48×48 box. */
	mark: string
	look: BrandLook
	style: BrandStyle
}

/** How the brand's collateral is put together, beyond its colours and fonts. */
export interface BrandStyle {
	/** The layout new collateral starts with. */
	layout: LayoutId
	/** A filled button, or text underlined in a rule. */
	cta: 'button' | 'link'
	/** The shape inset photos are cut to. A gable's pitch is its rise over its half-width. */
	mask: { kind: 'rect' } | { kind: 'gable'; pitch: number }
}

/** `weight` is the range a variable font covers, or the single weight of a static one. */
function googleFont(family: string, url: string, weight: string, fallback: string): TLThemeFont {
	return {
		fontFamily: `'${family}', ${fallback}`,
		faces: [{ family, src: { url, format: 'woff2' }, weight, style: 'normal' }],
	}
}

const GSTATIC = 'https://fonts.gstatic.com/s'

export const BRAND_KITS: BrandKit[] = [
	{
		id: 'northwind',
		name: 'Northwind Foods',
		tagline: 'Good food, close to home',
		colors: {
			primary: { name: 'Forest', hex: '#1f4d3a' },
			secondary: { name: 'Sage', hex: '#8fae8b' },
			accent: { name: 'Saffron', hex: '#e9a23b' },
			ink: { name: 'Bark', hex: '#1d1a16' },
			paper: { name: 'Oat', hex: '#f6f1e7' },
		},
		fonts: {
			heading: googleFont(
				'Young Serif',
				`${GSTATIC}/youngserif/v2/3qTpojO2nS2VtkB3KtkQZ1t93kY6ah7E.woff2`,
				'400',
				'Georgia, serif'
			),
			body: googleFont(
				'Familjen Grotesk',
				`${GSTATIC}/familjengrotesk/v11/Qw3GZR9ZHiDnImG6-NEMQ41wby8WbHoEj7E49PA.woff2`,
				'400 700',
				'system-ui, sans-serif'
			),
		},
		mark: 'M24 4C13 4 6 13 6 24c0 9 6 16 14 19-3-8-2-18 4-26 1 9 6 17 14 21 3-3 4-8 4-14C42 13 35 4 24 4z',
		look: {
			name: 'Golden hour',
			description: 'Warm, rich and appetising.',
			warmth: 0.9,
			contrast: 1.08,
			saturation: 1.15,
		},
		style: { layout: 'panel', cta: 'button', mask: { kind: 'rect' } },
	},
	{
		id: 'lumen',
		name: 'Lumen Bank',
		tagline: 'Money, made clear',
		colors: {
			primary: { name: 'Midnight', hex: '#142a5c' },
			secondary: { name: 'Sky', hex: '#7fb2ff' },
			accent: { name: 'Signal', hex: '#ffd166' },
			ink: { name: 'Graphite', hex: '#121826' },
			paper: { name: 'Cloud', hex: '#f3f6fb' },
		},
		fonts: {
			heading: googleFont(
				'Funnel Display',
				`${GSTATIC}/funneldisplay/v3/B50WF7FGv37QNVWgE0ga--4Pbb6dDYs0gnHA.woff2`,
				'300 800',
				'system-ui, sans-serif'
			),
			body: googleFont(
				'Funnel Sans',
				`${GSTATIC}/funnelsans/v3/OpNIno8Dg9bX6Bsp3Wq69TpyfhjoyU7d.woff2`,
				'300 800',
				'system-ui, sans-serif'
			),
		},
		mark: 'M24 6a18 18 0 1 0 0 36 18 18 0 0 0 0-36zm0 7a11 11 0 1 1 0 22 11 11 0 0 1 0-22zm0 6a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
		look: {
			name: 'Clear day',
			description: 'Cool, crisp and calm, with midnight in the shadows.',
			warmth: -0.6,
			contrast: 1.1,
			saturation: 0.75,
			tint: { role: 'primary', amount: 0.18 },
		},
		style: { layout: 'panel', cta: 'button', mask: { kind: 'rect' } },
	},
	{
		id: 'atelier',
		name: 'Atelier Nove',
		tagline: 'Made slowly, worn often',
		colors: {
			primary: { name: 'Clay', hex: '#8a4b38' },
			secondary: { name: 'Stone', hex: '#c9bfb2' },
			accent: { name: 'Sand', hex: '#e9c9a3' },
			ink: { name: 'Espresso', hex: '#231a16' },
			paper: { name: 'Linen', hex: '#f4efe8' },
		},
		fonts: {
			heading: googleFont(
				'Bodoni Moda',
				`${GSTATIC}/bodonimoda/v28/aFTH7PxzY382XsXX63LUYL6GYFcan6NJrKp-VPj1KOxQVAS1Eg.woff2`,
				'400 900',
				'Didot, serif'
			),
			body: googleFont(
				'Jost',
				`${GSTATIC}/jost/v20/92zatBhPNqw73oTd4jQmfxI.woff2`,
				'100 900',
				'Futura, system-ui, sans-serif'
			),
		},
		mark: 'M8 40V8h5l22 24V8h5v32h-5L13 16v24H8z',
		look: {
			name: 'Faded film',
			description: 'Soft, warm and low in colour, with lifted shadows.',
			warmth: 0.45,
			contrast: 0.85,
			saturation: 0.55,
			tint: { role: 'ink', amount: 0.2 },
		},
		style: { layout: 'inset', cta: 'link', mask: { kind: 'rect' } },
	},
	{
		id: 'harbour',
		name: 'Harbour & Hale',
		tagline: 'Homes, well found',
		colors: {
			primary: { name: 'Harbour', hex: '#0f3b47' },
			secondary: { name: 'Sea glass', hex: '#9cc7c2' },
			accent: { name: 'Brass', hex: '#c8a45a' },
			ink: { name: 'Slate', hex: '#16232a' },
			paper: { name: 'Chalk', hex: '#f5f4f0' },
		},
		fonts: {
			heading: googleFont(
				'Libre Caslon Display',
				`${GSTATIC}/librecaslondisplay/v18/TuGOUUFxWphYQ6YI6q9Xp61FQzxDRKmzr1lWfxlPCz4c.woff2`,
				'400',
				'Georgia, serif'
			),
			body: googleFont(
				'Hanken Grotesk',
				`${GSTATIC}/hankengrotesk/v12/ieVn2YZDLWuGJpnzaiwFXS9tYtpd59CxCis4.woff2`,
				'100 900',
				'system-ui, sans-serif'
			),
		},
		mark: 'M24 5 4 21h5v20h12V29h6v12h12V21h5L24 5z',
		look: {
			name: 'Coastal light',
			description: 'Fresh and slightly cool, with harbour blue in the shadows.',
			warmth: -0.4,
			contrast: 1.06,
			saturation: 0.8,
			tint: { role: 'primary', amount: 0.18 },
		},
		style: { layout: 'inset', cta: 'link', mask: { kind: 'gable', pitch: 0.8 } },
	},
]

export const DEFAULT_BRAND_ID = 'harbour'

export function getBrandKit(id: string) {
	return BRAND_KITS.find((kit) => kit.id === id) ?? BRAND_KITS[0]
}

/** The brand's logo mark as an SVG data URL, in a given colour. */
export function getMarkUrl(kit: BrandKit, color: string) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="96" height="96"><path fill="${color}" fill-rule="evenodd" d="${kit.mark}"/></svg>`
	return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
