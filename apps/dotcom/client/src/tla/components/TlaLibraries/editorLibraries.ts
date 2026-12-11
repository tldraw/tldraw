import {
	BoardLibrarySource,
	CompositeLibrarySource,
	libraryPermissions,
	type BoardLibrarySourceOptions,
	type LibrarySource,
	type TLLibraryCheck,
	type TLLibraryId,
} from '@tldraw/libraries'
import { defineMessages, type Editor } from 'tldraw'
import type { TldrawApp } from '../../app/TldrawApp'
import { TldrawAppFileLibrariesSource } from './fileLibrariesSource'
import type { TldrawAppLibrariesSource } from './librariesSource'
import { TrackedLibrarySource } from './trackedLibrarySource'

const messages = defineMessages({
	thisFile: { defaultMessage: 'This file' },
})

interface EditorLibraries {
	fileId: string
	/** The board's library's name, as translated when the sources were made. */
	thisFile: string
	fileLibraries: TldrawAppFileLibrariesSource
	source: LibrarySource
	unregister(): void
}

const sources = new WeakMap<Editor, EditorLibraries>()

/**
 * What the user may change in an open file's libraries, as the editor's permission handlers
 * answer it. The server checks the same in its mutators, routes and the file's room.
 *
 * - "This file" is kept in the document, under the file's id as its owner, so it follows the
 *   file: whoever may edit the file may change it.
 * - A workspace's libraries follow the workspace: its members may change them.
 * - Which libraries a file shows is the file's own, so it follows `canUpdateFile`.
 */
function mayChangeLibraries(
	editor: Editor,
	fileId: string,
	userLibraries: TldrawAppLibrariesSource,
	fileLibraries: TldrawAppFileLibrariesSource,
	check: TLLibraryCheck
): boolean {
	const ownerOf = (libraryId: TLLibraryId) => {
		const source = sources.get(editor)?.source
		if (!source) return undefined
		const available = source.getAvailableLibraries ? source.getAvailableLibraries() : []
		return [...source.getLibraries(), ...available].find((l) => l.id === libraryId)?.ownerId
	}
	const mayChangeIn = (ownerId: string | undefined) =>
		ownerId === fileId ? !editor.getIsReadonly() : userLibraries.canManageIn(ownerId)

	switch (check.permission) {
		case 'update-document-libraries':
			return fileLibraries.canUpdateDocumentLibraries()
		case 'create-libraries':
			if (!check.data) return fileLibraries.canCreateLibraryFor()
			// Libraries here don't nest, and the file has the one library of its own.
			return check.data.libraries.every(
				({ ownerId, parentId }) =>
					parentId === undefined && ownerId !== fileId && fileLibraries.canCreateLibraryFor(ownerId)
			)
		case 'update-libraries':
		case 'delete-libraries':
			if (!check.data) return true
			return check.data.libraries.every((l) => mayChangeIn(l.ownerId ?? ownerOf(l.id)))
		case 'create-library-items':
		case 'update-library-items':
		case 'delete-library-items':
			if (!check.data) return true
			return check.data.items.every(({ libraryId }) => mayChangeIn(ownerOf(libraryId)))
	}
}

/**
 * The libraries an open file's editor offers: the workspace libraries added to the file and the
 * user's default, under their workspaces, then the board's own, "This file", kept as records in
 * the file's document so it is saved, synced and duplicated with it. Anyone who can edit the file
 * saves to it. New libraries go to the file's workspace, and are added to the file.
 *
 * Made once per editor, so the panel and the context menu share it, with a view of the file's
 * libraries that lasts as long as the editor. The sources take "This file" as a string, so they
 * are made again over that view when the language changes. Changes made through it are tracked,
 * and removing an empty library from the file, which deletes it, as a delete. `reporting` is where
 * the board's source reports a thumbnail that fails to upload.
 */
export function getEditorLibraries(
	app: Pick<
		TldrawApp,
		| 'getHomeWorkspaceId'
		| 'getFile'
		| 'msg'
		| 'trackEvent'
		| 'z'
		| 'canUpdateFile'
		| 'watchFileLibraries'
		| 'areLibrariesLoaded'
	>,
	userLibraries: TldrawAppLibrariesSource,
	editor: Editor,
	fileId: string,
	reporting: Pick<BoardLibrarySourceOptions, 'toasts' | 'msg'> = {}
): LibrarySource {
	const thisFile = app.msg(messages.thisFile)
	const existing = sources.get(editor)
	const sameFile = existing && existing.fileId === fileId ? existing : undefined
	if (sameFile && sameFile.thisFile === thisFile) return sameFile.source
	const fileLibraries =
		sameFile?.fileLibraries ?? new TldrawAppFileLibrariesSource(app, userLibraries, fileId)
	if (!sameFile) editor.disposables.add(() => fileLibraries.dispose())
	// Registered once for the file, not for each source made over it.
	let unregister = sameFile?.unregister
	if (!unregister) {
		existing?.unregister()
		const removers = libraryPermissions.map((permission) =>
			editor.registerPermissionHandler(permission, (data) =>
				mayChangeLibraries(editor, fileId, userLibraries, fileLibraries, {
					permission,
					data,
				} as TLLibraryCheck)
			)
		)
		unregister = () => removers.forEach((remove) => remove())
	}
	const composite = new CompositeLibrarySource({
		// The user source's id, so choices the UI keeps per source carry over.
		id: userLibraries.id,
		parts: [
			{ source: fileLibraries },
			{
				owner: { id: fileId, name: thisFile },
				source: new BoardLibrarySource(editor, {
					id: `board:${fileId}`,
					documentLibrary: { name: thisFile },
					...reporting,
				}),
			},
		],
	})
	const source = new TrackedLibrarySource(composite, app, {
		fileId,
		deletesOnRemove: (libraryId) => fileLibraries.deletesOnRemove(libraryId),
	})
	sources.set(editor, { fileId, thisFile, fileLibraries, source, unregister })
	return source
}
