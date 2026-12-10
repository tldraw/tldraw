import {
	atom,
	Editor,
	pagePermissions,
	react,
	TLCreateShapePartial,
	Tldraw,
	TldrawUiButton,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import './permissions-roles.css'

// There's a guide at the bottom of this file!

// [1]
const ROLES = ['viewer', 'contributor', 'editor', 'admin'] as const
type Role = (typeof ROLES)[number]
const currentRole = atom<Role>('current role', 'contributor')

function RolePicker() {
	const role = useValue(currentRole)
	return (
		<div className="tlui-menu permissions-controls">
			{ROLES.map((name) => (
				<TldrawUiButton
					key={name}
					type={role === name ? 'primary' : 'normal'}
					onClick={() => currentRole.set(name)}
				>
					{name[0].toUpperCase() + name.slice(1)}
				</TldrawUiButton>
			))}
		</div>
	)
}

// [2]
function onlyNotes(shapes: Pick<TLCreateShapePartial, 'type'>[] | undefined) {
	if (currentRole.get() !== 'contributor') return true
	return shapes !== undefined && shapes.every((shape) => shape.type === 'note')
}

function handleMount(editor: Editor) {
	// [3]
	const stopReadonlySync = react('sync readonly with role', () => {
		const isReadonly = currentRole.get() === 'viewer'
		editor.updateInstanceState({ isReadonly })
	})

	const removeHandlers = [
		// [4]
		editor.registerPermissionHandler('create-shapes', (data) => onlyNotes(data?.shapes)),
		editor.registerPermissionHandler('update-shapes', (data) =>
			onlyNotes(data?.shapes ?? editor.getSelectedShapes())
		),
		editor.registerPermissionHandler('delete-shapes', (data) =>
			onlyNotes(data?.shapes ?? editor.getSelectedShapes())
		),
		// [5]
		...pagePermissions.map((permission) =>
			editor.registerPermissionHandler(permission, () => currentRole.get() === 'admin')
		),
	]

	return () => {
		stopReadonlySync()
		removeHandlers.forEach((remove) => remove())
	}
}

export default function PermissionsRolesExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw onMount={handleMount} components={{ TopPanel: RolePicker }} />
		</div>
	)
}

/*
[1]
A stand-in for the role your server gives the user. It is in an atom so that handlers that read
it are reactive.

[2]
The contributor rule: every shape must be a sticky note. When the caller does not send the
shapes, we cannot check them, so we reject. For example, paste asks `create-shapes` without data,
so a contributor cannot paste.

[3]
A viewer gets a read-only editor. This is the usual way to give a user no write access: the
editor hides the editing tools and ignores editing commands, so no handler is necessary.

[4]
The same rule for create, update and delete. For update and delete, a caller that does not send
data is asking about the selection.

[5]
`pagePermissions` lists `create-pages`, `update-pages` and `delete-pages`. Only an admin can add,
rename, move or delete pages.
*/
