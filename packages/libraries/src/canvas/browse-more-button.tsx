import { forwardRef } from 'react'
import { defineMessages, TldrawUiButton, TldrawUiButtonLabel, useTranslation } from 'tldraw'

const messages = defineMessages({
	browseLibraries: { id: 'libraries.browse.title', defaultMessage: 'Browse libraries' },
})

/** The panel's footer, with the button that opens the libraries to browse. */
export const BrowseMoreButton = forwardRef<HTMLButtonElement, { onBrowse(): void }>(
	function BrowseMoreButton({ onBrowse }, ref) {
		const msg = useTranslation()
		const label = msg(messages.browseLibraries)

		return (
			<div className="tlui-libraries-panel__footer">
				<TldrawUiButton
					ref={ref}
					type="normal"
					className="tlui-libraries-panel__browse-more"
					title={label}
					onClick={onBrowse}
				>
					<TldrawUiButtonLabel>{label}</TldrawUiButtonLabel>
				</TldrawUiButton>
			</div>
		)
	}
)
