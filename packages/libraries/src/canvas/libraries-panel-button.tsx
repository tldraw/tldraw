import {
	defineMessages,
	TldrawUiButton,
	TldrawUiButtonIcon,
	useEditor,
	useTranslation,
	useUiEvents,
	useValue,
} from 'tldraw'
import { LibraryIcon } from '../ui/library-icon'
import { useLibrariesEnabled } from './license'
import { librariesPanelOpen, toggleLibrariesPanel } from './state'

const messages = defineMessages({
	title: { id: 'libraries.title', defaultMessage: 'Libraries' },
})

/** What a button that opens and closes the {@link LibrariesPanel} shows and does. */
export function useLibrariesPanelToggle() {
	const editor = useEditor()
	const msg = useTranslation()
	const trackEvent = useUiEvents()
	const enabled = useLibrariesEnabled()
	const open = useValue('libraries panel open', () => librariesPanelOpen.get(editor), [editor])
	return {
		/** Whether libraries are licensed. The button shows nothing otherwise. */
		enabled,
		open,
		label: msg(messages.title),
		toggle() {
			trackEvent('toggle-libraries-panel', { source: 'libraries', open: !open })
			toggleLibrariesPanel(editor)
		},
	}
}

/**
 * An icon button that opens and closes the {@link LibrariesPanel}. Place it wherever your app
 * keeps its panel toggles.
 * @public @react
 */
export function LibrariesPanelButton() {
	const { enabled, open, label, toggle } = useLibrariesPanelToggle()

	if (!enabled) return null

	return (
		<TldrawUiButton type="icon" aria-pressed={open} tooltip={label} title={label} onClick={toggle}>
			<TldrawUiButtonIcon icon={<LibraryIcon />} />
		</TldrawUiButton>
	)
}
