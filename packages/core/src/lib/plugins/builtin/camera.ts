import { DEFAULT_CAMERA_OPTIONS } from '../../constants'
import { defineCapability, definePlugin } from '../plugin'
import { CameraController } from './CameraController'
import { commandSlot, keybindingSlot } from './commands'

/** @public */
export const cameraCapability = defineCapability<CameraController>('camera')

/**
 * Moves and constrains the camera, animates it, measures the viewport and follows other users.
 * The editor's camera and viewport methods use it. It reads the `cameraOptions` editor option and
 * `options.camera`, and `options.camera` wins. It contributes the zoom commands.
 *
 * @public
 */
export const cameraPlugin = definePlugin({
	id: 'camera',
	provides: { camera: cameraCapability },
	setup(ctx) {
		// eslint-disable-next-line @typescript-eslint/no-deprecated
		const { cameraOptions, options } = ctx.editorOptions
		const camera = new CameraController(ctx.editor, {
			...DEFAULT_CAMERA_OPTIONS,
			...cameraOptions,
			...options?.camera,
		})
		const animation = () => ({ animation: { duration: ctx.editor.options.animationMediumMs } })
		const zoomCommands = [
			{
				id: 'zoom-in',
				label: 'action.zoom-in',
				keys: 'cmd+=,ctrl+=,=',
				run: () => camera.zoomIn(undefined, animation()),
			},
			{
				id: 'zoom-out',
				label: 'action.zoom-out',
				keys: 'cmd+-,ctrl+-,-',
				run: () => camera.zoomOut(undefined, animation()),
			},
			{
				id: 'zoom-to-100',
				label: 'action.zoom-to-100',
				keys: 'shift+0',
				can: () => camera.getEfficientZoomLevel() !== 1,
				run: () => camera.resetZoom(undefined, animation()),
			},
			{
				id: 'zoom-to-fit',
				label: 'action.zoom-to-fit',
				keys: 'shift+1',
				can: () => ctx.editor.getCurrentPageShapeIds().size > 0,
				run: () => camera.zoomToFit(animation()),
			},
		]
		for (const { keys, run, ...command } of zoomCommands) {
			ctx.contribute(commandSlot, { ...command, readonlyOk: true, run: () => void run() })
			ctx.contribute(keybindingSlot, { keys, command: command.id })
		}
		return { camera }
	},
})
