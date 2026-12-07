import { useEffect, useRef, useState } from 'react'
import {
	TldrawUiButton,
	TldrawUiButtonLabel,
	TldrawUiDialogBody,
	TldrawUiDialogCloseButton,
	TldrawUiDialogFooter,
	TldrawUiDialogHeader,
	TldrawUiDialogTitle,
	TLUiDialogProps,
} from 'tldraw'

/**
 * A still taken by the camera itself, where the browser can ask for one. It has the sensor's full
 * resolution, which a frame of the preview video often does not, and handwriting needs it.
 */
async function takeStill(video: HTMLVideoElement) {
	const [track] = (video.srcObject as MediaStream | null)?.getVideoTracks() ?? []
	const ImageCapture = (
		window as { ImageCapture?: new (track: MediaStreamTrack) => { takePhoto(): Promise<Blob> } }
	).ImageCapture
	if (!track || !ImageCapture) return null
	try {
		return await new ImageCapture(track).takePhoto()
	} catch {
		return null
	}
}

function grabFrame(video: HTMLVideoElement) {
	const canvas = document.createElement('canvas')
	canvas.width = video.videoWidth
	canvas.height = video.videoHeight
	canvas.getContext('2d')!.drawImage(video, 0, 0)
	return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
}

export function CameraDialog({
	onClose,
	onCapture,
}: TLUiDialogProps & { onCapture(photo: File): void }) {
	const videoRef = useRef<HTMLVideoElement>(null)
	const [isReady, setIsReady] = useState(false)
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		if (!navigator.mediaDevices?.getUserMedia) {
			setError('This browser cannot open a camera.')
			return
		}
		let stream: MediaStream | null = null
		let isCancelled = false
		navigator.mediaDevices
			.getUserMedia({
				audio: false,
				// Ask for the rear camera on a phone, and for as many pixels as the camera has:
				// handwriting needs them.
				video: {
					facingMode: { ideal: 'environment' },
					width: { ideal: 3840 },
					height: { ideal: 2160 },
				},
			})
			.then((result) => {
				if (isCancelled) {
					result.getTracks().forEach((track) => track.stop())
					return
				}
				stream = result
				if (videoRef.current) videoRef.current.srcObject = result
				// Some cameras start at a low resolution whatever was asked for. Ask again
				// for the most this one says it can do.
				const [track] = result.getVideoTracks()
				const limits = track?.getCapabilities?.()
				if (limits?.width?.max && limits.height?.max) {
					track
						.applyConstraints({ width: limits.width.max, height: limits.height.max })
						.catch(() => {})
				}
			})
			.catch(() => {
				setError('The camera could not be opened. Check that this page is allowed to use it.')
			})
		return () => {
			isCancelled = true
			stream?.getTracks().forEach((track) => track.stop())
		}
	}, [])

	async function capture() {
		const video = videoRef.current
		if (!video || !video.videoWidth) return
		const photo = (await takeStill(video)) ?? (await grabFrame(video))
		if (!photo) return
		onCapture(new File([photo], 'scan.jpg', { type: photo.type || 'image/jpeg' }))
		onClose()
	}

	return (
		<>
			<TldrawUiDialogHeader>
				<TldrawUiDialogTitle>Scan with camera</TldrawUiDialogTitle>
				<TldrawUiDialogCloseButton />
			</TldrawUiDialogHeader>
			<TldrawUiDialogBody className="scan-camera">
				{error ? (
					<p>{error}</p>
				) : (
					<video
						ref={videoRef}
						autoPlay
						muted
						playsInline
						onLoadedMetadata={() => setIsReady(true)}
					/>
				)}
			</TldrawUiDialogBody>
			<TldrawUiDialogFooter className="tlui-dialog__footer__actions">
				<TldrawUiButton type="normal" onClick={onClose}>
					<TldrawUiButtonLabel>Cancel</TldrawUiButtonLabel>
				</TldrawUiButton>
				<TldrawUiButton type="primary" disabled={!isReady} onClick={capture}>
					<TldrawUiButtonLabel>Capture</TldrawUiButtonLabel>
				</TldrawUiButton>
			</TldrawUiDialogFooter>
		</>
	)
}
