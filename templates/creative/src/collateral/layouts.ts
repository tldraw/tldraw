import type { BrandKit } from '../brand/brand-kits'
import { CopyKey, MessageKey } from '../campaign/campaigns'
import { Format } from './formats'

export type BrandRole = 'primary' | 'secondary' | 'accent' | 'ink' | 'paper'

export interface Box {
	x: number
	y: number
	w: number
	h: number
}

export interface TextBlock {
	key: CopyKey
	font: 'serif' | 'sans'
	/** Font size in pixels at export size. */
	px: number
	lineHeight: number
	color: BrandRole
	/** Space above this block, when it isn't first in its stack. */
	gapBefore: number
	/** Narrower than the stack, for copy that shares its row with another stack. */
	w?: number
}

/**
 * Copy blocks laid out one under another, measured once their text exists. The stack sits at the
 * top, middle or bottom of its region, so longer copy grows away from the anchor.
 */
export interface Stack {
	x: number
	w: number
	top: number
	bottom: number
	anchor: 'top' | 'center' | 'bottom'
	align: 'start' | 'middle' | 'end'
	blocks: TextBlock[]
}

export type CtaStyle =
	| { kind: 'button'; fill: BrandRole; padX: number; padY: number }
	| { kind: 'link'; rule: BrandRole; thickness: number }

export interface LayoutPlan {
	background: BrandRole
	photo: Box & {
		mask: BrandKit['style']['mask']
		/** Darkens one end of the photo so a logo or copy over it stays legible. */
		scrim?: 'top' | 'bottom' | 'left'
	}
	/** Blocks of colour drawn over the photo, such as a card behind the copy. */
	blocks?: (Box & { color: BrandRole })[]
	logo: { x: number; y: number; size: number; color: BrandRole; align: 'start' | 'middle' }
	stacks: Stack[]
	cta: CtaStyle
}

export type LayoutId = 'panel' | 'split' | 'inset' | 'full-bleed' | 'card' | 'listing'

export interface Layout {
	id: LayoutId
	label: string
	description: string
	plan: (format: Format, kit: BrandKit) => LayoutPlan
	/** Offered only for campaigns that advertise a listing. */
	needsListing?: boolean
}

function safeArea(format: Format) {
	const { margin, covered } = format.guides
	return {
		margin,
		left: margin,
		right: format.w - margin,
		top: Math.max(margin, covered?.top ?? 0),
		bottom: format.h - Math.max(margin, covered?.bottom ?? 0),
	}
}

function shape(format: Format) {
	const ratio = format.h / format.w
	if (ratio > 1.3) return 'tall'
	if (ratio < 0.7) return 'wide'
	return 'square'
}

function ctaStyle(kit: BrandKit, format: Format, fill: BrandRole, rule: BrandRole): CtaStyle {
	const { text } = format.type
	if (kit.style.cta === 'link') {
		return { kind: 'link', rule, thickness: Math.max(2, Math.round(text * 0.065)) }
	}
	return { kind: 'button', fill, padX: Math.round(text * 0.9), padY: Math.round(text * 0.45) }
}

function typeBlocks(format: Format, displayScale: number, color: BrandRole, ctaColor: BrandRole) {
	const { display, text } = format.type
	return {
		headline: {
			key: 'headline',
			font: 'serif',
			px: Math.round(display * displayScale),
			lineHeight: 1.02,
			color,
			gapBefore: 0,
		},
		body: { key: 'body', font: 'sans', px: text, lineHeight: 1.2, color, gapBefore: text * 1.3 },
		cta: {
			key: 'cta',
			font: 'sans',
			px: text,
			lineHeight: 1.2,
			color: ctaColor,
			gapBefore: text * 2,
		},
	} satisfies Record<MessageKey, TextBlock>
}

