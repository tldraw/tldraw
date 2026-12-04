/*!
 * `splitKbd` and the form-input filter pattern in `shouldSkipEvent` (including its list of non-text
 * INPUT types) are adapted from hotkeys-js.
 *
 * MIT License: https://github.com/jaywcjlove/hotkeys-js/blob/master/LICENSE
 * Copyright (c) 2015-present, Kenny Wong
 * Copyright (c) 2011-2013 Thomas Fuchs (https://github.com/madrobby/keymaster)
 * Source: https://github.com/jaywcjlove/hotkeys-js
 */
import { computed } from '@tldraw/state'
import type { Editor } from '../../editor/Editor'
import { preventDefault } from '../../utils/dom'
import { defineCapability, definePlugin } from '../plugin'
import { commandsCapability, keybindingSlot } from './commands'

/**
 * The editor's keyboard shortcut listener. It runs the commands in {@link keybindingSlot}, and
 * calls the handlers that other code registers for keys that are not commands, such as tool
 * shortcuts.
 *
 * @public
 */
export interface TLKeyboardShortcuts {
	/**
	 * Call these handlers when the keys are pressed or released while the editor has focus.
	 * `keys` uses the format of a `kbd` string, for example `'cmd+z,ctrl+z'`. Returns a function
	 * that removes the handlers. The handlers decide whether to prevent the browser default.
	 */
	register(keys: string, onKeyDown?: KbdHandler, onKeyUp?: KbdHandler): () => void
}

/** @public */
export const keyboardShortcutsCapability =
	defineCapability<TLKeyboardShortcuts>('keyboardShortcuts')

/**
 * Listens for keyboard shortcuts on the editor's document and runs the commands that are bound to
 * them in {@link keybindingSlot}. It needs a DOM. An app with its own UI keeps every command
 * shortcut, because nothing here depends on the tldraw UI.
 *
 * A binding does nothing while the editor does not have focus, while focus is in a text field,
 * and while {@link areShortcutsDisabled} is true. A binding for a command that does not allow
 * readonly does not match while the editor is readonly, so the browser default runs.
 *
 * @public
 */
