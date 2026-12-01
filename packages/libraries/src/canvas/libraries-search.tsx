import {
	defineMessages,
	TldrawUiButton,
	TldrawUiInput,
	useEditor,
	useTranslation,
	useValue,
} from 'tldraw'
import { CloseIcon } from '../ui/close-icon'
import { SearchIcon } from '../ui/search-icon'
import { librariesSearchQuery } from './state'

const messages = defineMessages({
	clear: { id: 'libraries.search.clear', defaultMessage: 'Clear search' },
})

/**
 * The search field the panel's header shows in place of its title. Escape or the ✕ clears the query
 * and closes it, as does leaving it empty; with a query it stays, so the list never looks filtered
 * for no reason.
 */
export function LibrariesSearch({
	label,
	placeholder,
	autoFocus,
	onClose,
}: {
	label: string
	placeholder: string
	autoFocus: boolean
	onClose(): void
}) {
	const editor = useEditor()
	const msg = useTranslation()
	const query = useValue('libraries search query', () => librariesSearchQuery.get(editor), [editor])
	const setQuery = (value: string) => librariesSearchQuery.set(editor, value)
	const clearLabel = msg(messages.clear)
	const close = () => {
		setQuery('')
		onClose()
	}

	return (
		<div className="tlui-libraries-search">
			<TldrawUiInput
				className="tlui-libraries-search__input"
				value={query}
				placeholder={placeholder}
				aria-label={label}
				autoFocus={autoFocus}
				autoSelect
				onValueChange={setQuery}
				onCancel={close}
				onBlur={(value) => {
					if (!value.trim()) close()
				}}
			>
				<SearchIcon className="tlui-libraries-search__icon" />
			</TldrawUiInput>
			<TldrawUiButton
				type="icon"
				className="tlui-libraries-search__clear"
				onClick={close}
				tooltip={clearLabel}
				title={clearLabel}
			>
				<CloseIcon />
			</TldrawUiButton>
		</div>
	)
}
