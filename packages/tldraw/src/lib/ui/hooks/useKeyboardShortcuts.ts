import {
	Editor,
	KbdHandler,
	TLPointerEventInfo,
	areShortcutsDisabled,
	commandsCapability,
	isAccelKey,
	isShortcutContextBlocked,
	keyboardShortcutsCapability,
	preventDefault,
	splitKbd,
	useEditor,
	useValue,
} from '@tldraw/editor'
import { useEffect } from 'react'
import { useActions } from '../context/actions'
import { useCommentingEnabled } from './useCommentingEnabled'
import { useReadonly } from './useReadonly'
import { useTools } from './useTools'

/** @internal */
export const SKIP_KBDS = [
	// we set these in useNativeClipboardEvents instead
	'copy',
	'cut',
	'paste',
	// There's also an upload asset action, so we don't want to set the kbd twice
	'asset',
]

// Actions whose kbd still fires with the keyboard shortcuts preference off. The preference
// silences tldraw's shortcuts, not the keys that operate a selection: the select tool handles
// Enter, Tab, Escape, and the arrows outside this registry, so Delete would otherwise be the
// one selection key the preference took away.
const KBDS_IGNORING_SHORTCUTS_PREFERENCE = ['delete']

/** @public */
export function useKeyboardShortcuts() {
	const editor = useEditor()

	const isReadonlyMode = useReadonly()
	const actions = useActions()
	const tools = useTools()
	// The comment tool's shortcut is gated by the same license as its toolbar button.
	const commentingEnabled = useCommentingEnabled()
	const isFocused = useValue('is focused', () => editor.getInstanceState().isFocused, [editor])
	useEffect(() => {
		if (!isFocused) return

		// The core keyboard shortcuts plugin owns the listener and runs the commands that have key
		// bindings. This hook adds the shortcuts that are not commands yet: the remaining actions,
		// the tools and the comma key.
		const shortcuts = editor.plugins.getOptional(keyboardShortcutsCapability)
		const commands = editor.plugins.getOptional(commandsCapability)
		if (!shortcuts) return
		const disposers: (() => void)[] = []
		const register = (kbd: string, onKeyDown?: KbdHandler, onKeyUp?: KbdHandler) => {
			disposers.push(shortcuts.register(kbd, onKeyDown, onKeyUp))
		}

		// Add hotkeys for actions and tools.
		// Except those that in SKIP_KBDS!
		for (const action of Object.values(actions)) {
			if (!action.kbd) continue
			// Not redundant with the action gate: unregistered chords fall through to the browser
			// (e.g. cmd+D bookmarks), while a registered but blocked one is default-prevented.
			if (isReadonlyMode && !action.readonlyOk) continue
			if (SKIP_KBDS.includes(action.id)) continue
			// A command's keys come from its key bindings, which the keyboard shortcuts plugin runs.
			if (commands?.get(action.id)) continue

			const ignoresPreference = KBDS_IGNORING_SHORTCUTS_PREFERENCE.includes(action.id)
			register(getHotkeysStringFromKbd(action.kbd), (event) => {
				if (!action.isRequiredA11yAction) {
					if (ignoresPreference ? isShortcutContextBlocked(editor) : areShortcutsDisabled(editor)) {
						return
					}
				}
				preventDefault(event)
				action.onSelect('kbd')
			})
		}

		for (const tool of Object.values(tools)) {
			if (!tool.kbd || (!tool.readonlyOk && editor.getIsReadonly())) {
				continue
			}

			if (SKIP_KBDS.includes(tool.id)) continue

			// A tool item with the id of a command presents that command, whose key binding the
			// keyboard shortcuts plugin already runs.
			if (commands?.get(tool.id)) continue

			// The comment tool is a licensed feature; skip its shortcut when commenting isn't enabled.
			if (tool.id === 'comment' && !commentingEnabled) continue

			register(getHotkeysStringFromKbd(tool.kbd), (event) => {
				if (areShortcutsDisabled(editor)) return
				preventDefault(event)
				tool.onSelect('kbd')
			})
		}

		register(
			',',
			(e) => {
				// Skip if shortcuts are disabled
				if (areShortcutsDisabled(editor)) return

				// Don't press again if already pressed
				if (editor.inputs.keys.has('Comma')) return

				preventDefault(e) // prevent whatever would normally happen
				editor.focus() // Focus if not already focused

				editor.inputs.keys.add('Comma')
				dispatchCommaPointerEvent(editor, e, 'pointer_down')
			},
			(e) => {
				if (areShortcutsDisabled(editor)) return
				if (!editor.inputs.keys.has('Comma')) return

				editor.inputs.keys.delete('Comma')
				dispatchCommaPointerEvent(editor, e, 'pointer_up')
			}
		)

		return () => {
			for (const dispose of disposers) dispose()
		}
	}, [actions, tools, isReadonlyMode, editor, isFocused, commentingEnabled])
}

function dispatchCommaPointerEvent(
	editor: Editor,
	e: KeyboardEvent,
	name: 'pointer_down' | 'pointer_up'
) {
	const { x, y, z } = editor.inputs.getCurrentPagePoint()
	const screenPoint = editor.pageToScreen({ x, y })
	editor.dispatch({
		type: 'pointer',
		name,
		point: { x: screenPoint.x, y: screenPoint.y, z },
		shiftKey: e.shiftKey,
		altKey: e.altKey,
		ctrlKey: e.metaKey || e.ctrlKey,
		metaKey: e.metaKey,
		accelKey: isAccelKey(e),
		pointerId: 0,
		button: 0,
		isPen: editor.getInstanceState().isPenMode,
		target: 'canvas',
	} satisfies TLPointerEventInfo)
}

/**
 * The "raw" kbd here will look something like "a" or a combination of keys
 * "del,backspace". We need to first split them up by comma, then parse each
 * key to ensure backwards compatibility with the old kbd format. We used to
 * have symbols to denote cmd/alt/shift, using ! for shift, $ for cmd, and ?
 * for alt.
 *
 * @internal
 */
export function getHotkeysStringFromKbd(kbd: string) {
	return splitKbd(kbd.replace(/\s/g, ''))
		.map((kbd) => {
			const shift = kbd.includes('!')
			const alt = kbd.includes('?')
			const cmd = kbd.includes('$')

			const k = kbd.replace(/[!?$]/g, '')

			const mods: string[] = []
			if (shift) mods.push('shift')
			if (alt) mods.push('alt')
			const rest = [...mods, k].join('+')
			return cmd ? `cmd+${rest},ctrl+${rest}` : rest
		})
		.join(',')
}