export const keyboardShortcutsPlugin = definePlugin({
	id: 'keyboardShortcuts',
	requires: { commands: commandsCapability },
	provides: { keyboardShortcuts: keyboardShortcutsCapability },
	setup(ctx, { commands }) {
		const { editor } = ctx
		const registered: Registration[] = []

		const commandRegistrations = computed('command keybindings', () =>
			editor.plugins.list(keybindingSlot).map((binding): Registration & { command: string } => ({
				command: binding.command,
				parsed: parseKbd(binding.keys),
				onKeyDown(event) {
					if (areShortcutsDisabled(editor)) return
					preventDefault(event)
					commands.run(binding.command, 'kbd')
				},
			}))
		)

		// A binding for a command that is missing, or that can't run while readonly, is left out,
		// so its keys fall through to the browser.
		function getRegistry(): Registration[] {
			const readonly = editor.getIsReadonly()
			const bound = commandRegistrations.get().filter((reg) => {
				const command = commands.get(reg.command)
				return command && (!readonly || command.readonlyOk)
			})
			return [...bound, ...registered]
		}

		// Track which registration each physically-held key first triggered, keyed by
		// `event.code`. While a key is held down, releasing a modifier should not let the
		// auto-repeat keydown events trigger an adjacent shortcut (e.g. releasing shift while
		// still holding shift+q shouldn't start firing the plain `q` shortcut). The same
		// registration is still allowed to repeat (e.g. holding `=` to keep zooming).
		const heldKeyRegistrations = new Map<string, Registration>()

		const handleKeyDown = (e: KeyboardEvent) => {
			if (!editor.getInstanceState().isFocused) return
			if (shouldSkipEvent(e)) return
			const code = e.code
			for (const reg of getRegistry()) {
				if (!reg.onKeyDown) continue
				for (const p of reg.parsed) {
					if (matchesEvent(e, p)) {
						if (code) {
							// We only guard auto-repeat events. A fresh keypress (`e.repeat` is
							// false) is always free to trigger whatever it matches, even on the same
							// physical key — e.g. cmd+z (undo) then cmd+shift+z (redo), where macOS
							// swallows the `z` keyup while cmd stays held, so we can't rely on keyup
							// to clear the previous registration.
							if (e.repeat) {
								const prev = heldKeyRegistrations.get(code)
								// The held key already triggered a different shortcut; don't fall back
								// to this one (or anything else) just because a modifier was released.
								if (prev && prev !== reg) return
							} else {
								heldKeyRegistrations.set(code, reg)
							}
						}
						reg.onKeyDown(e)
						break
					}
				}
			}
		}

		const handleKeyUp = (e: KeyboardEvent) => {
			// Always release the held-key tracking, even for events we'd otherwise skip (e.g. the
			// key was released after focus moved into a text input), so a stale entry can't block
			// later shortcuts.
			if (e.code) heldKeyRegistrations.delete(e.code)
			if (!editor.getInstanceState().isFocused) return
			if (shouldSkipEvent(e)) return
			for (const reg of getRegistry()) {
				if (!reg.onKeyUp) continue
				for (const p of reg.parsed) {
					if (matchesEvent(e, p)) {
						reg.onKeyUp(e)
						break
					}
				}
			}
		}

		const body = editor.getContainerDocument().body
		body.addEventListener('keydown', handleKeyDown, { signal: ctx.signal })
		body.addEventListener('keyup', handleKeyUp, { signal: ctx.signal })

		const keyboardShortcuts: TLKeyboardShortcuts = {
			register(keys, onKeyDown, onKeyUp) {
				const parsed = parseKbd(keys)
				if (parsed.length === 0) return () => {}
				const reg: Registration = { parsed, onKeyDown, onKeyUp }
				registered.push(reg)
				return () => {
					const index = registered.indexOf(reg)
					if (index !== -1) registered.splice(index, 1)
				}
			},
		}
		return { keyboardShortcuts }
	},
})

/**
 * Whether keyboard shortcuts are off now: a menu is open, a shape is being edited, the editor
 * crashed, or the user turned shortcuts off.
 *
 * @internal
 */
export function areShortcutsDisabled(editor: Editor) {
	return isShortcutContextBlocked(editor) || !editor.user.getAreKeyboardShortcutsEnabled()
}

/**
 * Whether the editor is in a state where shortcuts must not run, whatever the user preference.
 *
 * @internal
 */
export function isShortcutContextBlocked(editor: Editor) {
	return (
		editor.menus.hasAnyOpenMenus() ||
		editor.getEditingShapeId() !== null ||
		editor.getCrashingError()
	)
}

/**
 * Split a kbd string on commas, treating an empty entry produced by "x,," as a literal trailing
 * comma on the previous entry.
 *
 * @internal
 */
export function splitKbd(key: string) {
	if (!key) return []
	const keys = key.split(',')
	let index = keys.lastIndexOf('')

	for (; index >= 0; ) {
		keys[index - 1] += ','
		keys.splice(index, 1)
		index = keys.lastIndexOf('')
	}

	return keys
}

// kbd parsing & native event matching
// -----------------------------------
// We deliberately do NOT use `event.code` (physical key position) for primary matching.
// Doing so breaks alternative Latin keyboard layouts (Dvorak, Colemak, AZERTY) because
// `event.code` always reflects the US-QWERTY position regardless of what the user typed.
// Instead we match the typed character (`event.key`) and only fall back to `event.code` for
// non-Latin layouts (Cyrillic, Greek, etc.) and macOS Option-letter dead-key combinations,
// where `event.key` is a non-ASCII glyph.

/**
 * @internal
 */
export interface ParsedKbd {
	key: string
	shift: boolean
	alt: boolean
	ctrl: boolean
	meta: boolean
}

/** @public */
export type KbdHandler = (event: KeyboardEvent) => void

interface Registration {
	parsed: ParsedKbd[]
	onKeyDown?: KbdHandler
	onKeyUp?: KbdHandler
}

