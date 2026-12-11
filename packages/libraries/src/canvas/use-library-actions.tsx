import {
	useDialogs,
	useEditor,
	useToasts,
	useTranslation,
	useValue,
	defineMessages,
	type TLLibrary,
} from 'tldraw'
import { copyLibrary } from '../lib/copyLibrary'
import type { LibrarySource } from '../lib/LibrarySource'
import { getLibraryItemCount } from '../lib/librarySummary'
import type { LibraryMenuProps } from '../ui/library-menu'
import { ConfirmDeleteDialog } from './confirm-delete-dialog'
import { getContentTooNewToast } from './content-too-new-toast'
import { getCopyOwners } from './copy-owners'
import { activeLibraryId, renamingLibraryId } from './state'

const messages = defineMessages({
	copyName: { id: 'libraries.copy-name', defaultMessage: '{name} (Copy)' },
	deleteTitle: {
		id: 'libraries.delete-library-dialog.title',
		defaultMessage: 'Delete library',
	},
	deleteBody: {
		id: 'libraries.delete-library-dialog.body',
		defaultMessage: 'Delete “{name}” and its {count, plural, one {# item} other {# items}}?',
	},
	deleteHousedBody: {
		id: 'libraries.delete-housed-library-dialog.body',
		defaultMessage:
			'Delete “{name}” and its {count, plural, one {# item} other {# items}} from this file?',
	},
	deleteEmptyBody: {
		id: 'libraries.delete-empty-library-dialog.body',
		defaultMessage: 'Delete “{name}”?',
	},
	removeDeletesEmptyBody: {
		id: 'libraries.remove-deletes-empty-library-dialog.body',
		defaultMessage:
			'Removing a library with no items left will delete the library. Delete “{name}”?',
	},
	removeTitle: {
		id: 'libraries.remove-library-dialog.title',
		defaultMessage: 'Remove from this file',
	},
	removeBody: {
		id: 'libraries.remove-library-dialog.body',
		defaultMessage: 'Remove “{name}” from this file?',
	},
	removeConfirm: { id: 'libraries.remove-library-dialog.confirm', defaultMessage: 'Remove' },
	copiedTitle: { id: 'libraries.copied.title', defaultMessage: 'Copied' },
	copiedDescription: { id: 'libraries.copied.description', defaultMessage: 'Copied to {name}.' },
	changeErrorTitle: {
		id: 'libraries.library-error.title',
		defaultMessage: "Couldn't change library",
	},
})

/** @public */
export interface LibraryActions {
	/** Whether the library's name is being edited: after `menuActions.onRename`, or once it's new. */
	isRenaming: boolean
	/** Ends renaming with a new name. A blank name, or the one it has, changes nothing. */
	onRenameComplete(name: string): void
	onRenameCancel(): void
	/**
	 * Props for a {@link LibraryMenu}: each action is left out when the source doesn't allow it.
	 * Deleting asks first in a dialog; copying shows a toast once done. Removing a library from the
	 * document is `onDelete` instead where the source deletes it too (see
	 * {@link LibrarySource.removeDeletesLibrary}).
	 */
	menuActions: Pick<
		LibraryMenuProps,
		'onRename' | 'onDelete' | 'onRemoveFromDocument' | 'onMoveUp' | 'onMoveDown' | 'copy'
	>
}

/**
 * A library's rename, delete, removal from the document, moves up and down and copy, as the source allows them,
 * for its header and its menu, as each section of the {@link LibrariesPanel} uses them. Renaming
 * starts from the menu, or when the library is new, and ends with the header's input. Failures
 * show a toast.
 * @public
 */
