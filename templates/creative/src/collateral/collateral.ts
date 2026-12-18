import {
	AssetRecordType,
	Editor,
	TLDefaultColorStyle,
	TLFrameShape,
	TLRichText,
	TLShape,
	TLShapeId,
	TLTextShape,
	createShapeId,
	toRichText,
} from 'tldraw'
import { BrandKit, getBrandKit, getMarkUrl } from '../brand/brand-kits'
import { BRAND_SLOTS } from '../brand/brand-theme'
import { Campaign, CopyKey, LOCALES, Locale, getCampaign } from '../campaign/campaigns'
import { Photo, coverCrop, ensurePhotoAsset, getPhoto } from '../library/photos'
import { Format, getFormat } from './formats'
import { Box, BrandRole, LayoutId, LayoutPlan, getLayout } from './layouts'

export interface CollateralMeta {
	kind: 'collateral'
	campaignId: string
	formatId: string
	layoutId: LayoutId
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

function slotColor(role: BrandRole): TLDefaultColorStyle {
	return BRAND_SLOTS[role]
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

/** Builds a piece of collateral from a layout, as ordinary shapes inside a frame. */
export function createCollateral(
	editor: Editor,
	opts: {
		campaign: Campaign
		format: Format
		locale: Locale
		photo: Photo
		layoutId?: LayoutId
		at?: { x: number; y: number }
	}
) {
	const { campaign, format, locale, photo } = opts
	const kit = getBrandKit(campaign.brandId)
	const at = opts.at ?? nextFreeSpot(editor)
	const frameId = createShapeId()
	const meta: CollateralMeta = {
		kind: 'collateral',
		campaignId: campaign.id,
		formatId: format.id,
		layoutId: opts.layoutId ?? kit.style.layout,
		locale,
		photoId: photo.id,
	}
	const copy = Object.fromEntries(
		COPY_KEYS.map((key) => [key, toRichText(copyText(campaign, locale, key))])
	) as Record<CopyKey, TLRichText>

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
		buildContents(editor, frameId, copy)
	})

	return frameId
}

export const COPY_KEYS: CopyKey[] = ['headline', 'body', 'price', 'address', 'facts', 'cta']

/** Text size 'm' is 1.5 times the theme's 16px, so a text shape's scale sets its size from there. */
const M_SIZE_PX = 24

const TEXT_ALIGN = { start: 'start', middle: 'middle', end: 'end' } as const

function getPlan(frame: TLFrameShape) {
	const meta = getCollateralMeta(frame)
	const campaign = getCampaign(meta.campaignId)
	const format = getFormat(meta.formatId)
	if (!campaign || !format) return undefined
	const kit = getBrandKit(campaign.brandId)
	const layout = getLayout(meta.layoutId) ?? getLayout(kit.style.layout)
	return layout && { kit, format, plan: layout.plan(format, kit) }
}

