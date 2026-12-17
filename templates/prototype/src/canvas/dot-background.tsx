import { useEditor, useValue } from 'tldraw'

/** Page-space spacing of the grid at 100%. Each coarser level is `LEVEL_FACTOR` times wider. */
const BASE_STEP = 24
const LEVEL_FACTOR = 4
/** On-screen spacing, in pixels, over which a level fades in. Below the minimum it is hidden. */
const MIN_SPACING = 12
const FULL_SPACING = 24

interface DotLevel {
	spacing: number
	opacity: number
}

/**
 * The two grid levels to draw at a zoom level: the finest whose dots are at least `MIN_SPACING`
 * apart on screen, fading in, over the next coarser one at full strength. Coarser dots sit on
 * multiples of the finer step, so the grid only gains or loses dots between them as you zoom.
 */
function getDotLevels(zoom: number): DotLevel[] {
	const k = Math.ceil(Math.log(MIN_SPACING / (BASE_STEP * zoom)) / Math.log(LEVEL_FACTOR))
	const spacing = BASE_STEP * LEVEL_FACTOR ** k * zoom
	const fade = Math.min(1, (spacing - MIN_SPACING) / (FULL_SPACING - MIN_SPACING))
	return [
		{ spacing: spacing * LEVEL_FACTOR, opacity: fade < 1 ? 1 : 0 },
		{ spacing, opacity: fade },
	]
}

/** A dot grid that pans and zooms with the camera, at every zoom level. */
export function DotBackground() {
	const editor = useEditor()
	const camera = useValue('camera', () => editor.getCamera(), [editor])
	const originX = camera.x * camera.z
	const originY = camera.y * camera.z

	return (
		<div className="tl-background dot-background">
			{getDotLevels(camera.z).map(({ spacing, opacity }, i) => (
				<div
					key={i}
					className="dot-background__level"
					style={{
						opacity,
						backgroundSize: `${spacing}px ${spacing}px`,
						// Each tile draws its dot in its centre; shifting by half a tile puts the dots on
						// page-space multiples of the step, so the levels line up.
						backgroundPosition: `${originX - spacing / 2}px ${originY - spacing / 2}px`,
					}}
				/>
			))}
		</div>
	)
}
