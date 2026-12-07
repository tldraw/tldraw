import { defineSlot } from '@tldraw/core'
import type { ComponentType } from 'react'

/**
 * A React layer that a plugin draws in front of the canvas, such as comment pins or a panel that
 * floats over the page. Layers render after the `InFrontOfTheCanvas` component, in plugin order,
 * inside the editor's providers. Pointer events on a layer do not reach the canvas.
 *
 * @example
 * ```tsx
 * definePlugin({
 *   id: 'cursorChat',
 *   setup(ctx) {
 *     ctx.contribute(canvasLayerSlot, { id: 'cursorChat', component: CursorChatBubbles })
 *   },
 * })
 * ```
 *
 * @public
 */
export interface TLCanvasLayer {
	/** A unique id, used as the React key. */
	id: string
	component: ComponentType
}

/**
 * The layers that plugins draw in front of the canvas. See {@link TLCanvasLayer}.
 *
 * @public
 */
export const canvasLayerSlot = defineSlot<TLCanvasLayer>('editor.canvasLayers')
