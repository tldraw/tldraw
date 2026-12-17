import {
	AssetRecordType,
	Editor,
	TLDefaultColorStyle,
	TLFrameShape,
	TLShape,
	TLShapeId,
	createShapeId,
	toRichText,
} from 'tldraw'
import { BrandKit, getBrandKit, getMarkUrl } from '../brand/brand-kits'
import { BRAND_SLOTS } from '../brand/brand-theme'
import { Campaign, CopyKey, LOCALES, Locale, getCampaign } from '../campaign/campaigns'
import { Photo, coverCrop, ensurePhotoAsset, getPhoto } from '../library/photos'
import { Format, getFormat } from './formats'

export interface CollateralMeta {
	kind: 'collateral'
	campaignId: string
	formatId: string
	locale: Locale
	photoId: string
}

const GAP = 160

export function isCollateral(shape: TLShape | undefined): shape is TLFrameShape {
	return shape?.type === 'frame' && shape.meta.kind === 'collateral'
}

export function getCollateralMeta(shape: TLFrameShape) {
	return shape.meta as unknown as CollateralMeta
}

function slotColor(role: keyof typeof BRAND_SLOTS | 'white'): TLDefaultColorStyle {
	return role === 'white' ? 'white' : BRAND_SLOTS[role]
}

function roleHex(kit: BrandKit, role: keyof typeof BRAND_SLOTS | 'white') {
	return role === 'white' ? '#ffffff' : kit.colors[role].hex
}

function ensureMarkAsset(editor: Editor, kit: BrandKit, hex: string) {
	const id = AssetRecordType.createId(`mark-${kit.id}-${hex.slice(1)}`)
	if (!editor.getAsset(id)) {
		editor.createAssets([
			{
				id,
				typeName: 'asset',
				type: 'image',
				props: {
					name: `${kit.name} logo`,
					src: getMarkUrl(kit, hex),
					w: 96,
					h: 96,
					mimeType: 'image/svg+xml',
					isAnimated: false,
				},
				meta: {},
			},
		])
	}
	return id
}

export function collateralName(campaign: Campaign, format: Format, locale: Locale) {
	return `${campaign.name} · ${format.label} · ${LOCALES[locale].short}`
}

/** The centre-left point to the right of everything on the page, top-aligned with it. */
export function nextFreeSpot(editor: Editor) {
	const bounds = editor.getCurrentPageBounds()
	if (!bounds) return { x: 0, y: 0 }
	return { x: bounds.maxX + GAP, y: bounds.minY }
}

/** Builds a piece of collateral from a format's layout, as ordinary shapes inside a frame. */
export function createCollateral(
	editor: Editor,
	opts: {
		campaign: Campaign
		format: Format
		locale: Locale
		photo: Photo
		at?: { x: number; y: number }
	}
) {
	const { campaign, format, locale, photo } = opts
	const kit = getBrandKit(campaign.brandId)
	const at = opts.at ?? nextFreeSpot(editor)
	const frameId = createShapeId()
	const copy = campaign.copy[locale]
	const meta: CollateralMeta = {
		kind: 'collateral',
		campaignId: campaign.id,
		formatId: format.id,
		locale,
		photoId: photo.id,
	}

	editor.run(() => {
		editor.createShape<TLFrameShape>({
			id: frameId,
			type: 'frame',
			// Without a parent, tldraw puts a new shape inside any frame under it.
			parentId: editor.getCurrentPageId(),
			x: at.x,
			y: at.y,
			props: { w: format.w, h: format.h, name: collateralName(campaign, format, locale) },
			meta: { ...meta },
		})

		const block = (
			box: { x: number; y: number; w: number; h: number },
			color: TLDefaultColorStyle
		) =>
			editor.createShape({
				type: 'geo',
				parentId: frameId,
				x: box.x,
				y: box.y,
				props: { geo: 'rectangle', w: box.w, h: box.h, color, fill: 'fill', dash: 'solid' },
			})

		if (format.background) {
			block({ x: 0, y: 0, w: format.w, h: format.h }, slotColor(format.background))
		}

		editor.createShape({
			type: 'image',
			parentId: frameId,
			x: format.photo.x,
			y: format.photo.y,
			props: {
				assetId: ensurePhotoAsset(editor, photo),
				w: format.photo.w,
				h: format.photo.h,
				crop: coverCrop(photo, format.photo.w, format.photo.h),
			},
			meta: { role: 'photo', photoId: photo.id },
		})

		if (format.panel) block(format.panel, slotColor(format.panel.color))

		for (const key of Object.keys(format.text) as CopyKey[]) {
			const slot = format.text[key]
			const { button } = slot
			if (button) {
				// Sized by fitButtons once its text exists.
				editor.createShape({
					type: 'geo',
					parentId: frameId,
					x: slot.x,
					y: slot.y,
					props: {
						geo: 'rectangle',
						w: 1,
						h: 1,
						color: slotColor(button.color),
						fill: 'fill',
						dash: 'solid',
					},
					meta: { buttonFor: key, padX: button.padX, padY: button.padY },
				})
			}
			editor.createShape({
				type: 'text',
				parentId: frameId,
				x: slot.x + (button?.padX ?? 0),
				y: slot.y + (button?.padY ?? 0),
				props: {
					richText: toRichText(key === 'cta' ? `${copy.cta} →` : copy[key]),
					// A text shape's width is measured before its scale is applied.
					w: slot.w / slot.scale,
					// Button copy is one line, sized to its text, so a long label overflows sideways.
					autoSize: Boolean(button),
					size: slot.size,
					scale: slot.scale,
					font: slot.font,
					color: slotColor(slot.color),
					textAlign: 'start',
				},
				meta: button
					? { copyKey: key, maxW: slot.w - button.padX * 2 }
					: { copyKey: key, maxH: slot.maxH },
			})
		}
		fitButtons(editor, frameId)

		const { logo } = format
		const pad = logo.tile?.pad ?? 0
		if (logo.tile) {
			const side = logo.size + pad * 2
			block({ x: logo.x, y: logo.y, w: side, h: side }, slotColor(logo.tile.color))
		}
		editor.createShape({
			type: 'image',
			parentId: frameId,
			x: logo.x + pad,
			y: logo.y + pad,
			props: {
				assetId: ensureMarkAsset(editor, kit, roleHex(kit, logo.color)),
				w: logo.size,
				h: logo.size,
			},
			meta: { role: 'logo' },
		})
	})

	return frameId
}

