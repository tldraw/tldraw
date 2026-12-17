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
	logo: { x: number; y: number; size: number; color: BrandRole | 'white' }
}

/** Sizes are in pixels at export size. */
export const FORMATS: Format[] = [
	{
		id: 'social-square',
		label: 'Instagram post',
		channel: 'Social',
		w: 1080,
		h: 1080,
		photo: { x: 0, y: 0, w: 1080, h: 640 },
		panel: { x: 0, y: 640, w: 1080, h: 440, color: 'primary' },
		text: {
			headline: {
				x: 72,
				y: 684,
				w: 936,
				maxH: 220,
				size: 'xl',
				scale: 1.6,
				font: 'serif',
				color: 'white',
			},
			body: {
				x: 72,
				y: 900,
				w: 820,
				maxH: 96,
				size: 'm',
				scale: 1.35,
				font: 'sans',
				color: 'white',
			},
			cta: {
				x: 72,
				y: 1000,
				w: 700,
				maxH: 50,
				size: 'm',
				scale: 1.3,
				font: 'sans',
				color: 'accent',
			},
		},
		logo: { x: 64, y: 64, size: 88, color: 'white' },
	},
	{
		id: 'social-story',
		label: 'Story',
		channel: 'Social',
		w: 1080,
		h: 1920,
		photo: { x: 0, y: 0, w: 1080, h: 1920 },
		panel: { x: 0, y: 1220, w: 1080, h: 700, color: 'primary' },
		text: {
			headline: {
				x: 80,
				y: 1290,
				w: 920,
				maxH: 330,
				size: 'xl',
				scale: 2.1,
				font: 'serif',
				color: 'white',
			},
			body: {
				x: 80,
				y: 1640,
				w: 880,
				maxH: 120,
				size: 'm',
				scale: 1.35,
				font: 'sans',
				color: 'white',
			},
			cta: {
				x: 80,
				y: 1800,
				w: 700,
				maxH: 60,
				size: 'm',
				scale: 1.3,
				font: 'sans',
				color: 'accent',
			},
		},
		logo: { x: 80, y: 96, size: 112, color: 'white' },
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
				y: 132,
				w: 464,
				maxH: 230,
				size: 'xl',
				scale: 1.05,
				font: 'serif',
				color: 'white',
			},
			body: {
				x: 48,
				y: 380,
				w: 440,
				maxH: 96,
				size: 's',
				scale: 1.05,
				font: 'sans',
				color: 'white',
			},
			cta: {
				x: 48,
				y: 532,
				w: 440,
				maxH: 40,
				size: 's',
				scale: 1.15,
				font: 'sans',
				color: 'accent',
			},
		},
		logo: { x: 48, y: 48, size: 56, color: 'white' },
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
				y: 1220,
				w: 1080,
				maxH: 270,
				size: 'xl',
				scale: 2.2,
				font: 'serif',
				color: 'primary',
			},
			body: {
				x: 80,
				y: 1510,
				w: 820,
				maxH: 110,
				size: 'm',
				scale: 1.25,
				font: 'sans',
				color: 'ink',
			},
			cta: {
				x: 80,
				y: 1650,
				w: 700,
				maxH: 50,
				size: 'm',
				scale: 1.2,
				font: 'sans',
				color: 'accent',
			},
		},
		logo: { x: 1060, y: 1574, size: 100, color: 'primary' },
	},
]

export function getFormat(id: string | undefined) {
	return FORMATS.find((format) => format.id === id)
}