const MODIFIER_ALIASES: Record<string, 'shift' | 'alt' | 'ctrl' | 'meta'> = {
	shift: 'shift',
	'⇧': 'shift',
	alt: 'alt',
	option: 'alt',
	'⌥': 'alt',
	ctrl: 'ctrl',
	control: 'ctrl',
	'⌃': 'ctrl',
	cmd: 'meta',
	command: 'meta',
	meta: 'meta',
	'⌘': 'meta',
}

// Aliases for named keys. Values match the lowercased `event.key` for that key.
const KEY_ALIASES: Record<string, string> = {
	'⌫': 'backspace',
	'↩': 'enter',
	return: 'enter',
	esc: 'escape',
	del: 'delete',
	ins: 'insert',
	left: 'arrowleft',
	right: 'arrowright',
	up: 'arrowup',
	down: 'arrowdown',
	space: ' ',
}

// When shift is held, `event.key` reports the shifted character (e.g. '<' for shift+,).
// Map those back so a `shift+,` shortcut definition matches.
const SHIFT_KEY_TO_BASE: Record<string, string> = {
	'<': ',',
	'>': '.',
	'?': '/',
	':': ';',
	'"': "'",
	'{': '[',
	'}': ']',
	'|': '\\',
	_: '-',
	'+': '=',
	'~': '`',
	'!': '1',
	'@': '2',
	'#': '3',
	$: '4',
	'%': '5',
	'^': '6',
	'&': '7',
	'*': '8',
	'(': '9',
	')': '0',
}

// Physical key code -> US-QWERTY-equivalent character. Used as a fallback when `event.key`
// is non-ASCII (Cyrillic, Greek, macOS Option dead-keys, etc.).
const PHYSICAL_KEY_MAP: Record<string, string> = {
	KeyA: 'a',
	KeyB: 'b',
	KeyC: 'c',
	KeyD: 'd',
	KeyE: 'e',
	KeyF: 'f',
	KeyG: 'g',
	KeyH: 'h',
	KeyI: 'i',
	KeyJ: 'j',
	KeyK: 'k',
	KeyL: 'l',
	KeyM: 'm',
	KeyN: 'n',
	KeyO: 'o',
	KeyP: 'p',
	KeyQ: 'q',
	KeyR: 'r',
	KeyS: 's',
	KeyT: 't',
	KeyU: 'u',
	KeyV: 'v',
	KeyW: 'w',
	KeyX: 'x',
	KeyY: 'y',
	KeyZ: 'z',
	Digit0: '0',
	Digit1: '1',
	Digit2: '2',
	Digit3: '3',
	Digit4: '4',
	Digit5: '5',
	Digit6: '6',
	Digit7: '7',
	Digit8: '8',
	Digit9: '9',
	Comma: ',',
	Period: '.',
	Slash: '/',
	Semicolon: ';',
	Quote: "'",
	BracketLeft: '[',
	BracketRight: ']',
	Backslash: '\\',
	Minus: '-',
	Equal: '=',
	Backquote: '`',
}

/**
 * @internal
 */
export function parseKbd(kbd: string): ParsedKbd[] {
	const out: ParsedKbd[] = []
	for (const shortcut of splitKbd(kbd.replace(/\s/g, ''))) {
		const parsed = parseShortcut(shortcut)
		if (parsed) out.push(parsed)
	}
	return out
}

