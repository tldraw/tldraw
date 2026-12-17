import { Editor, createShapeId } from 'tldraw'
import { nextFreeSpot } from '../collateral/collateral'
import { Photo, ensurePhotoAsset } from './photos'

export const PHOTO_DRAG_TYPE = 'application/x-studio-photo'

const PLACED_WIDTH = 640

/** Places a library photo on the canvas, centred on `center` or beside everything else. */
export function placePhoto(editor: Editor, photo: Photo, center?: { x: number; y: number }) {
	const w = PLACED_WIDTH
	const h = Math.round((PLACED_WIDTH * photo.h) / photo.w)
	const at = center ? { x: center.x - w / 2, y: center.y - h / 2 } : nextFreeSpot(editor)
	const id = createShapeId()
	editor.createShape({
		id,
		type: 'image',
		parentId: editor.getCurrentPageId(),
		x: at.x,
		y: at.y,
		props: { assetId: ensurePhotoAsset(editor, photo), w, h },
		meta: { role: 'photo', photoId: photo.id },
	})
	return id
}
