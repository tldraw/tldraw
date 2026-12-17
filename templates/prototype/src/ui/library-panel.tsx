import { Editor, useEditor } from 'tldraw'
import { createScreen } from '../canvas/screen-shape'
import { DEVICES, Device } from '../devices'
import { SCREENS } from '../screens/registry'

const GAP = 160

/** The centre of a spot to the right of everything on the page, top-aligned with it. */
function nextFreeSpot(editor: Editor, device: Device) {
	const { w, h } = DEVICES[device]
	const bounds = editor.getCurrentPageBounds()
	if (!bounds) return editor.getViewportPageBounds().center
	return { x: bounds.maxX + GAP + w / 2, y: bounds.minY + h / 2 }
}

export const SCREEN_DRAG_TYPE = 'application/x-tldraw-screen'

export function LibraryPanel() {
	const editor = useEditor()
	const groups = Array.from(new Set(SCREENS.map((screen) => screen.group)))

	return (
		<aside className="panel panel--left">
			<h2 className="panel__title">Library</h2>
			<p className="panel__hint">Click to place, or drag onto the canvas.</p>
			{groups.map((group) => (
				<section key={group} className="panel__section">
					<h3>{group}</h3>
					{SCREENS.filter((screen) => screen.group === group).map((screen) => (
						<button
							key={screen.id}
							className="library-item"
							draggable
							onDragStart={(event) => event.dataTransfer.setData(SCREEN_DRAG_TYPE, screen.id)}
							onClick={() => {
								const id = createScreen(editor, screen.id, nextFreeSpot(editor, screen.device))
								editor.select(id)
								editor.zoomToSelection({ animation: { duration: 200 } })
							}}
						>
							<span>{screen.name}</span>
							<span className="muted">{DEVICES[screen.device].label}</span>
						</button>
					))}
				</section>
			))}
		</aside>
	)
}
