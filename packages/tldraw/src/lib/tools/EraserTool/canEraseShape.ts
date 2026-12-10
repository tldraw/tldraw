import { Editor, TLShape } from '@tldraw/editor'

// Erasing a group or frame also deletes its descendants, so ask about all of them.
export function canEraseShape(editor: Editor, shape: TLShape) {
	const shapes = [...editor.getShapeAndDescendantIds([shape.id])].map((id) => editor.getShape(id)!)
	return editor.can('delete-shapes', { shapes })
}
