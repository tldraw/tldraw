import { defineMessages, useTranslation } from 'tldraw'
import type { LibraryBrowseEntry } from './browse-libraries-dialog'
import { SuggestedLibraries } from './suggested-libraries'

const messages = defineMessages({
	empty: { id: 'libraries.this-file.empty', defaultMessage: 'No libraries added yet.' },
})

/** @public */
export interface NoDocumentLibrariesProps {
	/**
	 * Libraries from the panel's browse groups to offer adding straight away, such as starter
	 * packs. Empty when there are none left to add.
	 */
	offers: LibraryBrowseEntry[]
}

/**
 * A "No libraries added yet." message, with a few libraries to add. The default for
 * {@link LibrariesComponents.NoDocumentLibraries}.
 * @public @react
 */
export function NoDocumentLibraries({ offers }: NoDocumentLibrariesProps) {
	const msg = useTranslation()
	return (
		<div className="tlui-libraries-this-file-empty">
			<p className="tlui-libraries-this-file-empty__text">{msg(messages.empty)}</p>
			<SuggestedLibraries offers={offers} />
		</div>
	)
}
