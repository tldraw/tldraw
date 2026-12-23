import { Editor, createUseMembership } from '@tldraw/editor'

export const useIsOnlySelected = createUseMembership('isOnlySelected', (editor: Editor) => [
	editor.getOnlySelectedShapeId(),
])
