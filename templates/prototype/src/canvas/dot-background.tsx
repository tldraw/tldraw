import { useEditor, useValue } from 'tldraw'

const SPACING = 24

/** A dot grid that pans and zooms with the camera. */
export function DotBackground() {
	const editor = useEditor()
	const camera = useValue('camera', () => editor.getCamera(), [editor])
	const size = SPACING * camera.z
	return (
		<div
			className="tl-background dot-background"
			style={{
				backgroundSize: `${size}px ${size}px`,
				backgroundPosition: `${camera.x * camera.z}px ${camera.y * camera.z}px`,
				opacity: camera.z < 0.3 ? 0 : 1,
			}}
		/>
	)
}
