import { useMemo, useRef } from 'react'
import {
	atom,
	Editor,
	react,
	TLComponents,
	Tldraw,
	TldrawUiButton,
	TLOnBeforeCommit,
	TLUiOverrides,
	TLUiToolItem,
	useEditor,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import { RejectionToasts } from '../../../permissions-fixtures/demo'
import '../../../permissions-fixtures/permissions.css'

const ROLES = {
	editor: 'Editor',
	diagrammer: 'Diagrammer',
	viewer: 'Viewer',
} as const
type Role = keyof typeof ROLES

const DIAGRAM_SHAPES = new Set(['geo', 'arrow', 'text'])
const SHAPE_LIMIT = 8

const currentRole = atom<Role>('role', 'diagrammer')
const hideDeniedTools = atom('hide denied tools', false)

// [1]
function roleAllows(role: Role, type: string) {
	if (role === 'editor') return true
	if (role === 'diagrammer') return DIAGRAM_SHAPES.has(type)
	return false
}

function roleReason(role: Role) {
	return role === 'viewer'
		? 'A viewer cannot add shapes'
		: 'A diagrammer can only add geo shapes, arrows and text'
}

const LIMIT_REASON = `This page has ${SHAPE_LIMIT} shapes. Delete one to add another.`

// [2]
function registerChecks(editor: Editor) {
	const stopReadonly = react('viewers are read-only', () => {
		editor.updateInstanceState({ isReadonly: currentRole.get() === 'viewer' })
	})
	const removeRoleCheck = editor.registerPermissionHandler('create-shapes', (data) => {
		const role = currentRole.get()
		if (!data) return role !== 'viewer'
		return (
			data.shapes.every((shape) => roleAllows(role, shape.type)) || { reason: roleReason(role) }
		)
	})
	const removeLimitCheck = editor.registerPermissionHandler(
		'create-shapes',
		() => editor.getCurrentPageShapeIds().size < SHAPE_LIMIT || { reason: LIMIT_REASON }
	)
	return () => {
		stopReadonly()
		removeRoleCheck()
		removeLimitCheck()
	}
}

// [3]
function makeOnBeforeCommit(getEditor: () => Editor | null): TLOnBeforeCommit {
	return ({ diff }) => {
		const added = Object.values(diff.added).filter((record) => record.typeName === 'shape')
		if (added.length === 0) return true
		const role = currentRole.get()
		if (!added.every((shape) => roleAllows(role, shape.type))) return { reason: roleReason(role) }
		const editor = getEditor()
		if (editor && editor.getCurrentPageShapeIds().size > SHAPE_LIMIT)
			return { reason: LIMIT_REASON }
		return true
	}
}

// [4]
const TOOL_SHAPES: Record<string, string[]> = {
	draw: ['draw'],
	arrow: ['arrow'],
	text: ['text'],
	note: ['note'],
	asset: ['image', 'video'],
	embed: ['embed'],
	line: ['line'],
	frame: ['frame'],
	highlight: ['highlight'],
}

function shapesOf(tool: TLUiToolItem) {
	return tool.meta?.geo ? ['geo'] : (TOOL_SHAPES[tool.id] ?? [])
}

const ACTION_SHAPES: Record<string, string[]> = {
	'insert-media': ['image', 'video'],
	'insert-embed': ['embed'],
}

// [5]
function hiddenFor(types: string[]) {
	return hideDeniedTools.get() && !types.every((type) => roleAllows(currentRole.get(), type))
}

const overrides: TLUiOverrides = {
	tools(_editor, tools) {
		for (const [id, tool] of Object.entries(tools)) {
			const types = shapesOf(tool)
			tools[id] = {
				...tool,
				isAvailable: (editor) => (tool.isAvailable?.(editor) ?? true) && !hiddenFor(types),
			}
		}
		return tools
	},
	actions(_editor, actions) {
		for (const [id, types] of Object.entries(ACTION_SHAPES)) {
			const action = actions[id]
			if (!action) continue
			actions[id] = {
				...action,
				isAvailable: (editor) => (action.isAvailable?.(editor) ?? true) && !hiddenFor(types),
			}
		}
		return actions
	},
}

function Controls() {
	const editor = useEditor()
	const role = useValue(currentRole)
	const hide = useValue(hideDeniedTools)
	const count = useValue('shape count', () => editor.getCurrentPageShapeIds().size, [editor])
	return (
		<div className="tlui-menu permissions-panel">
			<span>Role</span>
			{(Object.keys(ROLES) as Role[]).map((id) => (
				<TldrawUiButton
					key={id}
					type="normal"
					isActive={role === id}
					onClick={() => currentRole.set(id)}
				>
					{ROLES[id]}
				</TldrawUiButton>
			))}
			<span className="permissions-hint">|</span>
			<span>Tools the role cannot use</span>
			<TldrawUiButton type="normal" isActive={!hide} onClick={() => hideDeniedTools.set(false)}>
				Disable (default)
			</TldrawUiButton>
			<TldrawUiButton type="normal" isActive={hide} onClick={() => hideDeniedTools.set(true)}>
				Hide (app override)
			</TldrawUiButton>
			<span className="permissions-hint">
				{count} of {SHAPE_LIMIT} shapes
			</span>
			<RejectionToasts />
		</div>
	)
}

const components: TLComponents = { TopPanel: Controls }

export default function HideOrDisableToolsExample() {
	const editorRef = useRef<Editor | null>(null)
	const onBeforeCommit = useMemo(() => makeOnBeforeCommit(() => editorRef.current), [])

	return (
		<div className="tldraw__editor">
			<Tldraw
				persistenceKey="permissions-hide-or-disable-tools"
				onBeforeCommit={onBeforeCommit}
				overrides={overrides}
				components={components}
				onMount={(editor) => {
					editorRef.current = editor
					const unregister = registerChecks(editor)
					return () => {
						unregister()
						editorRef.current = null
					}
				}}
			/>
		</div>
	)
}

/*
[1]
The role is a permanent limit: nothing that the user does on the board changes it. A diagrammer can
add geo shapes, arrows and text. A viewer can add nothing.

[2]
Two kinds of limit, two handlers. The first one is the role. The second one is the page's state: the
user can add a shape again after they delete one. The toolbar asks both handlers through
`editor.can('create-shapes')`, and a tool is enabled only when all handlers allow it.

The viewer does not use a handler. A viewer is read-only, and read-only mode already removes the
editing tools and menu items. Keep read-only mode for a user who can change nothing, and use
permissions for the finer limits on top of it.

[3]
The handlers only tell the UI. `onBeforeCommit` enforces the same two limits on every change, so a
paste or a call to the editor API cannot go around them. The editor runs it after it applies the
change, so the page already holds the new shapes.

[4]
The SDK default is to disable a tool that a permission rejects. It cannot know whether the rejection
is permanent, so it keeps the tool in place. Your app knows: here, the role is permanent and the
shape limit is not. Choose "Hide" to remove the tools that the role can never use, and keep the
default for the shape limit. Fill the page to see the remaining tools become disabled, not hidden.

[5]
Tools and actions both have `isAvailable`. The toolbar and menus hide an item while it returns
false, and they check it again when the atoms that it reads change. So one overrides object is
enough: switch the role or the "Hide" option and the toolbar follows.
*/