/** A photo over a block of brand colour, with the copy reversed out of it. */
const panel: Layout = {
	id: 'panel',
	label: 'Panel',
	description: 'Full-bleed photo over a block of brand colour',
	plan(format, kit) {
		const { w, h } = format
		const { text } = format.type
		const safe = safeArea(format)
		const logoSize = Math.round(text * 1.4)
		const cta = ctaStyle(kit, format, 'accent', 'accent')
		const type = typeBlocks(format, 1, 'paper', kit.style.cta === 'button' ? 'primary' : 'paper')
		const logo = {
			x: safe.left,
			y: safe.top,
			size: logoSize,
			color: 'paper',
			align: 'start',
		} as const

		if (shape(format) === 'wide') {
			const split = Math.round(w * 0.5)
			return {
				background: 'primary',
				photo: { x: split, y: 0, w: w - split, h, mask: { kind: 'rect' } },
				logo,
				stacks: [
					{
						x: safe.left,
						w: split - safe.left - safe.margin,
						top: safe.top + logoSize + text,
						bottom: safe.bottom - text * 3,
						anchor: 'center',
						align: 'start',
						blocks: [type.headline, type.body],
					},
					{
						x: safe.left,
						w: split - safe.left - safe.margin,
						top: safe.top,
						bottom: safe.bottom,
						anchor: 'bottom',
						align: 'start',
						blocks: [type.cta],
					},
				],
				cta,
			}
		}

		if (shape(format) === 'tall') {
			const photoH = Math.round(h * 0.47)
			return {
				background: 'primary',
				photo: { x: 0, y: 0, w, h: photoH, mask: { kind: 'rect' }, scrim: 'top' },
				logo,
				stacks: [
					{
						x: safe.left,
						w: safe.right - safe.left,
						top: photoH + format.type.display * 0.5,
						bottom: safe.bottom,
						anchor: 'center',
						align: 'start',
						blocks: [type.headline, type.body, type.cta],
					},
				],
				cta,
			}
		}

		const photoH = Math.round(h * 0.58)
		const columns = safe.right - safe.left
		return {
			background: 'primary',
			photo: { x: 0, y: 0, w, h: photoH, mask: { kind: 'rect' }, scrim: 'top' },
			logo,
			stacks: [
				{
					x: safe.left,
					w: columns,
					top: photoH + text * 0.5,
					bottom: safe.bottom,
					anchor: 'bottom',
					align: 'start',
					blocks: [type.headline, { ...type.body, w: Math.round(columns * 0.58) }],
				},
				{
					x: safe.left,
					w: columns,
					top: photoH + text * 0.5,
					bottom: safe.bottom,
					anchor: 'bottom',
					align: 'end',
					blocks: [type.cta],
				},
			],
			cta,
		}
	},
}

/** The frame halved: the photo bleeds down one half, the copy sits on the brand's secondary colour. */
const split: Layout = {
	id: 'split',
	label: 'Split',
	description: 'Photo on one half, copy on a block of secondary colour',
	plan(format, kit) {
		const { w, h } = format
		const { text } = format.type
		const safe = safeArea(format)
		const logoSize = Math.round(text * 1.4)
		const cta = ctaStyle(kit, format, 'primary', 'primary')
		const type = typeBlocks(
			format,
			0.72,
			'primary',
			kit.style.cta === 'button' ? 'paper' : 'primary'
		)

		if (shape(format) === 'tall') {
			const photoH = Math.round(h * 0.5)
			const logoY = photoH + safe.margin
			return {
				background: 'secondary',
				photo: { x: 0, y: 0, w, h: photoH, mask: { kind: 'rect' } },
				logo: { x: safe.left, y: logoY, size: logoSize, color: 'primary', align: 'start' },
				stacks: [
					{
						x: safe.left,
						w: safe.right - safe.left,
						top: logoY + logoSize + text,
						bottom: safe.bottom,
						anchor: 'center',
						align: 'start',
						blocks: [type.headline, type.body, type.cta],
					},
				],
				cta,
			}
		}

		const half = Math.round(w / 2)
		const columnX = half + safe.margin
		const columnW = safe.right - columnX
		return {
			background: 'secondary',
			photo: { x: 0, y: 0, w: half, h, mask: { kind: 'rect' } },
			logo: { x: columnX, y: safe.top, size: logoSize, color: 'primary', align: 'start' },
			stacks: [
				{
					x: columnX,
					w: columnW,
					top: safe.top + logoSize + text,
					bottom: safe.bottom - text * 3,
					anchor: 'center',
					align: 'start',
					blocks: [type.headline, type.body],
				},
				{
					x: columnX,
					w: columnW,
					top: safe.top,
					bottom: safe.bottom,
					anchor: 'bottom',
					align: 'start',
					blocks: [type.cta],
				},
			],
			cta,
		}
	},
}

