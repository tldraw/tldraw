import { createShapeId } from '@tldraw/tlschema'
import { vi } from 'vitest'
import type { Editor } from '../../editor/Editor'
import { createCorePlugins } from '../corePlugins'
import { createEditor } from '../createEditor'
import { TLPlugin, definePlugin } from '../plugin'
import { beforeCommandSlot, commandSlot, commandsCapability, keybindingSlot } from './commands'
import { keyboardShortcutsCapability, keyboardShortcutsPlugin } from './keyboardShortcuts'
import { approximateTextMeasurementPlugin } from './textMeasurement'

const editors: Editor[] = []
afterEach(() => {
	for (const editor of editors.splice(0)) editor.dispose()
	document.body.innerHTML = ''
})

function makeEditor(...plugins: TLPlugin[]) {
	const container = document.createElement('div')
	document.body.appendChild(container)
	const editor = createEditor({
		plugins: [...createCorePlugins(), approximateTextMeasurementPlugin(), ...plugins],
		getContainer: () => container,
	})
	editors.push(editor)
	editor.updateInstanceState({ isFocused: true })
	return { editor, commands: editor.plugins.get(commandsCapability) }
}

function createCounter(id = 'count') {
	const state = { runs: [] as string[], allowed: true }
	const plugin = definePlugin({
		id: 'counter',
		setup(ctx) {
			ctx.contribute(commandSlot, {
				id,
				label: 'action.count',
				can: () => state.allowed,
				run: (source) => void state.runs.push(source),
			})
			ctx.contribute(keybindingSlot, { keys: 'shift+k', command: id })
		},
	})
	return { state, plugin }
}

function press(key: string, init: KeyboardEventInit = {}) {
	const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
	document.body.dispatchEvent(event)
	return event
}

describe('commands', () => {
	it('runs a command that a plugin contributes, and emits it', () => {
		const { state, plugin } = createCounter()
		const { editor, commands } = makeEditor(plugin)
		const onCommand = vi.fn()
		editor.on('command', onCommand)

		expect(commands.run('count', 'toolbar')).toBe(true)
		expect(state.runs).toEqual(['toolbar'])
		expect(onCommand).toHaveBeenCalledWith({ id: 'count', source: 'toolbar' })
	})

	it("does not run a command whose can() is false, or one that doesn't exist", () => {
		const { state, plugin } = createCounter()
		const { commands } = makeEditor(plugin)
		state.allowed = false

		expect(commands.can('count')).toBe(false)
		expect(commands.run('count')).toBe(false)
		expect(commands.run('missing')).toBe(false)
		expect(state.runs).toEqual([])
	})

	it('lets a beforeCommand contribution cancel a command', () => {
		const { state, plugin } = createCounter()
		const seen: string[] = []
		const guard = definePlugin({
			id: 'guard',
			setup(ctx) {
				ctx.contribute(beforeCommandSlot, (allowed, command, source) => {
					seen.push(`${command.id}:${source}`)
					return allowed && source !== 'agent'
				})
			},
		})
		const { commands } = makeEditor(plugin, guard)

		expect(commands.run('count', 'agent')).toBe(false)
		expect(commands.run('count', 'menu')).toBe(true)
		expect(state.runs).toEqual(['menu'])
		expect(seen).toEqual(['count:agent', 'count:menu'])
	})

	it('blocks commands that do not allow readonly while the editor is readonly', () => {
		const { state, plugin } = createCounter()
		const { editor, commands } = makeEditor(plugin)
		editor.updateInstanceState({ isReadonly: true })

		expect(commands.run('count')).toBe(false)
		// The zoom commands allow readonly.
		expect(commands.can('zoom-in')).toBe(true)
		expect(state.runs).toEqual([])
	})

	it('throws when two plugins contribute the same command id', () => {
		const a = createCounter('same')
		const b = createCounter('same')
		const { commands } = makeEditor(a.plugin, { ...b.plugin, id: 'counter2' })
		expect(() => commands.get('same')).toThrow('Two plugins contribute a command with id "same"')
	})

	it('runs the built-in history and selection commands without any UI', () => {
		const { editor, commands } = makeEditor()
		const id = createShapeId('a')
		editor.markHistoryStoppingPoint()
		editor.createShape({ id, type: 'group', x: 0, y: 0 })
		expect(commands.can('redo')).toBe(false)

		expect(commands.run('undo')).toBe(true)
		expect(editor.getShape(id)).toBeUndefined()
		expect(commands.run('redo')).toBe(true)
		expect(editor.getShape(id)).toBeDefined()
	})
})

describe('keyboardShortcutsPlugin', () => {
	it('runs a bound command from its keys and prevents the browser default', () => {
		const { state, plugin } = createCounter()
		makeEditor(plugin, keyboardShortcutsPlugin)

		const event = press('K', { shiftKey: true, code: 'KeyK' })
		expect(state.runs).toEqual(['kbd'])
		expect(event.defaultPrevented).toBe(true)
	})

	it('does nothing while the editor does not have focus', () => {
		const { state, plugin } = createCounter()
		const { editor } = makeEditor(plugin, keyboardShortcutsPlugin)
		editor.updateInstanceState({ isFocused: false })

		expect(press('K', { shiftKey: true }).defaultPrevented).toBe(false)
		expect(state.runs).toEqual([])
	})

	it('lets the browser default run for a command that is blocked by readonly', () => {
		const { state, plugin } = createCounter()
		const { editor } = makeEditor(plugin, keyboardShortcutsPlugin)
		editor.updateInstanceState({ isReadonly: true })

		expect(press('K', { shiftKey: true }).defaultPrevented).toBe(false)
		expect(state.runs).toEqual([])
	})

	it('calls handlers that other code registers for keys that are not commands', () => {
		const { editor } = makeEditor(keyboardShortcutsPlugin)
		const shortcuts = editor.plugins.get(keyboardShortcutsCapability)
		const onKeyDown = vi.fn()
		const unregister = shortcuts.register('q', onKeyDown)

		press('q', { code: 'KeyQ' })
		expect(onKeyDown).toHaveBeenCalledTimes(1)
		unregister()
		press('q', { code: 'KeyQ' })
		expect(onKeyDown).toHaveBeenCalledTimes(1)
	})

	it('does not let a held key fall through to a different shortcut when a modifier is released', () => {
		const { state, plugin } = createCounter()
		const { editor } = makeEditor(plugin, keyboardShortcutsPlugin)
		const shortcuts = editor.plugins.get(keyboardShortcutsCapability)
		const plainK = vi.fn()
		shortcuts.register('k', plainK)

		press('K', { shiftKey: true, code: 'KeyK' })
		// Shift is released while K is still held: the repeat must not run the plain `k` handler.
		press('k', { code: 'KeyK', repeat: true })
		expect(state.runs).toEqual(['kbd'])
		expect(plainK).not.toHaveBeenCalled()
	})
})