function copyText(campaign: Campaign, locale: Locale, key: CopyKey) {
	const text = campaign.copy[locale][key]
	return key === 'cta' ? `${text} →` : text
}

/**
 * Duplicates a piece of collateral once per locale, below the original, and swaps in each locale's
 * copy. Duplicating rather than rebuilding keeps any edits made to the original.
 */
export function createLocaleVariants(editor: Editor, sourceId: TLShapeId, locales: Locale[]) {
	const source = editor.getShape(sourceId)
	if (!isCollateral(source)) return []
	const meta = getCollateralMeta(source)
	const campaign = getCampaign(meta.campaignId)
	const format = getFormat(meta.formatId)
	if (!campaign || !format) return []

	const created: TLShapeId[] = []
	editor.run(() => {
		locales.forEach((locale, i) => {
			const before = new Set(editor.getCurrentPageShapeIds())
			editor.duplicateShapes([sourceId], { x: 0, y: (source.props.h + GAP) * (i + 1) })
			const frame = editor
				.getCurrentPageShapes()
				.find((shape) => !before.has(shape.id) && isCollateral(shape)) as TLFrameShape | undefined
			if (!frame) return
			// A variant starts its own review, so it doesn't inherit the original's status.
			const { review: _review, ...frameMeta } = frame.meta
			editor.updateShape<TLFrameShape>({
				id: frame.id,
				type: 'frame',
				props: { name: collateralName(campaign, format, locale) },
				meta: { ...frameMeta, locale },
			})
			for (const childId of editor.getSortedChildIdsForParent(frame.id)) {
				const child = editor.getShape(childId)
				const key = child?.meta.copyKey as CopyKey | undefined
				if (child?.type !== 'text' || !key) continue
				editor.updateShape({
					id: child.id,
					type: 'text',
					props: { richText: toRichText(copyText(campaign, locale, key)) },
				})
			}
			fitButtons(editor, frame.id)
			created.push(frame.id)
		})
	})
	return created
}

/** Copy keys whose text wraps taller than its slot allows, such as longer German headlines. */
export function getOverflows(editor: Editor, frame: TLFrameShape): CopyKey[] {
	const overflows: CopyKey[] = []
	for (const childId of editor.getSortedChildIdsForParent(frame.id)) {
		const child = editor.getShape(childId)
		const key = child?.meta.copyKey as CopyKey | undefined
		const bounds = child && editor.getShapePageBounds(child)
		if (!key || !bounds) continue
		const { maxH, maxW } = child.meta
		const tooTall = typeof maxH === 'number' && bounds.h > maxH
		const tooWide = typeof maxW === 'number' && bounds.w > maxW
		if (tooTall || tooWide) overflows.push(key)
	}
	return overflows
}

/** Sets one copy field's text on a piece of collateral. */
export function setCopy(editor: Editor, frame: TLFrameShape, key: CopyKey, text: string) {
	for (const childId of editor.getSortedChildIdsForParent(frame.id)) {
		const child = editor.getShape(childId)
		if (child?.type === 'text' && child.meta.copyKey === key) {
			editor.updateShape({ id: child.id, type: 'text', props: { richText: toRichText(text) } })
		}
	}
	fitButtons(editor, frame.id)
}

/** Resizes each button block in a piece of collateral to the text on it. */
export function fitButtons(editor: Editor, frameId: TLShapeId) {
	const children = editor.getSortedChildIdsForParent(frameId).map((id) => editor.getShape(id))
	for (const button of children) {
		if (button?.type !== 'geo' || typeof button.meta.buttonFor !== 'string') continue
		const { padX, padY } = button.meta as { padX: number; padY: number }
		const label = children.find(
			(child) => child?.type === 'text' && child.meta.copyKey === button.meta.buttonFor
		)
		const bounds = label && editor.getShapePageBounds(label)
		if (!label || !bounds) continue
		editor.updateShape({
			id: button.id,
			type: 'geo',
			x: label.x - padX,
			y: label.y - padY,
			props: { w: bounds.w + padX * 2, h: bounds.h + padY * 2 },
		})
	}
}

export function getCollateralPhoto(frame: TLFrameShape) {
	return getPhoto(getCollateralMeta(frame).photoId)
}

/** Keeps button blocks fitted when their text is edited directly on the canvas. */
export function registerButtonFit(editor: Editor) {
	return editor.sideEffects.registerAfterChangeHandler('shape', (prev, next) => {
		if (next.type !== 'text' || !next.meta.copyKey || prev === next) return
		const parent = editor.getShape(next.parentId as TLShapeId)
		if (isCollateral(parent)) fitButtons(editor, parent.id)
	})
}
