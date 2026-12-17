import { ReactNode } from 'react'
import { Editor, ImageShapeUtil, SvgExportContext, TLImageShape, useEditor, useValue } from 'tldraw'
import { getBrandKit } from '../brand/brand-kits'
import { LookFilter, lookFilterId } from '../brand/brand-look'
import { getCampaign } from '../campaign/campaigns'
import { getCollateralMeta, isCollateral } from '../collateral/collateral'

/** The brand whose look a photo takes: photos in collateral, unless the piece is set to original. */
function getPhotoLookKit(editor: Editor, shape: TLImageShape) {
	if (shape.meta.role !== 'photo') return undefined
	const frame = editor.getShape(shape.parentId)
	if (!isCollateral(frame) || frame.meta.look === 'original') return undefined
	const campaign = getCampaign(getCollateralMeta(frame).campaignId)
	return campaign && getBrandKit(campaign.brandId)
}

function BrandImage({ shape, children }: { shape: TLImageShape; children: ReactNode }) {
	const editor = useEditor()
	const kit = useValue('photo look', () => getPhotoLookKit(editor, shape), [editor, shape])
	if (!kit) return children
	return (
		<div className="brand-image" style={{ filter: `url(#${lookFilterId(kit)})` }}>
			{children}
		</div>
	)
}

/** The image shape, with the brand's look applied to collateral photos on screen and in exports. */
export class BrandImageShapeUtil extends ImageShapeUtil {
	override component(shape: TLImageShape) {
		return <BrandImage shape={shape}>{super.component(shape)}</BrandImage>
	}

	override async toSvg(shape: TLImageShape, ctx: SvgExportContext) {
		const image = await super.toSvg(shape, ctx)
		const kit = getPhotoLookKit(this.editor, shape)
		if (!image || !kit) return image
		ctx.addExportDef({ key: lookFilterId(kit), getElement: () => <LookFilter kit={kit} /> })
		return <g filter={`url(#${lookFilterId(kit)})`}>{image}</g>
	}
}
