import { FileHelpers, MediaHelpers, downsizeImage } from 'tldraw'

/** The longest side of a saved frame, in px: thumbnails are 1200 px wide. */
const MAX_FRAME_SIDE = 1200
const FRAME_QUALITY = 0.85

/** A video's first frame as a JPEG, no larger than the video or {@link MAX_FRAME_SIDE}. */
export async function getVideoFirstFrame(file: Blob): Promise<Blob> {
	return MediaHelpers.usingObjectURL(file, async (url) => {
		const video = await MediaHelpers.loadVideo(url)
		// The frame tldraw's exports draw. Drawing the video as soon as it has loaded gives a blank
		// picture in Chrome: it has to seek first, as this does.
		const png = await FileHelpers.urlToBlob(await MediaHelpers.getVideoFrameAsDataUrl(video, 0))
		const { videoWidth: w, videoHeight: h } = video
		const scale = Math.min(1, MAX_FRAME_SIDE / Math.max(w, h))
		// downsizeImage draws at twice the size it's given, so this asks for half.
		return downsizeImage(png, (w * scale) / 2, (h * scale) / 2, {
			type: 'image/jpeg',
			quality: FRAME_QUALITY,
		})
	})
}
