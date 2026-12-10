import {
	atom,
	DefaultColorStyle,
	Editor,
	TLShape,
	Tldraw,
	TldrawUiButton,
	useEditor,
	useValue,
} from 'tldraw'
import 'tldraw/tldraw.css'
import './permissions-custom.css'

// There's a guide at the bottom of this file!

// [1]
declare module '@tldraw/tlschema' {
	interface TLPermissions {
		'approve-shapes': { shapes: TLShape[] }
	}
}

const isReviewer = atom('is reviewer', false)

function isApproved(shape: TLShape) {
	return shape.meta.approved === true
}

// [2]
function Controls() {
	const editor = useEditor()
	const reviewer = useValue(isReviewer)
	const canApprove = useValue(
		'can approve',
		() => editor.can('approve-shapes', { shapes: editor.getSelectedShapes() }),
		[editor]
	)

	return (
		<div className="tlui-menu permissions-controls">
			<TldrawUiButton type={reviewer ? 'normal' : 'primary'} onClick={() => isReviewer.set(false)}>
				Writer
			</TldrawUiButton>
			<TldrawUiButton type={reviewer ? 'primary' : 'normal'} onClick={() => isReviewer.set(true)}>
				Reviewer
			</TldrawUiButton>
			<TldrawUiButton type="normal" disabled={!canApprove} onClick={() => approve(editor)}>
				Approve
			</TldrawUiButton>
		</div>
	)
}

// [3]
function approve(editor: Editor) {
	const shapes = editor.getSelectedShapes()
	if (!editor.can('approve-shapes', { shapes })) return

	editor.run(() => {
		editor.updateShapes(
			shapes.map((shape) => ({ ...shape, meta: { ...shape.meta, approved: true } }))
		)
		editor.setStyleForSelectedShapes(DefaultColorStyle, 'green')
	})
}

function handleMount(editor: Editor) {
	const removeHandlers = [
		// [4]
		editor.registerPermissionHandler('approve-shapes', (data) => {
			const shapes = data?.shapes ?? editor.getSelectedShapes()
			return isReviewer.get() && shapes.length > 0 && !shapes.some(isApproved)
		}),
		// [5]
		editor.registerPermissionHandler('update-shapes', (data) => {
			const shapes = data?.shapes ?? editor.getSelectedShapes()
			return isReviewer.get() || !shapes.some(isApproved)
		}),
		editor.registerPermissionHandler('delete-shapes', (data) => {
			const shapes = data?.shapes ?? editor.getSelectedShapes()
			return isReviewer.get() || !shapes.some(isApproved)
		}),
	]

	return () => removeHandlers.forEach((remove) => remove())
}

export default function PermissionsCustomExample() {
	return (
		<div className="tldraw__editor">
			<Tldraw onMount={handleMount} components={{ TopPanel: Controls }} />
		</div>
	)
}

/*
[1]
Add the permission to `TLPermissions`. The value is the data that a caller can send with it.
`editor.registerPermissionHandler` and `editor.can` then accept `'approve-shapes'` and type its
data.

[2]
The default UI does not know about `approve-shapes`, so we ask it ourselves. `editor.can()` is
reactive: in `useValue`, the button updates when the selection or the role changes.

[3]
Ask again before the write. The button can be stale, and a keyboard shortcut or another caller
can call `approve` too.

[4]
Only a reviewer can approve, and only shapes that are not approved yet.

[5]
Custom and built-in permissions work together. These handlers use the `approved` flag that the
custom action sets, so a writer cannot move, change or delete an approved shape.
*/
