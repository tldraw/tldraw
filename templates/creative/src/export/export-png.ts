import { Editor, TLFrameShape } from 'tldraw'

/** Downloads a frame as a PNG at its own pixel size, the size a channel expects. */
export async function exportFramePng(editor: Editor, frame: TLFrameShape) {
	const { blob } = await editor.toImage([frame.id], { format: 'png', scale: 1, background: true })
	const url = URL.createObjectURL(blob)
	const link = document.createElement('a')
	link.href = url
	link.download = `${frame.props.name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.png`
	link.click()
	URL.revokeObjectURL(url)
}
