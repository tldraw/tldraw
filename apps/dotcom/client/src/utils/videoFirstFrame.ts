import { MediaHelpers } from 'tldraw'

/** The longest side of a saved frame, in px: thumbnails are 1200 px wide. */
const MAX_FRAME_SIDE = 1200
const FRAME_QUALITY = 0.85

/** A video's first frame as a JPEG, no larger than the video or {@link MAX_FRAME_SIDE}. */
export async function getVideoFirstFrame(file: Blob): Promise<Blob> {
	return MediaHelpers.usingObjectURL(file, async (url) => {
		const video = await MediaHelpers.loadVideo(url)
		// The frame tldraw's exports draw. Drawing the video as soon as it has loaded gives a blank
		// picture in Chrome: it has to seek first, as this does.
		const png = await MediaHelpers.getVideoFrameAsDataUrl(video, 0)
		const { image, w, h } = await MediaHelpers.getImageAndDimensions(png)
		const scale = Math.min(1, MAX_FRAME_SIDE / Math.max(w, h))
		const canvas = document.createElement('canvas')
		canvas.width = Math.max(1, Math.round(w * scale))
		canvas.height = Math.max(1, Math.round(h * scale))
		const ctx = canvas.getContext('2d')
		if (!ctx) throw new Error('Could not get 2d context')
		ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
		const jpeg = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, 'image/jpeg', FRAME_QUALITY)
		)
		if (!jpeg) throw new Error('Could not encode the frame')
		return jpeg
	})
}
