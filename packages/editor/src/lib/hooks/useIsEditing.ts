import { createUseMembership } from '@tldraw/state-react'
import { TLShapeId } from '@tldraw/tlschema'
import type { Editor } from '../editor/Editor'
import { useEditor } from './useEditor'

const useIsEditingShape = createUseMembership('isEditing', (editor: Editor) => [
	editor.getEditingShapeId(),
])

/** @public */
export function useIsEditing(shapeId: TLShapeId) {
	return useIsEditingShape(useEditor(), shapeId)
}
