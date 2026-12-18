import { ReactNode } from 'react'
import {
	Editor,
	ImageShapeUtil,
	SafeId,
	SvgExportContext,
	TLImageShape,
	useEditor,
	useValue,
} from 'tldraw'
import { BrandKit, getBrandKit } from '../brand/brand-kits'
import { LookFilter, lookFilterId } from '../brand/brand-look'
import { getCampaign } from '../campaign/campaigns'
import { getCollateralMeta, isCollateral } from '../collateral/collateral'

/** How a photo in collateral is drawn: its brand, and whether it takes the look, mask and scrim. */
function getPhotoTreatment(editor: Editor, shape: TLImageShape) {
	if (shape.meta.role !== 'photo') return undefined
	const frame = editor.getShape(shape.parentId)
	if (!isCollateral(frame)) return undefined
	const campaign = getCampaign(getCollateralMeta(frame).campaignId)
	if (!campaign) return undefined
	const kit = getBrandKit(campaign.brandId)
	const { mask } = kit.style
	return {
		kit,
		look: frame.meta.look !== 'original',
		gablePitch: shape.meta.mask === 'gable' && mask.kind === 'gable' ? mask.pitch : undefined,
		scrim: shape.meta.scrim === true,
	}
}

type PhotoTreatment = NonNullable<ReturnType<typeof getPhotoTreatment>>

/** A gable over the full width, its shoulders `pitch` of the half-width below the peak. */
function gablePath(w: number, h: number, pitch: number) {
	const shoulder = Math.min(h, (w / 2) * pitch)
	return `M0 ${h}V${shoulder}L${w / 2} 0L${w} ${shoulder}V${h}Z`
}

const scrimId = (kit: BrandKit) => `brand-scrim-${kit.id}` as SafeId
const clipId = (shape: TLImageShape) => `brand-mask-${shape.id.replace(/\W/g, '')}` as SafeId

function scrimGradient(kit: BrandKit) {
	return `linear-gradient(to bottom, ${kit.colors.primary.hex}99, ${kit.colors.primary.hex}00 40%)`
}

function BrandImage({ shape, children }: { shape: TLImageShape; children: ReactNode }) {
	const editor = useEditor()
	const treatment = useValue('photo treatment', () => getPhotoTreatment(editor, shape), [
		editor,
		shape,
	])
	if (!treatment) return children
	const { kit, look, gablePitch, scrim } = treatment
	const clipPath =
		gablePitch === undefined
			? undefined
			: `path('${gablePath(shape.props.w, shape.props.h, gablePitch)}')`
	return (
		<div className="brand-image" style={{ clipPath }}>
			<div
				className="brand-image__photo"
				style={{ filter: look ? `url(#${lookFilterId(kit)})` : undefined }}
			>
				{children}
			</div>
			{scrim && <div className="brand-image__scrim" style={{ background: scrimGradient(kit) }} />}
		</div>
	)
}

function ScrimGradient({ kit }: { kit: BrandKit }) {
	return (
		<linearGradient id={scrimId(kit)} x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stopColor={kit.colors.primary.hex} stopOpacity={0.6} />
			<stop offset="0.4" stopColor={kit.colors.primary.hex} stopOpacity={0} />
		</linearGradient>
	)
}

function exportTreatment(
	ctx: SvgExportContext,
	shape: TLImageShape,
	{ kit, look, gablePitch, scrim }: PhotoTreatment,
	image: ReactNode
) {
	const { w, h } = shape.props
	if (look) ctx.addExportDef({ key: lookFilterId(kit), getElement: () => <LookFilter kit={kit} /> })
	if (scrim) ctx.addExportDef({ key: scrimId(kit), getElement: () => <ScrimGradient kit={kit} /> })
	if (gablePitch !== undefined) {
		ctx.addExportDef({
			key: clipId(shape),
			getElement: () => (
				<clipPath id={clipId(shape)}>
					<path d={gablePath(w, h, gablePitch)} />
				</clipPath>
			),
		})
	}
	return (
		<g clipPath={gablePitch === undefined ? undefined : `url(#${clipId(shape)})`}>
			<g filter={look ? `url(#${lookFilterId(kit)})` : undefined}>{image}</g>
			{scrim && <rect width={w} height={h} fill={`url(#${scrimId(kit)})`} />}
		</g>
	)
}

/**
 * The image shape, with collateral photos drawn in their brand's treatment on screen and in
 * exports: the photography look, the brand's mask, and a scrim under a logo set over the photo.
 */
export class BrandImageShapeUtil extends ImageShapeUtil {
	override component(shape: TLImageShape) {
		return <BrandImage shape={shape}>{super.component(shape)}</BrandImage>
	}

	override async toSvg(shape: TLImageShape, ctx: SvgExportContext) {
		const image = await super.toSvg(shape, ctx)
		const treatment = getPhotoTreatment(this.editor, shape)
		if (!image || !treatment) return image
		return exportTreatment(ctx, shape, treatment, image)
	}
}
