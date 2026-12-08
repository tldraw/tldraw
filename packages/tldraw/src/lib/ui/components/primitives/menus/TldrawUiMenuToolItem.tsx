import { useTools, useToolState } from '../../../hooks/useTools'
import { TldrawUiMenuItem, TLUiMenuItemProps } from './TldrawUiMenuItem'

/** @public */
export type TLUiMenuToolItemProps = {
	toolId?: string
} & Pick<TLUiMenuItemProps, 'isSelected' | 'disabled'>

/** @public @react */
export function TldrawUiMenuToolItem({ toolId = '', ...rest }: TLUiMenuToolItemProps) {
	const tools = useTools()
	const tool = tools[toolId]
	const { available, enabled } = useToolState(tool)
	if (!tool || !available) return null
	return <TldrawUiMenuItem {...tool} {...rest} disabled={rest.disabled || !enabled} />
}
