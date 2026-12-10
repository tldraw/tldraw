import { atom, Editor, TLShape, Tldraw, TldrawUiButton, toRichText, useValue } from 'tldraw'
import 'tldraw/tldraw.css'
import './permissions-own-shapes.css'

// There's a guide at the bottom of this file!

// [1]
const USERS = ['Alice', 'Bob']
const currentUser = atom('current user', 'Alice')

function UserSwitcher() {
	const user = useValue(currentUser)
	return (
		<div className="tlui-menu permissions-controls">
			{USERS.map((name) => (
				<TldrawUiButton
					key={name}
					type={user === name ? 'primary' : 'normal'}
					onClick={() => currentUser.set(name)}
				>
					{name}
				</TldrawUiButton>
			))}
		</div>
	)
}

// [2]
function isOwnShape(shape: TLShape) {
	return shape.meta.owner === currentUser.get()
}

function handleMount(editor: Editor) {
	// [3]
	editor.sideEffects.registerBeforeCreateHandler('shape', (shape, source) => {
		if (source !== 'user') return shape
		return { ...shape, meta: { ...shape.meta, owner: currentUser.get() } }
	})

	// [4]
	const removeHandlers = [
		editor.registerPermissionHandler('update-shapes', (data) => {
			const shapes = data?.shapes ?? editor.getSelectedShapes()
			return shapes.every(isOwnShape)
		}),
		editor.registerPermissionHandler('delete-shapes', (data) => {
			const shapes = data?.shapes ?? editor.getSelectedShapes()
			return shapes.every(isOwnShape)
		}),
	]

	// [5]
	USERS.forEach((name, i) => {
		currentUser.set(name)
		editor.createShape({
			type: 'geo',
			x: 100 + i * 260,
			y: 100,
			props: { w: 200, h: 120, richText: toRichText(`${name}'s shape`) },
		})
	})
	currentUser.set(USERS[0])

	return () => removeHandlers.forEach((remove) => remove())
}

export default function PermissionsOwnShapesExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw onMount={handleMount} components={{ TopPanel: UserSwitcher }} />
		</div>
	)
}

/*
[1]
A stand-in for your auth system. The current user is in an atom, so anything that reads it
reactively, such as `editor.can()`, updates when it changes.

[2]
The rule. Because it reads `currentUser` with `.get()`, every `editor.can()` call that runs it
depends on the atom, and the UI updates when you switch users.

[3]
Record who created each shape. Every shape that this user creates gets their id, also a
duplicate or a paste of another user's shape, so the copy belongs to the user who made it.
Shapes from other clients (`source` is `remote`) keep their owner. A real app would use
`editor.getAttributionUserId()` with a `TLUserStore`; see the attribution example.

[4]
Register one handler for each permission. A caller can leave out the data, for example when a
menu asks about the action before it knows the shapes, so a handler must work without it. Here we
fall back to the selection. `registerPermissionHandler` returns a function that removes the
handler; we call them when the editor unmounts.

[5]
Seed one shape for each user: we switch the current user so that the side effect stamps each
shape. `createShape` itself is not blocked by the handlers: they only change what the UI offers.
*/