export function useLibraryActions(source: LibrarySource, library: TLLibrary): LibraryActions {
	const editor = useEditor()
	const msg = useTranslation()
	const { addToast } = useToasts()
	const { addDialog } = useDialogs()
	const libraryId = library.id
	const isRenaming = useValue(
		'renaming library',
		() => renamingLibraryId.get(editor) === libraryId,
		[editor, libraryId]
	)
	const stopRenaming = () => renamingLibraryId.set(editor, null)

	const isNested = library.parentId !== undefined
	const can = useValue(
		'library permissions',
		() => {
			const placement = source.getLibraryPlacement
				? source.getLibraryPlacement(libraryId)
				: undefined
			const libraries = [library]
			// Only a library at the top level is in the document by itself.
			const updatesDocument = !isNested && editor.can('update-document-libraries', { libraries })
			const canMove = (direction: 'up' | 'down') =>
				!!source.moveLibraryInDocument &&
				updatesDocument &&
				(source.canMoveLibraryInDocument
					? source.canMoveLibraryInDocument(libraryId, direction)
					: true)
			return {
				// The user's default and the document's own library keep their names.
				rename:
					editor.can('update-libraries', { libraries }) &&
					placement !== 'default' &&
					placement !== 'document',
				delete:
					editor.can('delete-libraries', { libraries }) &&
					(isNested ||
						(placement !== 'added' && placement !== 'default' && placement !== 'document')),
				removeFromDocument:
					!!source.removeLibraryFromDocument && placement === 'added' && updatesDocument,
				removeDeletes: !!source.removeDeletesLibrary && source.removeDeletesLibrary(libraryId),
				moveUp: canMove('up'),
				moveDown: canMove('down'),
			}
		},
		[editor, source, library, libraryId, isNested]
	)
	const copyOwners = useValue(
		'library copy owners',
		() => getCopyOwners(editor, source, library.ownerId),
		[editor, source, library.ownerId]
	)

	const showError = () =>
		addToast({
			title: msg(messages.changeErrorTitle),
			severity: 'error',
		})

	const renameLibrary = (name: string) => {
		stopRenaming()
		const trimmed = name.trim()
		// Library names are never blank, so clearing the input keeps the old name.
		if (trimmed === '' || trimmed === library.name) return
		source.renameLibrary(libraryId, trimmed).catch(showError)
	}

	const deleteLibrary = () => {
		const count = getLibraryItemCount(source, libraryId)
		const housed =
			source.getLibraryPlacement !== undefined && source.getLibraryPlacement(libraryId) === 'housed'
		addDialog({
			component: ({ onClose }) => (
				<ConfirmDeleteDialog
					title={msg(messages.deleteTitle)}
					body={msg(
						count === 0
							? messages.deleteEmptyBody
							: housed
								? messages.deleteHousedBody
								: messages.deleteBody,
						{ name: library.name, count }
					)}
					onClose={onClose}
					onConfirm={() => source.deleteLibrary(libraryId).catch(showError)}
				/>
			),
		})
	}

	const removeFromDocument = () => {
		const deletes = can.removeDeletes
		const count = deletes ? getLibraryItemCount(source, libraryId) : 0
		const deleteBody = count === 0 ? messages.removeDeletesEmptyBody : messages.deleteBody
		addDialog({
			component: ({ onClose }) => (
				<ConfirmDeleteDialog
					title={msg(deletes ? messages.deleteTitle : messages.removeTitle)}
					body={msg(deletes ? deleteBody : messages.removeBody, { name: library.name, count })}
					confirmLabel={deletes ? undefined : msg(messages.removeConfirm)}
					onClose={onClose}
					onConfirm={() => {
						if (source.removeLibraryFromDocument) {
							source.removeLibraryFromDocument(libraryId).catch(showError)
						}
					}}
				/>
			),
		})
	}

	const copyToOwner = (ownerId: string) => {
		const owner = copyOwners.find((o) => o.id === ownerId)
		copyLibrary(source, libraryId, ownerId, {
			getName: (name) => msg(messages.copyName, { name }),
		}).then(
			(copy) => {
				activeLibraryId.set(editor, copy.id)
				// "Copied to …" says it all, so the title is only for when the owner's name is missing.
				addToast(
					owner
						? { description: msg(messages.copiedDescription, { name: owner.name }) }
						: { title: msg(messages.copiedTitle) }
				)
			},
			(error) => {
				const tooNew = getContentTooNewToast(error, msg)
				if (tooNew) addToast(tooNew)
				else showError()
			}
		)
	}

	const move = (direction: 'up' | 'down') => {
		if (source.moveLibraryInDocument) {
			source.moveLibraryInDocument(libraryId, direction).catch(showError)
		}
	}

	const removes = can.removeFromDocument && !can.removeDeletes
	const removesByDeleting = can.removeFromDocument && can.removeDeletes
	const menuActions: LibraryActions['menuActions'] = {
		onRename: can.rename ? () => renamingLibraryId.set(editor, libraryId) : undefined,
		onDelete: can.delete ? deleteLibrary : removesByDeleting ? removeFromDocument : undefined,
		onRemoveFromDocument: removes ? removeFromDocument : undefined,
		onMoveUp: can.moveUp ? () => move('up') : undefined,
		onMoveDown: can.moveDown ? () => move('down') : undefined,
		copy: copyOwners.length > 0 ? { owners: copyOwners, onSelect: copyToOwner } : undefined,
	}

	return { isRenaming, onRenameComplete: renameLibrary, onRenameCancel: stopRenaming, menuActions }
}
