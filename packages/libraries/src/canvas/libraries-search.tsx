import {
	defineMessages,
	TldrawUiButton,
	TldrawUiIcon,
	TldrawUiInput,
	useEditor,
	useTranslation,
	useValue,
} from 'tldraw'
import { librariesSearchQuery } from './state'

const messages = defineMessages({
	clear: { id: 'libraries.search.clear', defaultMessage: 'Clear search' },
})

/** @public */
export interface LibrariesSearchProps {
	/** Names the field. */
	label: string
	placeholder: string
	/** Whether the field takes focus as it mounts, e.g. when a button opened it. */
	autoFocus?: boolean
	/**
	 * Called once the query is cleared and the field should go. `returnFocus` is whether focus was
	 * left in the field, so that whatever replaces it, such as the button that opened it, should
	 * take it. It's `false` when focus has moved on to something else, which should keep it.
	 */
	onClose(info: { returnFocus: boolean }): void
}

/**
 * The search field the panel's header shows in place of its title, which edits
 * {@link librariesSearchQuery}. Escape or the ✕ clears the query and closes it, as does leaving it
 * empty; with a query it stays, so the list never looks filtered for no reason. Use it in a
 * {@link LibrariesComponents.LibrariesPanelHeader} override to keep the panel's search.
 * @public @react
 */
export function LibrariesSearch({ label, placeholder, autoFocus, onClose }: LibrariesSearchProps) {
	const editor = useEditor()
	const msg = useTranslation()
	const query = useValue('libraries search query', () => librariesSearchQuery.get(editor), [editor])
	const setQuery = (value: string) => librariesSearchQuery.set(editor, value)
	const clearLabel = msg(messages.clear)
	const close = (returnFocus: boolean) => {
		setQuery('')
		onClose({ returnFocus })
	}

	return (
		<div
			className="tlui-libraries-search"
			onBlur={(e) => {
				if (!(e.target instanceof HTMLInputElement) || e.target.value.trim()) return
				// Focus going nowhere, or to the ✕ that closing removes, would be dropped.
				const next = e.relatedTarget
				close(!next || e.currentTarget.contains(next))
			}}
		>
			<TldrawUiInput
				className="tlui-libraries-search__input"
				value={query}
				placeholder={placeholder}
				aria-label={label}
				autoFocus={autoFocus}
				autoSelect
				onValueChange={setQuery}
				onCancel={() => close(true)}
			>
				<TldrawUiIcon
					icon="search"
					label=""
					small
					aria-hidden
					className="tlui-libraries-search__icon"
				/>
			</TldrawUiInput>
			<TldrawUiButton
				type="icon"
				className="tlui-libraries-search__clear"
				onClick={() => close(true)}
				tooltip={clearLabel}
				title={clearLabel}
			>
				<TldrawUiIcon icon="cross-2" label="" small aria-hidden />
			</TldrawUiButton>
		</div>
	)
}