/** The photo set into a plain ground, cut to the brand's mask, beside or below the copy. */
const inset: Layout = {
	id: 'inset',
	label: 'Inset',
	description: 'Photo set into the brand ground, cut to its shape',
	plan(format, kit) {
		const { w, h } = format
		const { text } = format.type
		const safe = safeArea(format)
		const logoSize = Math.round(text * 1.4)
		const cta = ctaStyle(kit, format, 'primary', 'primary')
		const type = typeBlocks(
			format,
			0.78,
			'primary',
			kit.style.cta === 'button' ? 'paper' : 'primary'
		)
		const { mask } = kit.style

		if (shape(format) === 'tall') {
			const photoY = Math.round(h * 0.57)
			return {
				background: 'paper',
				// Runs off the bottom edge, where a story's own interface and a print bleed sit anyway.
				photo: { x: safe.left, y: photoY, w: safe.right - safe.left, h: h - photoY, mask },
				logo: { x: w / 2, y: safe.top, size: logoSize, color: 'primary', align: 'middle' },
				stacks: [
					{
						x: safe.left,
						w: safe.right - safe.left,
						top: safe.top + logoSize + text,
						bottom: photoY - text,
						anchor: 'center',
						align: 'middle',
						blocks: [type.headline, type.body, { ...type.cta, gapBefore: text * 1.6 }],
					},
				],
				cta,
			}
		}

		const wide = shape(format) === 'wide'
		const photoX = Math.round(w * (wide ? 0.55 : 0.51))
		const photoY = wide ? Math.round(safe.margin * 0.6) : safe.top
		const columnW = photoX - safe.left - Math.round(safe.margin * 0.6)
		return {
			background: 'paper',
			photo: {
				x: photoX,
				y: photoY,
				w: safe.right - photoX,
				h: (wide ? h : safe.bottom) - photoY,
				mask,
			},
			logo: { x: safe.left, y: safe.top, size: logoSize, color: 'primary', align: 'start' },
			stacks: [
				{
					x: safe.left,
					w: columnW,
					top: safe.top + logoSize + text,
					bottom: safe.bottom - text * 3,
					anchor: 'center',
					align: 'start',
					blocks: [type.headline, { ...type.body, gapBefore: text * 1.8 }],
				},
				{
					x: safe.left,
					w: columnW,
					top: safe.top,
					bottom: safe.bottom,
					anchor: 'bottom',
					align: 'start',
					blocks: [type.cta],
				},
			],
			cta,
		}
	},
}

/** The photo fills the frame, and the copy is reversed out of a scrim along its foot. */
const fullBleed: Layout = {
	id: 'full-bleed',
	label: 'Full bleed',
	description: 'Photo across the whole frame, copy over its foot',
	plan(format, kit) {
		const { w, h } = format
		const { text } = format.type
		const safe = safeArea(format)
		const logoSize = Math.round(text * 1.4)
		const cta = ctaStyle(kit, format, 'accent', 'accent')
		const type = typeBlocks(format, 0.9, 'paper', kit.style.cta === 'button' ? 'primary' : 'paper')
		const wide = shape(format) === 'wide'
		return {
			background: 'primary',
			photo: { x: 0, y: 0, w, h, mask: { kind: 'rect' }, scrim: wide ? 'left' : 'bottom' },
			logo: { x: safe.left, y: safe.top, size: logoSize, color: 'paper', align: 'start' },
			stacks: [
				{
					x: safe.left,
					w: wide ? Math.round((safe.right - safe.left) * 0.6) : safe.right - safe.left,
					top: safe.top + logoSize + text,
					bottom: safe.bottom,
					anchor: 'bottom',
					align: 'start',
					blocks: [type.headline, type.body, { ...type.cta, gapBefore: text * 1.4 }],
				},
			],
			cta,
		}
	},
}

