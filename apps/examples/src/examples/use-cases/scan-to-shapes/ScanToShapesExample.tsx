import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
	atom,
	DefaultContextMenu,
	DefaultContextMenuContent,
	defaultHandleExternalFileContent,
	TLComponents,
	Tldraw,
	TldrawUiButton,
	TldrawUiButtonLabel,
	TldrawUiMenuGroup,
	TldrawUiMenuItem,
	TLShapeId,
	TLUiContextMenuProps,
	useDialogs,
	useEditor,
	useToasts,
	useTranslation,
	useValue,
	VecLike,
} from 'tldraw'
import 'tldraw/tldraw.css'
import { CameraDialog } from './CameraDialog'
import { importScan } from './importScan'
import { createEndpointRecognizer } from './recognizer'
import './scan-to-shapes.css'

// There's a guide at the bottom of this file!

// [1]
const recognizer = createEndpointRecognizer('/api/scan/recognize')

// [2]
const scanProgress = atom<string | null>('scan progress', null)
const importOffers = new Set<string>()

function useScanActions() {
	const editor = useEditor()
	const toasts = useToasts()
	const msg = useTranslation()

	// [3]
	const importPhotos = useCallback(
		async (imageIds: TLShapeId[], { shouldResizePhoto }: { shouldResizePhoto: boolean }) => {
			if (scanProgress.get() !== null) return
			for (const id of importOffers) toasts.removeToast(id)
			importOffers.clear()
			try {
				for (const imageId of imageIds) {
					const result = await importScan(editor, imageId, recognizer, {
						onProgress: (label) => scanProgress.set(label),
						shouldResizePhoto,
					})
					if (result.recognizerNotice) {
						toasts.addToast({
							severity: 'warning',
							title: 'Imported as ink only',
							description: result.recognizerNotice,
						})
					} else {
						toasts.addToast({
							severity: 'success',
							title: 'Imported as shapes',
							description: `${result.elementCount} shapes, ${result.strokeCount} freehand strokes.`,
						})
					}
				}
			} catch (error) {
				toasts.addToast({
					severity: 'error',
					title: 'Could not import the photo',
					description: error instanceof Error ? error.message : undefined,
				})
			} finally {
				scanProgress.set(null)
			}
		},
		[editor, toasts]
	)

	// [4]
	const placePhotos = useCallback(
		async (files: File[], point?: VecLike) => {
			const before = new Set(editor.getCurrentPageShapeIds())
			await defaultHandleExternalFileContent(editor, { files, point }, { toasts, msg })
			return [...editor.getCurrentPageShapeIds()].filter(
				(id) => !before.has(id) && editor.getShape(id)?.type === 'image'
			)
		},
		[editor, toasts, msg]
	)

	return { importPhotos, placePhotos }
}

function useSelectedImageIds() {
	const editor = useEditor()
	// Joined into a string so the value only changes when the set of images does.
	const joined = useValue(
		'selected image ids',
		() =>
			editor
				.getSelectedShapes()
				.filter((shape) => shape.type === 'image')
				.map((shape) => shape.id)
				.join(' '),
		[editor]
	)
	return useMemo(() => (joined ? (joined.split(' ') as TLShapeId[]) : []), [joined])
}

