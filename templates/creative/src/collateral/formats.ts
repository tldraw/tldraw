import { TLDefaultSizeStyle } from 'tldraw'
import { CopyKey } from '../campaign/campaigns'

type BrandRole = 'primary' | 'secondary' | 'accent' | 'ink' | 'paper'

interface Box {
	x: number
	y: number
	w: number
	h: number
}

export interface TextSlot {
	x: number
	y: number
	w: number
	/** Copy that wraps taller than this overflows its slot. */
	maxH: number
	size: TLDefaultSizeStyle
	scale: number
	font: 'serif' | 'sans'
	color: BrandRole | 'white'
	/** Draws the copy on a block of this colour that resizes to fit it, like a button. */
	button?: { color: BrandRole; padX: number; padY: number }
}

/** What the guides overlay draws over a frame, in pixels at export size. */
export interface FormatGuides {
	/** The inset that copy and the logo keep to. */
	margin: number
	/** Bands that the platform's own interface covers, measured in from each edge. */
	covered?: { top?: number; bottom?: number }
	/** The aspect ratio (width / height) of the centred crop the platform shows as a thumbnail. */
	thumbnail?: number
	/** Print bleed outside the trim, and the inset inside it that a guillotine won't reach. */
	print?: { bleed: number; safe: number }
}

export interface Format {
	id: string
	label: string
	channel: string
	w: number
	h: number
	background?: BrandRole
	photo: Box
	panel?: Box & { color: BrandRole }
	text: Record<CopyKey, TextSlot>
	logo: {
		x: number
		y: number
		size: number
		color: BrandRole | 'white'
		/** A block behind the mark, so it reads over any photo. */
		tile?: { color: BrandRole; pad: number }
	}
	guides: FormatGuides
}

/** Sizes are in pixels at export size. */
export const FORMATS: Format[] = [
	{
		id: 'social-square',
		label: 'Instagram post',
		channel: 'Social',
		w: 1080,
		h: 1080,
		photo: { x: 0, y: 0, w: 1080, h: 580 },
		panel: { x: 0, y: 580, w: 1080, h: 500, color: 'primary' },
		text: {
			headline: {
				x: 72,
				y: 636,
				w: 936,
				maxH: 190,
				size: 'xl',
				scale: 1.5,
				font: 'serif',
				color: 'white',
			},
			body: {
				x: 72,
				y: 836,
				w: 820,
				maxH: 90,
				size: 'm',
				scale: 1.3,
				font: 'sans',
				color: 'white',
			},
			cta: {
				x: 72,
				y: 948,
				w: 700,
				maxH: 80,
				size: 'm',
				scale: 1.25,
				font: 'sans',
				color: 'primary',
				button: { color: 'accent', padX: 32, padY: 16 },
			},
		},
		logo: { x: 0, y: 0, size: 80, color: 'white', tile: { color: 'primary', pad: 40 } },
		guides: { margin: 72, thumbnail: 3 / 4 },
	},
	{
		id: 'social-story',
		label: 'Story',
		channel: 'Social',
		w: 1080,
		h: 1920,
		photo: { x: 0, y: 0, w: 1080, h: 1920 },
		panel: { x: 0, y: 1180, w: 1080, h: 740, color: 'primary' },
		text: {
			headline: {
				x: 80,
				y: 1250,
				w: 920,
				maxH: 300,
				size: 'xl',
				scale: 1.8,
				font: 'serif',
				color: 'white',
			},
			body: {
				x: 80,
				y: 1580,
				w: 900,
				maxH: 140,
				size: 'm',
				scale: 1.6,
				font: 'sans',
				color: 'white',
			},
			cta: {
				x: 80,
				y: 1740,
				w: 800,
				maxH: 100,
				size: 'm',
				scale: 1.6,
				font: 'sans',
				color: 'primary',
				button: { color: 'accent', padX: 40, padY: 22 },
			},
		},
		logo: { x: 0, y: 0, size: 104, color: 'white', tile: { color: 'primary', pad: 52 } },
		// Meta asks for roughly the top and bottom 14% to stay clear of text.
		guides: { margin: 80, covered: { top: 250, bottom: 250 } },
	},
	{
		id: 'web-banner',
		label: 'Web banner',
		channel: 'Display',
		w: 1200,
		h: 628,
		photo: { x: 560, y: 0, w: 640, h: 628 },
		panel: { x: 0, y: 0, w: 560, h: 628, color: 'primary' },
		text: {
			headline: {
				x: 48,
				y: 128,
				w: 464,
				maxH: 240,
				size: 'xl',
				scale: 1.15,
				font: 'serif',
				color: 'white',
			},
			body: {
				x: 48,
				y: 384,
				w: 460,
				maxH: 96,
				size: 'm',
				scale: 0.95,
				font: 'sans',
				color: 'white',
			},
			cta: {
				x: 48,
				y: 500,
				w: 460,
				maxH: 64,
				size: 'm',
				scale: 0.9,
				font: 'sans',
				color: 'primary',
				button: { color: 'accent', padX: 26, padY: 14 },
			},
		},
		logo: { x: 48, y: 48, size: 56, color: 'white' },
		guides: { margin: 48 },
	},
	{
		id: 'poster-a4',
		label: 'A4 poster',
		channel: 'Print',
		w: 1240,
		h: 1754,
		background: 'paper',
		photo: { x: 80, y: 80, w: 1080, h: 1080 },
		text: {
			headline: {
				x: 80,
				y: 1216,
				w: 1080,
				maxH: 270,
				size: 'xl',
				scale: 2.2,
				font: 'serif',
				color: 'primary',
			},
			body: {
				x: 80,
				y: 1500,
				w: 820,
				maxH: 100,
				size: 'm',
				scale: 1.25,
				font: 'sans',
				color: 'ink',
			},
			cta: {
				x: 80,
				y: 1610,
				w: 800,
				maxH: 80,
				size: 'm',
				scale: 1.2,
				font: 'sans',
				color: 'paper',
				button: { color: 'primary', padX: 32, padY: 18 },
			},
		},
		logo: { x: 1060, y: 1594, size: 100, color: 'primary' },
		// 1240px across A4's 210mm is 5.9px/mm: 3mm bleed, 5mm safe.
		guides: { margin: 80, print: { bleed: 18, safe: 30 } },
	},
]

export function getFormat(id: string | undefined) {
	return FORMATS.find((format) => format.id === id)
}
