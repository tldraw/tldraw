import { defineMessages, useTranslation } from 'tldraw'

const messages = defineMessages({
	empty: { id: 'libraries.this-file.empty', defaultMessage: 'No libraries added yet.' },
})

/**
 * A "No libraries added yet." message. The default for
 * {@link LibrariesComponents.NoDocumentLibraries}.
 * @public @react
 */
export function NoDocumentLibraries() {
	const msg = useTranslation()
	return (
		<div className="tlui-libraries-this-file-empty">
			<p className="tlui-libraries-this-file-empty__text">{msg(messages.empty)}</p>
		</div>
	)
}
