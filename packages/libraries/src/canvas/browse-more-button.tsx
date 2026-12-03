import { forwardRef } from 'react'
import { defineMessages, TldrawUiButton, TldrawUiButtonLabel, useTranslation } from 'tldraw'

const messages = defineMessages({
	browseLibraries: { id: 'libraries.browse.title', defaultMessage: 'Browse libraries' },
})

/** The panel's footer button that opens the libraries to browse. */
export const BrowseMoreButton = forwardRef<HTMLButtonElement, { onBrowse(): void }>(
	function BrowseMoreButton({ onBrowse }, ref) {
		const msg = useTranslation()
		const label = msg(messages.browseLibraries)

		return (
			<TldrawUiButton
				ref={ref}
				type="menu"
				className="tlui-libraries-panel__footer tlui-libraries-panel__browse-more"
				title={label}
				onClick={onBrowse}
			>
				<TldrawUiButtonLabel>{label}</TldrawUiButtonLabel>
			</TldrawUiButton>
		)
	}
)