function buildContents(editor: Editor, frameId: TLShapeId, copy: Record<CopyKey, TLRichText>) {
	const frame = editor.getShape(frameId)
	if (!isCollateral(frame)) return
	const resolved = getPlan(frame)
	const photo = getCollateralPhoto(frame)
	if (!resolved || !photo) return
	const { kit, format, plan } = resolved

	const block = (box: Box, color: TLDefaultColorStyle, meta: Record<string, string> = {}) =>
		editor.createShape({
			type: 'geo',
			parentId: frameId,
			x: box.x,
			y: box.y,
			props: {
				geo: 'rectangle',
				w: box.w,
				h: box.h,
				color,
				fill: 'fill',
				dash: 'solid',
				size: 's',
			},
			meta,
		})

	block({ x: 0, y: 0, w: format.w, h: format.h }, slotColor(plan.background))

	const { mask, scrim, ...photoBox } = plan.photo
	editor.createShape({
		type: 'image',
		parentId: frameId,
		x: photoBox.x,
		y: photoBox.y,
		props: {
			assetId: ensurePhotoAsset(editor, photo),
			w: photoBox.w,
			h: photoBox.h,
			crop: coverCrop(photo, photoBox.w, photoBox.h),
		},
		meta: { role: 'photo', photoId: photo.id, mask: mask.kind, scrim: scrim ?? 'none' },
	})

	for (const { color, ...box } of plan.blocks ?? []) block(box, slotColor(color))

	const { cta } = plan
	// Created before the copy, so a button sits behind its label. Sized by arrange.
	block({ x: 0, y: 0, w: 1, h: 1 }, slotColor(cta.kind === 'button' ? cta.fill : cta.rule), {
		ctaDecoration: cta.kind,
	})

	for (const stack of plan.stacks) {
		for (const text of stack.blocks) {
			const scale = text.px / M_SIZE_PX
			editor.createShape({
				type: 'text',
				parentId: frameId,
				props: {
					richText: copy[text.key],
					w: (text.w ?? stack.w) / scale,
					// A call to action is one line, sized to its text, so a long one overflows sideways.
					autoSize: text.key === 'cta',
					size: 'm',
					scale,
					font: text.font,
					color: slotColor(text.color),
					textAlign: TEXT_ALIGN[stack.align],
				},
				meta: { copyKey: text.key, lineHeight: text.lineHeight },
			})
		}
	}

	createLockup(editor, frameId, kit, plan.logo)
	arrange(editor, frameId)
}
/** The brand mark with the brand's name set beside it in the heading font. */
function createLockup(editor: Editor, frameId: TLShapeId, kit: BrandKit, logo: LayoutPlan['logo']) {
	const size = logo.size
	const wordmarkId = createShapeId()
	const scale = size / M_SIZE_PX
	editor.createShape({
		id: wordmarkId,
		type: 'text',
		parentId: frameId,
		props: {
			richText: toRichText(kit.name),
			autoSize: true,
			size: 'm',
			scale,
			font: 'serif',
			color: slotColor(logo.color),
		},
		meta: { role: 'wordmark', lineHeight: 1 },
	})
	const wordmark = editor.getShapePageBounds(wordmarkId)
	if (!wordmark) return
	const gap = Math.round(size * 0.3)
	const width = size + gap + wordmark.w
	const x = logo.align === 'middle' ? logo.x - width / 2 : logo.x
	editor.updateShape({
		id: wordmarkId,
		type: 'text',
		x: x + size + gap,
		y: logo.y + (size - wordmark.h) / 2,
	})
	editor.createShape({
		type: 'image',
		parentId: frameId,
		x,
		y: logo.y,
		props: {
			assetId: ensureMarkAsset(editor, kit, kit.colors[logo.color].hex),
			w: size,
			h: size,
		},
		meta: { role: 'logo' },
	})
}

function copyText(campaign: Campaign, locale: Locale, key: CopyKey) {
	const text = campaign.copy[locale][key] ?? ''
	return key === 'cta' ? `${text} →` : text
}

function childShapes(editor: Editor, frameId: TLShapeId) {
	return editor
		.getSortedChildIdsForParent(frameId)
		.map((id) => editor.getShape(id))
		.filter((shape): shape is TLShape => Boolean(shape))
}

function findCopyShape(editor: Editor, frameId: TLShapeId, key: CopyKey) {
	return childShapes(editor, frameId).find(
		(child) => child.type === 'text' && child.meta.copyKey === key
	)
}

/** The copy fields a piece of collateral shows, which depends on its layout. */
export function getCopyKeys(editor: Editor, frameId: TLShapeId) {
	return COPY_KEYS.filter((key) => findCopyShape(editor, frameId, key))
}

/** Space a call to action's decoration adds around its label. Other copy has none. */
function ctaPadding(cta: LayoutPlan['cta'], px: number | undefined) {
	if (px === undefined) return { x: 0, top: 0, bottom: 0, ruleGap: 0 }
	if (cta.kind === 'button') return { x: cta.padX, top: cta.padY, bottom: cta.padY, ruleGap: 0 }
	const ruleGap = Math.round(px * 0.12)
	return { x: 0, top: 0, bottom: ruleGap + cta.thickness, ruleGap }
}

interface Arrangement {
	moves: { id: TLShapeId; x: number; y: number }[]
	decoration?: { id: TLShapeId } & Box
	overflows: CopyKey[]
}