/** The photo fills the frame, and the copy sits centred on a card of the brand's paper colour. */
const card: Layout = {
	id: 'card',
	label: 'Card',
	description: 'Photo across the whole frame, copy centred on a card',
	plan(format, kit) {
		const { w, h } = format
		const { text } = format.type
		const safe = safeArea(format)
		const logoSize = Math.round(text * 1.4)
		const cta = ctaStyle(kit, format, 'primary', 'primary')
		const type = typeBlocks(
			format,
			0.7,
			'primary',
			kit.style.cta === 'button' ? 'paper' : 'primary'
		)
		const cardBox = cardFor(format, safe)
		const pad = Math.round(text * 1.6)
		return {
			background: 'primary',
			photo: { x: 0, y: 0, w, h, mask: { kind: 'rect' } },
			blocks: [{ ...cardBox, color: 'paper' }],
			logo: {
				x: cardBox.x + cardBox.w / 2,
				y: cardBox.y + pad,
				size: logoSize,
				color: 'primary',
				align: 'middle',
			},
			stacks: [
				{
					x: cardBox.x + pad,
					w: cardBox.w - pad * 2,
					top: cardBox.y + pad + logoSize + text,
					bottom: cardBox.y + cardBox.h - pad,
					anchor: 'center',
					align: 'middle',
					blocks: [type.headline, type.body, { ...type.cta, gapBefore: text * 1.4 }],
				},
			],
			cta,
		}
	},
}

function cardFor(format: Format, safe: ReturnType<typeof safeArea>): Box {
	const { w, h } = format
	const kind = shape(format)
	if (kind === 'wide') {
		return { x: safe.left, y: safe.top, w: Math.round(w * 0.5), h: safe.bottom - safe.top }
	}
	const cardW = Math.round(w * (kind === 'tall' ? 0.8 : 0.72))
	const cardH = Math.round(Math.min(safe.bottom - safe.top, h * (kind === 'tall' ? 0.46 : 0.66)))
	return {
		x: Math.round((w - cardW) / 2),
		y: Math.round((safe.top + safe.bottom - cardH) / 2),
		w: cardW,
		h: cardH,
	}
}

/** A property listing: the photo over the price, address and facts, with a viewing CTA. */
const listing: Layout = {
	id: 'listing',
	label: 'Listing',
	description: 'Photo over the price, address and key facts',
	needsListing: true,
	plan(format, kit) {
		const { w, h } = format
		const { display, text } = format.type
		const safe = safeArea(format)
		const logoSize = Math.round(text * 1.4)
		const cta = ctaStyle(kit, format, 'primary', 'primary')
		const ctaBlock: TextBlock = {
			key: 'cta',
			font: 'sans',
			px: text,
			lineHeight: 1.2,
			color: kit.style.cta === 'button' ? 'paper' : 'primary',
			gapBefore: text * 1.6,
		}
		const blocks: TextBlock[] = [
			{
				key: 'price',
				font: 'serif',
				px: Math.round(display * 0.62),
				lineHeight: 1,
				color: 'primary',
				gapBefore: 0,
			},
			{
				key: 'address',
				font: 'sans',
				px: text,
				lineHeight: 1.2,
				color: 'primary',
				gapBefore: text * 0.5,
			},
			{
				key: 'facts',
				font: 'sans',
				px: Math.round(text * 0.85),
				lineHeight: 1.2,
				color: 'primary',
				gapBefore: text * 0.35,
			},
			ctaBlock,
		]

		if (shape(format) === 'wide') {
			const photoW = Math.round(w * 0.55)
			const x = photoW + safe.margin
			return {
				background: 'paper',
				photo: { x: 0, y: 0, w: photoW, h, mask: { kind: 'rect' } },
				logo: { x, y: safe.top, size: logoSize, color: 'primary', align: 'start' },
				stacks: [
					{
						x,
						w: safe.right - x,
						top: safe.top + logoSize + text,
						bottom: safe.bottom,
						anchor: 'center',
						align: 'start',
						blocks,
					},
				],
				cta,
			}
		}

		const photoH = Math.round(h * (shape(format) === 'tall' ? 0.55 : 0.48))
		return {
			background: 'paper',
			photo: { x: 0, y: 0, w, h: photoH, mask: { kind: 'rect' } },
			logo: { x: safe.left, y: photoH + text, size: logoSize, color: 'primary', align: 'start' },
			stacks: [
				{
					x: safe.left,
					w: safe.right - safe.left,
					top: photoH + text * 2 + logoSize,
					bottom: safe.bottom,
					anchor: 'center',
					align: 'start',
					blocks,
				},
			],
			cta,
		}
	},
}

export const LAYOUTS: Layout[] = [panel, split, inset, fullBleed, card, listing]

export function getLayout(id: unknown) {
	return LAYOUTS.find((layout) => layout.id === id)
}
