// This module is part of the headless core. It must not import React or touch the DOM.
import { defineCapability, definePlugin } from '../plugin'
import { commandSlot, keybindingSlot } from './commands'
import { SelectionController } from './SelectionController'

/** @public */
export const selectionCapability = defineCapability<SelectionController>('selection')

/**
 * Changes and measures the selection: select, deselect, select all, adjacent shapes, reading
 * order, selection bounds and rotation, and the focused group. The editor's methods of the same
 * names use it. It contributes the `select-all` command.
 *
 * @public
 */
export const selectionPlugin = definePlugin({
	id: 'selection',
	provides: { selection: selectionCapability },
	setup(ctx) {
		const { editor } = ctx
		const selection = new SelectionController(editor)
		ctx.contribute(commandSlot, {
			id: 'select-all',
			label: 'action.select-all',
			readonlyOk: true,
			can: () => editor.getCurrentPageShapeIds().size > 0,
			run() {
				editor.run(() => {
					if (!editor.isIn('select')) {
						editor.complete()
						editor.setCurrentTool('select')
					}
					editor.markHistoryStoppingPoint('select all kbd')
					selection.selectAll()
				})
			},
		})
		ctx.contribute(keybindingSlot, { keys: 'cmd+a,ctrl+a', command: 'select-all' })
		return { selection }
	},
})