/**
 * Where each piece of copy goes once measured: every stack in the plan is laid out from its
 * anchor, and any block that ends up outside its stack's region overflows.
 */
function computeArrangement(editor: Editor, frame: TLFrameShape): Arrangement | undefined {
	const resolved = getPlan(frame)
	if (!resolved) return undefined
	const { plan } = resolved
	const children = childShapes(editor, frame.id)
	const decorationShape = children.find((child) => child.meta.ctaDecoration)
	const result: Arrangement = { moves: [], overflows: [] }

	for (const stack of plan.stacks) {
		const items = stack.blocks.flatMap((block) => {
			const shape = children.find(
				(child) => child.type === 'text' && child.meta.copyKey === block.key
			)
			const bounds = shape && editor.getShapePageBounds(shape)
			if (!shape || !bounds) return []
			const pad = ctaPadding(plan.cta, block.key === 'cta' ? block.px : undefined)
			const oneLine = shape.type === 'text' && (shape as TLTextShape).props.autoSize
			return [
				{
					block,
					shape,
					oneLine,
					label: bounds,
					pad,
					w: bounds.w + pad.x * 2,
					h: bounds.h + pad.top + pad.bottom,
				},
			]
		})
		const total = items.reduce(
			(sum, item, i) => sum + item.h + (i > 0 ? item.block.gapBefore : 0),
			0
		)
		const offsets = {
			top: stack.top,
			center: (stack.top + stack.bottom - total) / 2,
			bottom: stack.bottom - total,
		}
		let y = offsets[stack.anchor]

		items.forEach((item, i) => {
			if (i > 0) y += item.block.gapBefore
			const slack = stack.w - item.w
			const x = stack.x + { start: 0, middle: slack / 2, end: slack }[stack.align]
			// Wrapping copy fills the stack's width and aligns its own lines, so only one-line copy moves.
			const labelX = item.oneLine ? x + item.pad.x : stack.x
			result.moves.push({ id: item.shape.id, x: labelX, y: y + item.pad.top })
			if (item.block.key === 'cta' && decorationShape) {
				const { cta } = plan
				const button = { x, y, w: item.w, h: item.h }
				const rule = {
					x: labelX,
					y: y + item.label.h + item.pad.ruleGap,
					w: item.label.w,
					h: item.pad.bottom - item.pad.ruleGap,
				}
				result.decoration = { id: decorationShape.id, ...(cta.kind === 'button' ? button : rule) }
			}
			const outside =
				y < stack.top - 0.5 || y + item.h > stack.bottom + 0.5 || item.w > stack.w + 0.5
			if (outside) result.overflows.push(item.block.key)
			y += item.h
		})
	}
	return result
}

/** Headline sizes tried, as fractions of the layout's, until its stack fits. */
const FIT_STEPS = [1, 0.92, 0.85, 0.78, 0.72, 0.66, 0.6]

/** Frames being arranged, so the shape changes arrange makes don't arrange them again. */
const arranging = new Set<TLShapeId>()

/** Shrinks the headline, in steps, until the stack it sits in no longer overflows. */
function fitHeadline(editor: Editor, frame: TLFrameShape, plan: LayoutPlan) {
	const stack = plan.stacks.find((s) => s.blocks.some((block) => block.key === 'headline'))
	const block = stack?.blocks.find((b) => b.key === 'headline')
	const shape = findCopyShape(editor, frame.id, 'headline') as TLTextShape | undefined
	if (!stack || !block || !shape) return
	const keys = stack.blocks.map((b) => b.key)
	for (const step of FIT_STEPS) {
		const scale = (block.px * step) / M_SIZE_PX
		editor.updateShape({
			id: shape.id,
			type: 'text',
			props: { scale, w: (block.w ?? stack.w) / scale },
		})
		const overflows = computeArrangement(editor, frame)?.overflows ?? []
		if (!overflows.some((key) => keys.includes(key))) return
	}
}

