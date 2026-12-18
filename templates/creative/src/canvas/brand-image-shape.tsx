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
		scrim: scrimEdge(shape.meta.scrim),
	}
}

function scrimEdge(value: unknown): ScrimEdge | undefined {
	return typeof value === 'string' && value in SCRIM ? (value as ScrimEdge) : undefined
}

type PhotoTreatment = NonNullable<ReturnType<typeof getPhotoTreatment>>

/** A gable over the full width, its shoulders `pitch` of the half-width below the peak. */
function gablePath(w: number, h: number, pitch: number) {
	const shoulder = Math.min(h, (w / 2) * pitch)
	return `M0 ${h}V${shoulder}L${w / 2} 0L${w} ${shoulder}V${h}Z`
}

const scrimId = (kit: BrandKit, edge: ScrimEdge) => `brand-scrim-${kit.id}-${edge}` as SafeId

type ScrimEdge = keyof typeof SCRIM

/**
 * How far into the photo each scrim reaches, how dark it is at its edge, and the direction it
 * fades in, as a CSS direction and an SVG gradient vector.
 */
const SCRIM = {
	top: { reach: 0.4, opacity: 0.6, css: 'to bottom', vector: [0, 0, 0, 1] },
	bottom: { reach: 0.6, opacity: 0.85, css: 'to top', vector: [0, 1, 0, 0] },
	left: { reach: 0.75, opacity: 0.85, css: 'to right', vector: [0, 0, 1, 0] },
} as const
const clipId = (shape: TLImageShape) => `brand-mask-${shape.id.replace(/\W/g, '')}` as SafeId

function scrimGradient(kit: BrandKit, edge: ScrimEdge) {
	const { reach, opacity, css } = SCRIM[edge]
	const hex = kit.colors.primary.hex
	const alpha = Math.round(opacity * 255)
		.toString(16)
		.padStart(2, '0')
	return `linear-gradient(${css}, ${hex}${alpha}, ${hex}00 ${reach * 100}%)`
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
			{scrim && (
				<div className="brand-image__scrim" style={{ background: scrimGradient(kit, scrim) }} />
			)}
		</div>
	)
}

function ScrimGradient({ kit, edge }: { kit: BrandKit; edge: ScrimEdge }) {
	const { reach, opacity, vector } = SCRIM[edge]
	const [x1, y1, x2, y2] = vector
	return (
		<linearGradient id={scrimId(kit, edge)} x1={x1} y1={y1} x2={x2} y2={y2}>
			<stop offset="0" stopColor={kit.colors.primary.hex} stopOpacity={opacity} />
			<stop offset={reach} stopColor={kit.colors.primary.hex} stopOpacity={0} />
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
	if (scrim) {
		ctx.addExportDef({
			key: scrimId(kit, scrim),
			getElement: () => <ScrimGradient kit={kit} edge={scrim} />,
		})
	}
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
			{scrim && <rect width={w} height={h} fill={`url(#${scrimId(kit, scrim)})`} />}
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
