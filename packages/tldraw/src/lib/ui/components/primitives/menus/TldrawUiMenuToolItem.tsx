import { useMaybeEditor, useValue } from '@tldraw/editor'
import { isToolEnabled, useIsToolAvailable, useTools } from '../../../hooks/useTools'
import { TldrawUiMenuItem, TLUiMenuItemProps } from './TldrawUiMenuItem'

/** @public */
export type TLUiMenuToolItemProps = {
	toolId?: string
} & Pick<TLUiMenuItemProps, 'isSelected' | 'disabled'>

/** @public @react */
export function TldrawUiMenuToolItem({ toolId = '', ...rest }: TLUiMenuToolItemProps) {
	const tools = useTools()
	const tool = tools[toolId]
	const editor = useMaybeEditor()
	const isAvailable = useIsToolAvailable(tool)
	const isEnabled = useValue(
		'is tool enabled',
		() => !tool || !editor || isToolEnabled(editor, tool),
		[editor, tool]
	)
	if (!tool || !isAvailable) return null
	return <TldrawUiMenuItem {...tool} {...rest} disabled={rest.disabled || !isEnabled} />
}
