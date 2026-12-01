import { defineMessages, preventDefault } from '@tldraw/editor'
import { ContextMenu as _ContextMenu, DropdownMenu as _DropdownMenu } from 'radix-ui'
import { unwrapLabel } from '../../../context/actions'
import { TLUiEventSource } from '../../../context/events'
import { useReadonly } from '../../../hooks/useReadonly'
import { TLUiTranslationKey } from '../../../hooks/useTranslation/TLUiTranslationKey'
import { useDirection, useTranslation } from '../../../hooks/useTranslation/useTranslation'
import { CommandPaletteItemRegistration } from '../../CommandPalette/CommandPaletteItemRegistration'
import { TldrawUiIcon, TLUiIconJsx } from '../TldrawUiIcon'
import { TldrawUiKbd } from '../TldrawUiKbd'
import { useTldrawUiMenuContext } from './TldrawUiMenuContext'

const messages = defineMessages({
	uiChecked: { id: 'ui.checked', defaultMessage: 'Checked' },
	uiUnchecked: { id: 'ui.unchecked', defaultMessage: 'Unchecked' },
})

/** @public */
export interface TLUiMenuCheckboxItemProps<
	TranslationKey extends string = string,
	IconType extends string = string,
> {
	icon?: IconType | TLUiIconJsx
	id: string
	kbd?: string
	title?: string
	label?: TranslationKey | { [key: string]: TranslationKey }
	lang?: string
	readonlyOk?: boolean
	onSelect(source: TLUiEventSource): Promise<void> | void
	toggle?: boolean
	/**
	 * Whether the item is one of a set of mutually exclusive options, like a language. Its
	 * checkmark leads the row; an independent checkbox's checkmark trails it.
	 */
	radio?: boolean
	checked?: boolean
	disabled?: boolean
}

/** @public @react */
export function TldrawUiMenuCheckboxItem<
	TranslationKey extends string = string,
	IconType extends string = string,
>({
	id,
	kbd,
	label,
	lang,
	readonlyOk,
	onSelect,
	toggle = false,
	radio = false,
	disabled = false,
	checked = false,
}: TLUiMenuCheckboxItemProps<TranslationKey, IconType>) {
	const { type: menuType, sourceId } = useTldrawUiMenuContext()
	const isReadonlyMode = useReadonly()
	const msg = useTranslation()
	const dir = useDirection()

	// If the editor is in readonly mode and the item is not marked as readonlyok, return null
	if (isReadonlyMode && !readonlyOk) return null

	const labelToUse = unwrapLabel(label, menuType)
	const labelStr = labelToUse ? msg(labelToUse as TLUiTranslationKey) : undefined

	const indicator = (
		<TldrawUiIcon
			small
			label={msg(checked ? messages.uiChecked : messages.uiUnchecked)}
			icon={toggle ? (checked ? 'toggle-on' : 'toggle-off') : checked ? 'check' : 'none'}
		/>
	)

	const isLeading = radio && !toggle
	const content = (
		<>
			{isLeading && indicator}
			{labelStr && (
				<span className="tlui-button__label" draggable={false}>
					{labelStr}
				</span>
			)}
			{kbd && <TldrawUiKbd>{kbd}</TldrawUiKbd>}
			{!isLeading && indicator}
		</>
	)

	const className = isLeading
		? 'tlui-button tlui-button__menu tlui-button__checkbox'
		: 'tlui-button tlui-button__menu tlui-button__checkbox tlui-button__checkbox--trailing'

	const handleSelect = (e: Event) => {
		onSelect(sourceId)
		preventDefault(e)
	}

	switch (menuType) {
		case 'menu': {
			return (
				<_DropdownMenu.CheckboxItem
					dir={dir}
					lang={lang}
					className={className}
					onSelect={handleSelect}
					disabled={disabled}
					checked={checked}
				>
					{content}
				</_DropdownMenu.CheckboxItem>
			)
		}
		case 'context-menu': {
			return (
				<_ContextMenu.CheckboxItem
					key={id}
					className={className}
					dir={dir}
					lang={lang}
					onSelect={handleSelect}
					disabled={disabled}
					checked={checked}
				>
					{content}
				</_ContextMenu.CheckboxItem>
			)
		}
		case 'command-palette': {
			if (!labelStr) return null
			return (
				<CommandPaletteItemRegistration
					id={id}
					label={labelStr}
					kbd={kbd}
					disabled={disabled}
					checked={checked}
					radio={radio}
					onSelect={onSelect}
				/>
			)
		}
		default: {
			// no checkbox items in actions menu
			return null
		}
	}
}
