import { useEditor } from 'tldraw'
import { createScreen } from '../canvas/screen-shape'
import { DEVICES } from '../devices'
import { SCREENS } from '../screens/registry'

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
								createScreen(editor, screen.id, editor.getViewportPageBounds().center)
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
