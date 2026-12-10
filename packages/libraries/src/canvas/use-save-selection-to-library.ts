import { useCallback } from 'react'
import {
	defineMessages,
	getIncrementedName,
	useEditor,
	useToasts,
	useTranslation,
	type Editor,
	type TLLibraryId,
	type TLLibraryItemId,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import { saveErrorMessages } from '../lib/saveErrorMessages'
import { createNewLibrary } from './new-library'
import { normalizeQuery } from './panel-search'
import { saveShapesToLibrary, type PrepareItemContent } from './save-shapes'
import {
	activeLibraryId,
	activeLibraryItemId,
	librariesPanelOpen,
	librariesSearchQuery,
	renamingLibraryId,
} from './state'
import { libraryCan } from './use-library-can'

const messages = defineMessages({
	savedTitle: { id: 'libraries.saved.title', defaultMessage: 'Added to library' },
	savedDescription: { id: 'libraries.saved.description', defaultMessage: 'Added to {name}.' },
	savedOpen: { id: 'libraries.saved.open', defaultMessage: 'Open' },
	newLibraryName: { id: 'libraries.new-library-name', defaultMessage: 'New library' },
	newLibraryErrorTitle: {
		id: 'libraries.save-to-new-library-error.title',
		defaultMessage: "Couldn't create library",
	},
})

function showLibrary(editor: Editor, libraryId: TLLibraryId, itemId?: TLLibraryItemId) {
	librariesSearchQuery.set(editor, '')
	activeLibraryId.set(editor, libraryId)
	if (itemId) activeLibraryItemId.set(editor, itemId)
	librariesPanelOpen.set(editor, true)
}

/** @public */
export interface SaveSelectionToLibrary {
	/**
	 * Saves the selected shapes to a library as one item. With the {@link LibrariesPanel} open and
	 * not searching, the panel brings that library into view; otherwise a toast confirms the save
	 * and can open it.
	 */
	saveSelection(libraryId: TLLibraryId): void
	/**
	 * Creates a library named "New library" (or the next free variant), saves the selected shapes
	 * into it, and opens the panel with the new name ready to edit.
	 */
	saveToNewLibrary(): void
}

/**
 * Functions that save the current selection to a library, as the panel's + tile and
 * {@link AddToLibraryMenuItem} do. Both do nothing without a selection. Failures show a toast;
 * the source reports one saving the item after it was listed. A new library the selection
 * couldn't be saved to is deleted again, where the source allows it.
 * @public
 */
export function useSaveSelectionToLibrary(
	source: LibrarySource,
	prepareItemContent?: PrepareItemContent
): SaveSelectionToLibrary {
	const editor = useEditor()
	const msg = useTranslation()
	const { addToast } = useToasts()

	const saveSelection = useCallback(
		(libraryId: TLLibraryId) => {
			const shapeIds = editor.getSelectedShapeIds()
			if (shapeIds.length === 0) return
			const showSaveError = () =>
				addToast({
					title: msg(saveErrorMessages.saveErrorTitle),
					severity: 'error',
				})
			saveShapesToLibrary(editor, source, libraryId, shapeIds, { prepareItemContent }).then(
				(item) => {
					// A search may not match the new item, so the panel can't be relied on to show it.
					const searching = normalizeQuery(librariesSearchQuery.get(editor)) !== ''
					if (librariesPanelOpen.get(editor) && !searching) {
						activeLibraryId.set(editor, libraryId)
						activeLibraryItemId.set(editor, item.id)
						return
					}
					const library = source.getLibraries().find(({ id }) => id === libraryId)
					// "Added to …" says it all, so the title is only for when the library's name is missing.
					addToast({
						title: library ? undefined : msg(messages.savedTitle),
						description: library
							? msg(messages.savedDescription, { name: library.name })
							: undefined,
						actions: [
							{
								label: msg(messages.savedOpen),
								type: 'primary',
								onClick: () => showLibrary(editor, libraryId, item.id),
							},
						],
					})
				},
				showSaveError
			)
		},
		[editor, source, prepareItemContent, msg, addToast]
	)

	const saveToNewLibrary = useCallback(() => {
		const shapeIds = editor.getSelectedShapeIds()
		if (shapeIds.length === 0) return
		const name = getIncrementedName(
			msg(messages.newLibraryName),
			source.getLibraries().map((library) => library.name)
		)
		const showError = (title: string) => addToast({ title, severity: 'error' })
		createNewLibrary(source, name).then(
			(library) =>
				saveShapesToLibrary(editor, source, library.id, shapeIds, { prepareItemContent }).then(
					() => {
						showLibrary(editor, library.id)
						renamingLibraryId.set(editor, library.id)
					},
					() => {
						showError(msg(saveErrorMessages.saveErrorTitle))
						// Otherwise each failed try would leave another empty "New library" behind.
						const isEmpty = source.getItems(library.id).length === 0
						if (
							isEmpty &&
							libraryCan(editor, source, 'delete-libraries', { libraries: [library] })
						) {
							source.deleteLibrary(library.id).catch(() => {})
						}
					}
				),
			() => showError(msg(messages.newLibraryErrorTitle))
		)
	}, [editor, source, prepareItemContent, msg, addToast])

	return { saveSelection, saveToNewLibrary }
}