function parseShortcut(shortcut: string): ParsedKbd | null {
	const result: ParsedKbd = {
		key: '',
		shift: false,
		alt: false,
		ctrl: false,
		meta: false,
	}

	let modifierParts: string[]
	let keyPart: string
	// Only a single-character token binds (`[[+]]`). Longer ones like `[[Tab]]` are display-only
	// labels in the shortcuts dialog and must not start capturing real keys. Prefix must be empty
	// or end in `+` so `cmd[[+]]` stays malformed.
	const atomic = /^(?:(.*)\+)?\[\[([^\]])\]\]$/.exec(shortcut)
	if (atomic) {
		modifierParts = atomic[1] ? atomic[1].split('+') : []
		keyPart = atomic[2]
	} else if (shortcut.includes('[[')) {
		// Anything else containing `[[` is a malformed atomic token; never let it become a junk key.
		return null
	} else if (shortcut === '+' || shortcut.endsWith('++')) {
		// `cmd++` is the `+` key. A single trailing `+` (`alt+shift+`, what the legacy `?`
		// marker leaves behind) must stay unregistered, so only a doubled `+` counts.
		modifierParts = shortcut.slice(0, -2).split('+')
		keyPart = '+'
	} else {
		modifierParts = shortcut.split('+')
		keyPart = modifierParts.pop() ?? ''
	}

	for (const part of modifierParts) {
		const modAlias = MODIFIER_ALIASES[part.toLowerCase()]
		if (modAlias) result[modAlias] = true
		// silently drop unknown leading parts
	}

	if (!keyPart) return null

	let key = keyPart.toLowerCase()
	if (KEY_ALIASES[key]) key = KEY_ALIASES[key]
	// getEventKey normalizes a shifted event through the same table, so `shift+:` can only ever
	// match if it is stored as `shift+;`.
	if (result.shift && SHIFT_KEY_TO_BASE[key]) key = SHIFT_KEY_TO_BASE[key]
	result.key = key
	return result
}

function getEventKey(e: KeyboardEvent): string {
	let key = e.key.toLowerCase()
	if (e.shiftKey && SHIFT_KEY_TO_BASE[key]) {
		key = SHIFT_KEY_TO_BASE[key]
	}
	return key
}

function matchesEvent(e: KeyboardEvent, parsed: ParsedKbd): boolean {
	if (e.shiftKey !== parsed.shift) return false
	if (e.altKey !== parsed.alt) return false
	if (e.ctrlKey !== parsed.ctrl) return false
	if (e.metaKey !== parsed.meta) return false

	// With shift held, match number-row digits by physical position rather than the typed glyph: the
	// digit keys sit in the same place on every Latin layout, but their shifted glyph varies
	// (shift+2 is '@' on US, '"' on British PC and German), so glyph matching misses them. Returning
	// here also stops a digit press from matching a symbol shortcut that shares its glyph — on
	// German, shift+0 types '=', which must run zoom-to-100, not the '=' zoom-in shortcut it would
	// otherwise alias to. Unshifted presses keep glyph matching, because layouts put real symbol
	// shortcuts on the number row: AZERTY types '-' on Digit6, and that must still zoom out.
	if (e.shiftKey) {
		const digitCode = /^Digit([0-9])$/.exec(e.code)
		if (digitCode) return parsed.key === digitCode[1]
	}

	const eventKey = getEventKey(e)
	if (eventKey === parsed.key) return true

	// Fallback for non-Latin layouts (Cyrillic, Greek, etc.) and macOS Option dead-keys,
	// where event.key is a non-ASCII glyph that wouldn't match any of our shortcut keys.
	// We re-derive the intended key from event.code's US-QWERTY equivalent. Importantly,
	// we only use this fallback when event.key is non-ASCII so that Dvorak/Colemak/AZERTY
	// users — whose event.key IS the Latin character they typed — keep getting the right match.
	if (eventKey.length === 1 && /^[\x20-\x7e]$/.test(eventKey)) return false
	const codeKey = PHYSICAL_KEY_MAP[e.code]
	return codeKey === parsed.key
}

function shouldSkipEvent(e: KeyboardEvent): boolean {
	if (e.isComposing) return true
	const target = e.target as HTMLElement | null
	if (!target) return false
	if (target.isContentEditable) return true
	const tagName = target.tagName
	if (tagName === 'SELECT') return true
	if (tagName === 'TEXTAREA') {
		return !(target as HTMLTextAreaElement).readOnly
	}
	if (tagName === 'INPUT') {
		const input = target as HTMLInputElement
		// Form inputs that don't accept text input should not block shortcuts.
		if (
			['checkbox', 'radio', 'range', 'button', 'file', 'reset', 'submit', 'color'].includes(
				input.type
			)
		) {
			return false
		}
		return !input.readOnly
	}
	return false
}
