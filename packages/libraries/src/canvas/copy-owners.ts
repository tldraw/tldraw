import type { Editor } from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import { libraryCan } from './use-library-can'

/**
 * The owners a library can be copied to: those other than its own that the source allows creating
 * a library for.
 */
export function getCopyOwners(editor: Editor, source: LibrarySource, ownerId: string | undefined) {
	const owners = source.getLibraryOwners ? source.getLibraryOwners() : []
	return owners.filter(
		(owner) =>
			owner.id !== ownerId &&
			libraryCan(editor, source, 'create-libraries', { libraries: [{ ownerId: owner.id }] })
	)
}