/** Moves each piece of copy to its measured place, and fits the call to action's decoration. */
export function arrange(editor: Editor, frameId: TLShapeId) {
	const frame = editor.getShape(frameId)
	if (!isCollateral(frame) || arranging.has(frameId)) return
	const resolved = getPlan(frame)
	if (!resolved) return
	arranging.add(frameId)
	try {
		fitHeadline(editor, frame, resolved.plan)
		placeCopy(editor, frame)
	} finally {
		arranging.delete(frameId)
	}
}

function placeCopy(editor: Editor, frame: TLFrameShape) {
	const arrangement = computeArrangement(editor, frame)
	if (!arrangement) return
	const moved = arrangement.moves.filter(({ id, x, y }) => {
		const shape = editor.getShape(id)
		return shape && (Math.abs(shape.x - x) > 0.01 || Math.abs(shape.y - y) > 0.01)
	})
	if (moved.length > 0) {
		editor.updateShapes(moved.map(({ id, x, y }) => ({ id, type: 'text', x, y })))
	}
	const { decoration } = arrangement
	if (decoration) {
		editor.updateShape({
			id: decoration.id,
			type: 'geo',
			x: decoration.x,
			y: decoration.y,
			props: { w: Math.max(1, decoration.w), h: Math.max(1, decoration.h) },
		})
	}
}

/** Copy keys whose text runs outside the space its layout gives it, such as longer German copy. */
export function getOverflows(editor: Editor, frame: TLFrameShape): CopyKey[] {
	return computeArrangement(editor, frame)?.overflows ?? []
}

function readCopy(editor: Editor, frameId: TLShapeId) {
	const copy: Partial<Record<CopyKey, TLRichText>> = {}
	for (const key of COPY_KEYS) {
		const shape = findCopyShape(editor, frameId, key) as TLTextShape | undefined
		if (shape) copy[key] = shape.props.richText
	}
	return copy
}

/**
 * Rebuilds a piece of collateral in another layout. The copy and photo carry over; anything moved
 * or restyled by hand inside the frame is rebuilt from the layout.
 */
export function setLayout(editor: Editor, frameId: TLShapeId, layoutId: LayoutId) {
	const frame = editor.getShape(frameId)
	if (!isCollateral(frame)) return
	const meta = getCollateralMeta(frame)
	const campaign = getCampaign(meta.campaignId)
	if (!campaign) return
	const existing = readCopy(editor, frameId)
	const copy = Object.fromEntries(
		COPY_KEYS.map((key) => [key, existing[key] ?? toRichText(copyText(campaign, meta.locale, key))])
	) as Record<CopyKey, TLRichText>
	editor.run(() => {
		editor.deleteShapes(editor.getSortedChildIdsForParent(frameId))
		editor.updateShape<TLFrameShape>({
			id: frameId,
			type: 'frame',
			meta: { ...frame.meta, layoutId },
		})
		buildContents(editor, frameId, copy)
	})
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
			for (const key of COPY_KEYS) {
				const shape = findCopyShape(editor, frame.id, key)
				if (!shape) continue
				editor.updateShape({
					id: shape.id,
					type: 'text',
					props: { richText: toRichText(copyText(campaign, locale, key)) },
				})
			}
			arrange(editor, frame.id)
			created.push(frame.id)
		})
	})
	return created
}

/** Sets one copy field's text on a piece of collateral. */
export function setCopy(editor: Editor, frame: TLFrameShape, key: CopyKey, text: string) {
	const shape = findCopyShape(editor, frame.id, key)
	if (!shape) return
	editor.updateShape({ id: shape.id, type: 'text', props: { richText: toRichText(text) } })
	arrange(editor, frame.id)
}

export function getCollateralPhoto(frame: TLFrameShape) {
	return getPhoto(getCollateralMeta(frame).photoId)
}

/** Re-stacks a piece of collateral when its copy is edited directly on the canvas. */
export function registerArrange(editor: Editor) {
	return editor.sideEffects.registerAfterChangeHandler('shape', (prev, next) => {
		if (next.type !== 'text' || !next.meta.copyKey || prev.props === next.props) return
		const parent = editor.getShape(next.parentId as TLShapeId)
		if (isCollateral(parent)) arrange(editor, parent.id)
	})
}
