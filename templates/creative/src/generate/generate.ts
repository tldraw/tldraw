import {
	AssetRecordType,
	Box,
	Editor,
	JsonObject,
	TLImageShape,
	TLShapeId,
	createShapeId,
} from 'tldraw'
import { getBrandKit } from '../brand/brand-kits'
import { getPageBrandId } from '../brand/brand-theme'
import { Provenance, Review, getProvenance } from '../review/asset-meta'
import { GeneratedImage, imageProvider } from './image-provider'

const TILE = 320
const GAP = 32

function placeImages(
	editor: Editor,
	images: GeneratedImage[],
	origin: { x: number; y: number },
	provenance: (image: GeneratedImage) => Provenance,
	by: string
) {
	const ids: TLShapeId[] = []
	editor.run(() => {
		images.forEach((image, i) => {
			const assetId = AssetRecordType.createId()
			editor.createAssets([
				{
					id: assetId,
					typeName: 'asset',
					type: 'image',
					props: {
						name: `${image.model}-${image.seed}`,
						src: image.src,
						w: image.w,
						h: image.h,
						mimeType: image.src.startsWith('data:image/svg') ? 'image/svg+xml' : 'image/png',
						isAnimated: false,
					},
					meta: {},
				},
			])
			const id = createShapeId()
			const review: Review = { status: 'candidate', by, at: Date.now() }
			editor.createShape<TLImageShape>({
				id,
				type: 'image',
				x: origin.x + i * (TILE + GAP),
				y: origin.y,
				props: { assetId, w: TILE, h: (TILE * image.h) / image.w },
				meta: {
					provenance: provenance(image) as unknown as JsonObject,
					review: review as unknown as JsonObject,
				},
			})
			ids.push(id)
		})
	})
	return ids
}

/** Moves a row down until it doesn't overlap anything on the page. */
function findFreeRow(editor: Editor, origin: { x: number; y: number }, count: number) {
	const occupied = editor
		.getCurrentPageShapes()
		.map((shape) => editor.getShapePageBounds(shape))
		.filter((bounds) => bounds !== undefined)
	const row = new Box(origin.x, origin.y, count * (TILE + GAP) - GAP, TILE)
	while (occupied.some((bounds) => bounds.collides(row))) row.y += GAP * 2
	return row.point
}

/** A row of new images below everything on the page, or at the centre of an empty page. */
export async function generateFromPrompt(
	editor: Editor,
	prompt: string,
	count: number,
	by: string
) {
	const brandId = getPageBrandId(editor)
	const images = await imageProvider.generate({ prompt, brand: getBrandKit(brandId), count })
	const pageBounds = editor.getCurrentPageBounds()
	const origin = pageBounds
		? { x: pageBounds.minX, y: pageBounds.maxY + 96 }
		: editor.getViewportPageBounds().center.sub({ x: (count * (TILE + GAP)) / 2, y: TILE / 2 })
	const ids = placeImages(
		editor,
		images,
		origin,
		(image) => ({
			prompt,
			model: image.model,
			provider: imageProvider.id,
			seed: image.seed,
			brandId,
			parentId: null,
			generatedBy: by,
			generatedAt: Date.now(),
		}),
		by
	)
	editor.select(...ids)
	editor.zoomToSelection({ animation: { duration: 300 } })
	return ids
}

/**
 * Variations of an image, placed in a row that steps right and down from it, so repeated rounds
 * form a trail that reads in the order the work was done.
 */
export async function generateVariations(
	editor: Editor,
	sourceId: TLShapeId,
	count: number,
	by: string
) {
	const source = editor.getShape<TLImageShape>(sourceId)
	if (!source) return []
	const sourceProvenance = getProvenance(source)
	const prompt = sourceProvenance?.prompt ?? 'Variation'
	const brandId = getPageBrandId(editor)
	const asset = source.props.assetId ? editor.getAsset(source.props.assetId) : undefined
	const reference = asset?.type === 'image' ? (asset.props.src ?? undefined) : undefined
	const images = await imageProvider.generate({
		prompt,
		brand: getBrandKit(brandId),
		count,
		reference,
	})
	const bounds = editor.getShapePageBounds(source) ?? new Box(source.x, source.y, TILE, TILE)
	const ids = placeImages(
		editor,
		images,
		findFreeRow(editor, { x: bounds.maxX + GAP * 2, y: bounds.y + bounds.h * 0.6 }, images.length),
		(image) => ({
			prompt,
			model: image.model,
			provider: imageProvider.id,
			seed: image.seed,
			brandId,
			parentId: source.id,
			generatedBy: by,
			generatedAt: Date.now(),
		}),
		by
	)
	editor.select(...ids)
	return ids
}
