// This module is part of the headless core. It must not import React or touch the DOM.
import { computed } from '@tldraw/state'
import { TLPipe, defineCapability, defineSlot, definePlugin } from '../plugin'

/**
 * Where a command was run from, for example `'kbd'`, `'menu'` or `'toolbar'`. Commands that the
 * UI runs use the UI's event sources. Code that runs a command directly can pass its own.
 *
 * @public
 */
export type TLCommandSource = string

/**
 * Something the user can do, without any UI. A plugin contributes its commands to
 * {@link commandSlot}. Buttons, menus, the command palette, keyboard shortcuts and agents all run
 * them by id through {@link commandsCapability}, so an app with its own UI gets the same commands.
 *
 * @example
 * ```ts
 * definePlugin({
 *   id: 'cards',
 *   requires: { arrangement: shapeArrangementCapability },
 *   setup(ctx, { arrangement }) {
 *     ctx.contribute(commandSlot, {
 *       id: 'pack-cards',
 *       label: 'action.pack-cards',
 *       can: () => getCards().length > 1,
 *       run: () => arrangement.packShapes(getCards(), 16),
 *     })
 *     ctx.contribute(keybindingSlot, { keys: 'shift+p', command: 'pack-cards' })
 *   },
 * })
 * ```
 *
 * @public
 */
export interface TLCommand {
	id: string
	/** A translation key. The UI and the command palette show it. */
	label: string
	/** When `true`, the command runs while the editor is readonly. Defaults to `false`. */
	readonlyOk?: boolean
	/**
	 * Whether the command can run now. Must be pure and read only reactive state, because menus
	 * and buttons re-run it when that state changes. Defaults to `true`.
	 */
	can?(): boolean
	run(source: TLCommandSource): void
}

/**
 * The commands that plugins add. Two contributions with the same id throw when the commands are
 * first read.
 *
 * @public
 */
export const commandSlot = defineSlot<TLCommand>('commands.command')

/**
 * Runs before a command, after its `can` check. Return `false` to cancel the command. Each
 * contribution gets the previous result, so a contribution that gets `false` should return it.
 *
 * @example
 * ```ts
 * ctx.contribute(beforeCommandSlot, (allowed, command, source) => {
 *   if (allowed) log(command.id, source)
 *   return allowed
 * })
 * ```
 *
 * @public
 */
export const beforeCommandSlot =
	defineSlot<TLPipe<boolean, [TLCommand, TLCommandSource]>>('commands.beforeCommand')

/**
 * A default key binding for a command. `keys` uses the format of a tldraw `kbd` string, for
 * example `'cmd+z,ctrl+z'`. The keyboard shortcuts plugin listens for the keys and runs the
 * command. An app replaces a binding by filtering out the plugin that contributes it, or by
 * adding its own binding for other keys.
 *
 * @public
 */
export interface TLKeybinding {
	keys: string
	command: string
}

/**
 * The key bindings for commands. See {@link TLKeybinding}.
 *
 * @public
 */
export const keybindingSlot = defineSlot<TLKeybinding>('commands.keybinding')

/**
 * Runs commands by id. See {@link TLCommand}.
 *
 * @public
 */
export interface TLCommands {
	/** The command with this id, or `undefined` if no plugin contributes it. Reactive. */
	get(id: string): TLCommand | undefined
	/** All commands, in plugin order. Reactive. */
	list(): readonly TLCommand[]
	/** The key bindings for a command, in plugin order. Reactive. */
	getKeybindings(id: string): readonly TLKeybinding[]
	/**
	 * Whether the command exists and can run now: it allows readonly or the editor is not
	 * readonly, and its `can` returns `true`. Reactive.
	 */
	can(id: string): boolean
	/**
	 * Run a command. Returns `false`, and does nothing, if the command can't run now or a
	 * {@link beforeCommandSlot} contribution cancels it. Otherwise runs it, emits `command` on the
	 * editor and returns `true`.
	 */
	run(id: string, source?: TLCommandSource): boolean
}

/** @public */
export const commandsCapability = defineCapability<TLCommands>('commands')

/**
 * Holds the commands that plugins contribute, and runs them. It also contributes the commands for
 * the editor's history: `undo` and `redo`.
 *
 * @public
 */
export const commandsPlugin = definePlugin({
	id: 'commands',
	provides: { commands: commandsCapability },
	setup(ctx) {
		const { editor } = ctx

		const byId = computed('commands by id', () => {
			const map = new Map<string, TLCommand>()
			for (const command of editor.plugins.list(commandSlot)) {
				if (map.has(command.id)) {
					throw Error(`Two plugins contribute a command with id "${command.id}"`)
				}
				map.set(command.id, command)
			}
			return map
		})

		const commands: TLCommands = {
			get: (id) => byId.get().get(id),
			list: () => [...byId.get().values()],
			getKeybindings: (id) => editor.plugins.list(keybindingSlot).filter((k) => k.command === id),
			can(id) {
				const command = byId.get().get(id)
				if (!command) return false
				if (editor.getIsReadonly() && !command.readonlyOk) return false
				return command.can ? command.can() : true
			},
			run(id, source = 'api') {
				if (!commands.can(id)) return false
				const command = byId.get().get(id)!
				if (!editor.plugins.pipe(beforeCommandSlot, true, command, source)) return false
				command.run(source)
				editor.emit('command', { id, source })
				return true
			},
		}

		ctx.contribute(commandSlot, {
			id: 'undo',
			label: 'action.undo',
			can: () => editor.getCanUndo(),
			run: () => void editor.undo(),
		})
		ctx.contribute(commandSlot, {
			id: 'redo',
			label: 'action.redo',
			can: () => editor.getCanRedo(),
			run: () => void editor.redo(),
		})
		ctx.contribute(keybindingSlot, { keys: 'cmd+z,ctrl+z', command: 'undo' })
		ctx.contribute(keybindingSlot, { keys: 'cmd+shift+z,ctrl+shift+z', command: 'redo' })

		return { commands }
	},
})
