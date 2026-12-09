import { useCallback, useMemo } from 'react'
import {
	defineMessages,
	useEditor,
	useToasts,
	useTranslation,
	type TLLibraryId,
	type TLLibraryItemId,
} from 'tldraw'
import { copyItem } from '../lib/copyLibrary'
import type { LibrarySource } from '../lib/LibrarySource'
import type { TLLibraryItem } from '../lib/schema'
import { getContentTooNewToast } from './content-too-new-toast'
import { activeLibraryId, librariesPanelOpen } from './state'

const messages = defineMessages({
	copyName: { id: 'libraries.copy-name', defaultMessage: '{name} (Copy)' },
	movedTitle: { id: 'libraries.moved.title', defaultMessage: 'Moved' },
	movedDescription: { id: 'libraries.moved.description', defaultMessage: 'Moved to {name}.' },
	movedOpen: { id: 'libraries.moved.open', defaultMessage: 'Open' },
	moveErrorTitle: { id: 'libraries.move-error.title', defaultMessage: "Couldn't move item" },
	copiedTitle: { id: 'libraries.copied.title', defaultMessage: 'Copied' },
	copiedDescription: { id: 'libraries.copied.description', defaultMessage: 'Copied to {name}.' },
	copyErrorTitle: { id: 'libraries.copy-error.title', defaultMessage: "Couldn't copy item" },
})

/**
 * Moves and copies items between a source's libraries, as the item menu does and as dropping a tile
 * on another library's section does. Each shows a toast: one that can open the library the item
 * went to, named `toName` when the caller has a name for it, or one saying it failed. Each resolves
 * to the item's id in the library it went to, or undefined if it didn't go.
 */
export function useItemTransfer(source: LibrarySource) {
	const editor = useEditor()
	const msg = useTranslation()
	const { addToast } = useToasts()

	const showDone = useCallback(
		(title: string | undefined, description: string | undefined, toLibraryId: TLLibraryId) => {
			addToast({
				title,
				description,
				actions: [
					{
						label: msg(messages.movedOpen),
						type: 'primary',
						onClick: () => {
							activeLibraryId.set(editor, toLibraryId)
							librariesPanelOpen.set(editor, true)
						},
					},
				],
			})
		},
		[editor, addToast, msg]
	)

	const showError = useCallback(
		(error: unknown, title: string) => {
			addToast(getContentTooNewToast(error, msg) ?? { title, severity: 'error' })
		},
		[addToast, msg]
	)

	const move = useCallback(
		(
			itemId: TLLibraryItemId,
			toLibraryId: TLLibraryId,
			toName?: string
		): Promise<TLLibraryItemId | undefined> => {
			if (!source.moveItem) return Promise.resolve(undefined)
			return source.moveItem(itemId, toLibraryId).then(
				(movedId) => {
					// "Moved to …" says it all, so the title is only for a library with no name to give.
					showDone(
						toName === undefined ? msg(messages.movedTitle) : undefined,
						toName === undefined ? undefined : msg(messages.movedDescription, { name: toName }),
						toLibraryId
					)
					return movedId
				},
				(error) => {
					showError(error, msg(messages.moveErrorTitle))
					return undefined
				}
			)
		},
		[source, msg, showDone, showError]
	)

	const copy = useCallback(
		(
			item: TLLibraryItem,
			toLibraryId: TLLibraryId,
			toName?: string
		): Promise<TLLibraryItemId | undefined> =>
			copyItem(source, item, source, toLibraryId, {
				getName: (name) => msg(messages.copyName, { name }),
			}).then(
				({ copied }) => {
					showDone(
						toName === undefined ? msg(messages.copiedTitle) : undefined,
						toName === undefined ? undefined : msg(messages.copiedDescription, { name: toName }),
						toLibraryId
					)
					return copied.id
				},
				(error) => {
					showError(error, msg(messages.copyErrorTitle))
					return undefined
				}
			),
		[source, msg, showDone, showError]
	)

	return useMemo(() => ({ move, copy }), [move, copy])
}
