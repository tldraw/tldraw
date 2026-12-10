import { useEditor, useValue } from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import type { LibraryMenuTarget } from '../ui/menu-items'
import { getLibraryMenuTargets } from './menu-targets'
import { canCreateNewLibrary } from './new-library'
import type { PrepareItemContent } from './save-shapes'
import { libraryCan } from './use-library-can'
import {
	useSaveSelectionToLibrary,
	type SaveSelectionToLibrary,
} from './use-save-selection-to-library'

export interface AddSelectionToLibrary extends SaveSelectionToLibrary {
	/** Whether to offer adding at all: something is selected and there is somewhere to add it. */
	canAdd: boolean
	/** The libraries the selection can be added to, in the panel's order. */
	targets: LibraryMenuTarget[]
	/** Whether the selection can go to a new library. */
	canCreate: boolean
}

/** What an "Add to library" menu offers for the selection, in a context menu or the palette. */
export function useAddSelectionToLibrary(
	source: LibrarySource,
	prepareItemContent?: PrepareItemContent
): AddSelectionToLibrary {
	const editor = useEditor()
	const hasSelection = useValue('has selection', () => editor.getSelectedShapeIds().length > 0, [
		editor,
	])
	const targets = useValue(
		'add to library targets',
		() =>
			getLibraryMenuTargets(
				source,
				source.getLibraries().filter((library) =>
					libraryCan(editor, source, 'create-library-items', {
						items: [{ libraryId: library.id }],
					})
				)
			),
		[editor, source]
	)
	const canCreate = useValue('can create library', () => canCreateNewLibrary(editor, source), [
		editor,
		source,
	])
	const save = useSaveSelectionToLibrary(source, prepareItemContent)
	return { ...save, canAdd: hasSelection && (targets.length > 0 || canCreate), targets, canCreate }
}
