import { Editor, useEditor } from 'tldraw'
import { createScreen } from '../canvas/screen-shape'
import { DEVICES, Device } from '../devices'
import { SCREENS } from '../screens/registry'
import { DeviceGlyph } from './device-glyph'

const GAP = 160

/** The centre of a spot to the right of everything on the page, top-aligned with it. */
export function nextFreeSpot(editor: Editor, device: Device) {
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
			<h2 className="panel__header">Screens</h2>
			{groups.map((group) => (
				<section key={group} className="panel__group">
					<h3 className="panel__subheader">{group}</h3>
					{SCREENS.filter((screen) => screen.group === group).map((screen) => (
						<button
							key={screen.id}
							className="row-item"
							title="Click to place, or drag onto the canvas"
							draggable
							onDragStart={(event) => event.dataTransfer.setData(SCREEN_DRAG_TYPE, screen.id)}
							onClick={() => {
								const id = createScreen(editor, screen.id, nextFreeSpot(editor, screen.device))
								editor.select(id)
								// Pan to the new screen at the current zoom, zooming out only if it doesn't fit.
								const bounds = editor.getSelectionPageBounds()
								if (bounds) {
									editor.zoomToBounds(bounds, {
										targetZoom: editor.getZoomLevel(),
										animation: { duration: 200 },
									})
								}
							}}
						>
							<DeviceGlyph device={screen.device} />
							<span className="row-item__label">{screen.name}</span>
							<span className="row-item__meta">{DEVICES[screen.device].label}</span>
						</button>
					))}
				</section>
			))}
			<p className="panel__footnote">Click to place, or drag onto the canvas.</p>
		</aside>
	)
}
