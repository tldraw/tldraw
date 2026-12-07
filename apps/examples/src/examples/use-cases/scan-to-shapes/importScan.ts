import { Box, Editor, TLImageShape, TLShapeId } from 'tldraw'
import { createScanShapes, pickScanScale } from './createScanShapes'
import type { ScanRaster } from './inkExtraction'
import { RecognizerUnavailableError } from './recognizer'
import { layOutScan } from './scanLayout'
import type { ScanRecognition, ScanRecognizer } from './scanTypes'

// Large enough to keep handwriting legible, small enough that the model does not downscale it.
const MAX_SIDE = 1568

export interface ScanImportResult {
	shapeIds: TLShapeId[]
	elementCount: number
	strokeCount: number
	/** Why the photo was imported as ink only, if the recognizer could not be used. */
	recognizerNotice: string | null
}

/**
 * Rebuild the contents of an image shape as native shapes, placed beside it as one undoable step.
 */
export async function importScan(
	editor: Editor,
	imageId: TLShapeId,
	recognizer: ScanRecognizer,
	{
		onProgress,
		shouldResizePhoto,
	}: {
		onProgress(label: string): void
		/**
		 * Resize the photo to the scale the shapes are created at, so the two can be compared
		 * side by side. A phone photo is otherwise several times larger than its import.
		 */
		shouldResizePhoto: boolean
	}
): Promise<ScanImportResult> {
	const image = editor.getShape<TLImageShape>(imageId)
	if (!image || image.type !== 'image') throw new Error('Select a photo to import.')

	onProgress('Reading the photo')
	const photo = await loadPhoto(editor, image)

	let recognition: ScanRecognition = { elements: [], surface: null }
	let recognizerNotice: string | null = null
	try {
		recognition = await recognizer({
			image: photo.blob,
			width: photo.raster.width,
			height: photo.raster.height,
		})
	} catch (error) {
		// Without a recognizer the photo can still come in as strokes, which beats nothing.
		if (!(error instanceof RecognizerUnavailableError)) throw error
		recognizerNotice = error.message
	}

	onProgress('Tracing the ink')
	await nextTask(editor)
	const layout = layOutScan(photo.raster, recognition)

	onProgress('Building shapes')
	await nextTask(editor)
	if (!editor.getShape(imageId)) {
		throw new Error('The photo was removed before it could be imported.')
	}

	const scale = pickScanScale(layout)
	editor.markHistoryStoppingPoint('import scan')
	if (shouldResizePhoto) {
		editor.updateShape<TLImageShape>({
			id: imageId,
			type: 'image',
			props: { w: layout.width * scale, h: layout.height * scale },
		})
	}
	const bounds = editor.getShapePageBounds(imageId)!
	const shapeIds = createScanShapes(editor, layout, {
		x: bounds.maxX + Math.max(64, bounds.w * 0.1),
		y: bounds.y,
		scale,
	})

	if (shapeIds.length > 0) {
		editor.setCurrentTool('select')
		editor.select(...shapeIds)
		const selection = editor.getSelectionPageBounds()
		if (selection) {
			editor.zoomToBounds(Box.Common([bounds, selection]), { animation: { duration: 300 } })
		}
	}

	return {
		shapeIds,
		elementCount: shapeIds.length - new Set(layout.strokes.map((stroke) => stroke.group)).size,
		strokeCount: layout.strokes.length,
		recognizerNotice,
	}
}

async function loadPhoto(editor: Editor, image: TLImageShape) {
	const url =
		(await editor.resolveAssetUrl(image.props.assetId, { shouldResolveToOriginal: true })) ??
		image.props.url
	if (!url) throw new Error('The photo is still loading. Try again in a moment.')

	const bitmap = await createImageBitmap(await (await fetch(url)).blob())
	const crop = image.props.crop
	const sx = crop ? crop.topLeft.x * bitmap.width : 0
	const sy = crop ? crop.topLeft.y * bitmap.height : 0
	const sw = crop ? (crop.bottomRight.x - crop.topLeft.x) * bitmap.width : bitmap.width
	const sh = crop ? (crop.bottomRight.y - crop.topLeft.y) * bitmap.height : bitmap.height

	const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh))
	const canvas = document.createElement('canvas')
	canvas.width = Math.max(1, Math.round(sw * scale))
	canvas.height = Math.max(1, Math.round(sh * scale))
	const context = canvas.getContext('2d', { willReadFrequently: true })!
	// Transparent pixels would otherwise read as black, which is to say as solid ink.
	context.fillStyle = 'white'
	context.fillRect(0, 0, canvas.width, canvas.height)
	context.imageSmoothingQuality = 'high'
	context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
	bitmap.close()

	const raster: ScanRaster = {
		width: canvas.width,
		height: canvas.height,
		data: context.getImageData(0, 0, canvas.width, canvas.height).data,
	}
	const blob = await new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(
			(result) => (result ? resolve(result) : reject(new Error('The photo could not be read.'))),
			'image/jpeg',
			0.9
		)
	})
	return { raster, blob }
}

/** Let the browser paint the latest progress label before the next long step. */
function nextTask(editor: Editor) {
	return new Promise<void>((resolve) => editor.timers.setTimeout(resolve, 0))
}