function ScanPanel() {
	const editor = useEditor()
	const { addDialog } = useDialogs()
	const { addToast } = useToasts()
	const { importPhotos, placePhotos } = useScanActions()
	const progress = useValue(scanProgress)
	const selectedImageIds = useSelectedImageIds()
	const fileInputRef = useRef<HTMLInputElement>(null)
	const isBusy = progress !== null

	// [5]
	useEffect(() => {
		editor.registerExternalContentHandler('files', async ({ files, point }) => {
			const imageIds = await placePhotos(files, point)
			if (imageIds.length === 0) return
			const offer = addToast({
				title: 'Import as shapes?',
				description: 'Rebuild what is drawn in this photo as editable shapes.',
				keepOpen: true,
				actions: [
					{
						type: 'primary',
						label: 'Import as shapes',
						onClick: () => importPhotos(imageIds, { shouldResizePhoto: true }),
					},
				],
			})
			importOffers.add(offer)
		})
		return () => {
			editor.registerExternalContentHandler('files', async ({ files, point }) => {
				await placePhotos(files, point)
			})
		}
	}, [editor, addToast, importPhotos, placePhotos])

	// [6]
	const placeAndImport = async (files: File[]) => {
		await importPhotos(await placePhotos(files), { shouldResizePhoto: true })
	}

	return (
		<div className="tlui-menu scan-panel">
			<TldrawUiButton
				type="normal"
				disabled={isBusy}
				onClick={() => {
					addDialog({
						component: (props) => (
							<CameraDialog {...props} onCapture={(photo) => placeAndImport([photo])} />
						),
					})
				}}
			>
				<TldrawUiButtonLabel>Scan with camera</TldrawUiButtonLabel>
			</TldrawUiButton>
			<TldrawUiButton type="normal" disabled={isBusy} onClick={() => fileInputRef.current?.click()}>
				<TldrawUiButtonLabel>Upload a photo</TldrawUiButtonLabel>
			</TldrawUiButton>
			<TldrawUiButton
				type="normal"
				disabled={isBusy || selectedImageIds.length === 0}
				onClick={() => importPhotos(selectedImageIds, { shouldResizePhoto: false })}
			>
				<TldrawUiButtonLabel>Convert to shapes</TldrawUiButtonLabel>
			</TldrawUiButton>
			{progress && <span className="scan-panel__progress">{progress}…</span>}
			<input
				ref={fileInputRef}
				type="file"
				accept="image/*"
				hidden
				onChange={(event) => {
					const files = Array.from(event.target.files ?? [])
					event.target.value = ''
					if (files.length > 0) placeAndImport(files)
				}}
			/>
		</div>
	)
}

// [7]
function ScanContextMenu(props: TLUiContextMenuProps) {
	const { importPhotos } = useScanActions()
	const selectedImageIds = useSelectedImageIds()
	return (
		<DefaultContextMenu {...props}>
			{selectedImageIds.length > 0 && (
				<TldrawUiMenuGroup id="scan">
					<TldrawUiMenuItem
						id="scan-convert-to-shapes"
						label="Convert to shapes"
						onSelect={() => importPhotos(selectedImageIds, { shouldResizePhoto: false })}
					/>
				</TldrawUiMenuGroup>
			)}
			<DefaultContextMenuContent />
		</DefaultContextMenu>
	)
}

const components: TLComponents = {
	TopPanel: ScanPanel,
	ContextMenu: ScanContextMenu,
}

export default function ScanToShapesExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw components={components} />
		</div>
	)
}

/*
[1]
The recognizer is the only part of the import that needs a model, and it is pluggable: anything
that takes a photo and returns a list of elements will do. This one posts the photo to an endpoint
that holds the model key. In development the examples dev server provides that endpoint (see
scan-recognizer-plugin.ts); in your own app, point it at your backend. Without a recognizer the
import still works, and brings the photo in as freehand strokes only.

[2]
An atom shared by the panel and the context menu, so both know when an import is running, and the
ids of the "Import as shapes?" toasts still on screen, so they can be dismissed once one starts.

[3]
importScan does the work: it reads the pixels of an image shape, asks the recognizer what is in
them, snaps each recognized element onto the ink it describes, traces any ink left over into draw
shapes, and creates everything beside the photo as a single undoable step.

[4]
The default file handler places dropped files on the canvas. Comparing the page's shapes before and
after tells us which image shapes it made.

[5]
Entry point one: a photo that is dropped, pasted or inserted is placed as usual, with a toast
offering to import it. Registering a 'files' handler replaces the default one, so this handler
calls the default itself.

[6]
Entry points two and three: a photo from the camera or the file picker is placed and imported in
one go, because scanning is the only reason to be here. A photo that was placed for scanning is
also resized to match its import, since a phone photo is several times larger than the shapes made
from it.

[7]
Entry point four: any image already on the canvas can be converted from the context menu or the
panel. Crop the image first to import only part of it. This photo was arranged by hand, so it is
left at the size it is.
*/
