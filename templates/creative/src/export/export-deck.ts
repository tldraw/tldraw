import { Editor, TLFrameShape } from 'tldraw'

/** Frames on the current page in reading order: top to bottom, then left to right. */
export function getDeckFrames(editor: Editor) {
	return editor
		.getCurrentPageShapes()
		.filter(
			(shape): shape is TLFrameShape =>
				shape.type === 'frame' && shape.parentId === editor.getCurrentPageId()
		)
		.sort((a, b) => a.y - b.y || a.x - b.x)
}

/**
 * Renders each top-level frame to an image and opens a print view with one frame per landscape
 * page, so "Save as PDF" in the print dialog produces the deck.
 */
export async function exportDeck(editor: Editor) {
	const frames = getDeckFrames(editor)
	if (frames.length === 0) throw new Error('Add a frame to export a deck')
	const slides = await Promise.all(
		frames.map(async (frame) => {
			const { blob } = await editor.toImage([frame.id], {
				format: 'png',
				pixelRatio: 2,
				background: true,
			})
			return { name: frame.props.name, url: URL.createObjectURL(blob) }
		})
	)

	const win = window.open('', '_blank')
	if (!win) throw new Error('Allow pop-ups to export the deck')
	const doc = win.document
	doc.title = editor.getCurrentPage().name
	const style = doc.createElement('style')
	style.textContent = `
		@page { size: landscape; margin: 0 }
		body { margin: 0; font-family: system-ui, sans-serif }
		section { height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; page-break-after: always; break-after: page }
		img { max-width: 92vw; max-height: 84vh; object-fit: contain }
		h2 { font-size: 14px; font-weight: 500; color: #555; margin: 12px 0 0 }
	`
	doc.head.append(style)
	for (const slide of slides) {
		const section = doc.createElement('section')
		const img = doc.createElement('img')
		img.src = slide.url
		const caption = doc.createElement('h2')
		caption.textContent = slide.name
		section.append(img, caption)
		doc.body.append(section)
	}
	const images = Array.from(doc.images)
	await Promise.all(images.map((img) => img.decode().catch(() => undefined)))
	win.print()
}
