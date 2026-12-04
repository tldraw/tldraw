import {
	TldrawEditor,
	atom,
	beforeCommandSlot,
	commandSlot,
	commandsCapability,
	createShapeId,
	createTldrawPlugins,
	definePlugin,
	keybindingSlot,
	useEditor,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'

// There's a guide at the bottom of this file!

// [1]
const addNotePlugin = definePlugin({
	id: 'addNote',
	setup(ctx) {
		const { editor } = ctx
		ctx.contribute(commandSlot, {
			id: 'add-note',
			label: 'Add note',
			run() {
				const { x, y } = editor.getViewportPageBounds().center
				editor.markHistoryStoppingPoint('add note')
				editor.createShape({ id: createShapeId(), type: 'note', x: x - 100, y: y - 100 })
			},
		})
		ctx.contribute(keybindingSlot, { keys: 'n', command: 'add-note' })
	},
})

// [2]
const commandLog = atom<string[]>('command log', [])
const logPlugin = definePlugin({
	id: 'commandLog',
	setup(ctx) {
		ctx.contribute(beforeCommandSlot, (allowed, command, source) => {
			if (allowed) commandLog.update((log) => [`${command.id} (${source})`, ...log].slice(0, 5))
			return allowed
		})
	},
})

const plugins = [...createTldrawPlugins(), addNotePlugin, logPlugin]

export default function CommandsExample() {
	return (
		<div className="tldraw__editor">
			<TldrawEditor plugins={plugins} initialState="select">
				<Toolbar />
			</TldrawEditor>
		</div>
	)
}

// [3]
const BUTTONS = ['undo', 'redo', 'select-all', 'zoom-in', 'zoom-out', 'zoom-to-fit', 'add-note']

function Toolbar() {
	const editor = useEditor()
	const commands = editor.plugins.get(commandsCapability)
	const enabled = useValue('enabled commands', () => BUTTONS.map((id) => commands.can(id)), [
		commands,
	])
	const log = useValue(commandLog)

	return (
		<div style={{ position: 'absolute', top: 8, left: 8, zIndex: 1000, pointerEvents: 'all' }}>
			<div style={{ display: 'flex', gap: 4 }}>
				{BUTTONS.map((id, i) => (
					<button key={id} disabled={!enabled[i]} onClick={() => commands.run(id, 'toolbar')}>
						{id}
					</button>
				))}
			</div>
			<pre style={{ fontSize: 11, margin: '8px 0 0' }}>{log.join('\n')}</pre>
		</div>
	)
}

/*
[1]
A plugin contributes a command and its default keys. The command has no UI: `run` does the work,
and an optional `can` says when it may run. The keyboard shortcuts plugin, which is one of the
default plugins, runs the command when `n` is pressed on the canvas.

[2]
`beforeCommandSlot` sees every command before it runs, from any source: a button, a key or code.
Return `false` to cancel it. Here it only records the last five commands.

[3]
The toolbar runs commands by id, and disables a button when `commands.can(id)` is false. The
check is reactive, so `undo` turns on after you add a note. The built-in commands come from the
plugins that own them: `undo` and `redo` from the commands plugin, `select-all` from selection and
the zoom commands from the camera.
*/
