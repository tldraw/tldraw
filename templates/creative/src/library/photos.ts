import { AssetRecordType, Editor, TLAssetId, TLImageAsset } from 'tldraw'
import photos from './photos.json'

export interface Photo {
	id: string
	brandId: string
	query: string
	alt: string
	w: number
	h: number
	avgColor: string
	src: string
	thumb: string
	photographer: string
	photographerUrl: string
	pexelsUrl: string
}

export const PHOTOS: Photo[] = photos

/** Photos are served at this width; asset dimensions match it so crops line up. */
const SERVED_WIDTH = 1600

export function getPhoto(id: string | undefined) {
	return PHOTOS.find((photo) => photo.id === id)
}

export function getBrandPhotos(brandId: string) {
	return PHOTOS.filter((photo) => photo.brandId === brandId)
}

/** The image asset for a photo, created once and reused wherever the photo is placed. */
export function ensurePhotoAsset(editor: Editor, photo: Photo): TLAssetId {
	const id = AssetRecordType.createId(photo.id)
	if (!editor.getAsset(id)) {
		const asset: TLImageAsset = {
			id,
			typeName: 'asset',
			type: 'image',
			props: {
				name: photo.alt,
				src: photo.src,
				w: SERVED_WIDTH,
				h: Math.round((SERVED_WIDTH * photo.h) / photo.w),
				mimeType: 'image/jpeg',
				isAnimated: false,
			},
			meta: {
				photographer: photo.photographer,
				photographerUrl: photo.photographerUrl,
				sourceUrl: photo.pexelsUrl,
				license: 'Pexels',
			},
		}
		editor.createAssets([asset])
	}
	return id
}

/** A crop that fills a w×h box with the photo, like CSS `object-fit: cover`. */
export function coverCrop(photo: Photo, w: number, h: number) {
	const photoRatio = photo.w / photo.h
	const boxRatio = w / h
	if (photoRatio > boxRatio) {
		const visible = boxRatio / photoRatio
		return { topLeft: { x: (1 - visible) / 2, y: 0 }, bottomRight: { x: (1 + visible) / 2, y: 1 } }
	}
	const visible = photoRatio / boxRatio
	return { topLeft: { x: 0, y: (1 - visible) / 2 }, bottomRight: { x: 1, y: (1 + visible) / 2 } }
}
