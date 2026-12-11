import {
	BoardLibrarySource,
	collapsedLibraryIds,
	CompositeLibrarySource,
	type LibrarySource,
	libraryPermissions,
} from '@tldraw/libraries'
import { defineMessages, type Editor, type TLI18nMessage, type TLRecord } from 'tldraw'
import { ReadOnlyLibraryView } from './readOnlyLibrarySource'
import { STARTER_PACK_IDS } from './starterPacks'
import { getStarterPackLibraryId, StarterPacksLibrarySource } from './starterPacksLibrarySource'

const messages = defineMessages({
	thisFile: { defaultMessage: 'This file' },
	publicLibraries: { defaultMessage: 'Public libraries' },
})

export interface AnonEditorLibraries {
	source: LibrarySource
	starterPacks: StarterPacksLibrarySource
}

/** With the names the sources were made with, as translated then. */
interface CachedAnonEditorLibraries extends AnonEditorLibraries {
	thisFile: string
	publicLibraries: string
}

const sources = new WeakMap<Editor, CachedAnonEditorLibraries>()

function hasBoardLibraries(editor: Editor) {
	return !!editor.store.schema.types['library' as TLRecord['typeName']]
}

/**
 * The libraries a signed-out visitor's editor offers, read-only: the board's own, as "This file"
 * whatever name it was stored with, once its document holds it, then the starter packs. Made once
 * per editor, and again over the same packs when the language changes, as the sources take their
 * names as strings.
 */
export function getAnonEditorLibraries(
	editor: Editor,
	msg: (message: TLI18nMessage) => string
): AnonEditorLibraries {
	const thisFile = msg(messages.thisFile)
	const publicLibraries = msg(messages.publicLibraries)
	const existing = sources.get(editor)
	if (existing && existing.thisFile === thisFile && existing.publicLibraries === publicLibraries) {
		return existing
	}
	const starterPacks = existing?.starterPacks ?? new StarterPacksLibrarySource()
	const source = hasBoardLibraries(editor)
		? new CompositeLibrarySource({
				id: 'anon',
				parts: [
					{
						owner: { id: 'board', name: thisFile },
						source: new ReadOnlyLibraryView(
							new BoardLibrarySource(editor, {
								documentLibrary: { name: thisFile, hideUntilSaved: true },
							})
						),
					},
					{
						owner: { id: 'starter-packs', name: publicLibraries },
						source: starterPacks,
					},
				],
			})
		: starterPacks
	// A signed-out visitor changes nothing: the board's library and the packs are both read-only.
	if (!existing) {
		for (const permission of libraryPermissions) {
			editor.registerPermissionHandler(permission, () => false)
		}
	}
	const libraries = { source, starterPacks, thisFile, publicLibraries }
	sources.set(editor, libraries)
	return libraries
}

const packsFolded = new WeakSet<Editor>()

/**
 * Folds the starter packs shut, once per editor, so that each is fetched only once it's unfolded.
 * Call it from an effect, as it changes editor state.
 */
export function foldAnonStarterPacks(editor: Editor) {
	if (packsFolded.has(editor)) return
	packsFolded.add(editor)
	const packLibraryIds = STARTER_PACK_IDS.map(getStarterPackLibraryId)
	collapsedLibraryIds.update(editor, (ids) => [
		...ids,
		...packLibraryIds.filter((id) => !ids.includes(id)),
	])
}
