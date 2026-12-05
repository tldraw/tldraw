import { Dialog, Select } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { TLA_MENU_POSITION } from '../tla/components/tla-menu/tla-menu-position'
import { TlaButton } from '../tla/components/TlaButton/TlaButton'
import { TlaIcon } from '../tla/components/TlaIcon/TlaIcon'
import menu from '../tla/components/tla-menu/menu.module.css'
import sidebar from '../tla/components/TlaSidebar/sidebar.module.css'

// TlaMenuSelect portals into the active editor. This standalone page uses the document portal.
export function Menu({
	name,
	value,
	items,
	onChange,
}: {
	name: string
	value: string
	items: [string, string][]
	onChange(value: string): void
}) {
	const inSidebar = name === 'Machine' || name === 'Series'
	return (
		<Select.Root value={value || 'none'} onValueChange={(v) => onChange(v === 'none' ? '' : v)}>
			<Select.Trigger
				aria-label={name}
				className={
					inSidebar
						? sidebar.sidebarWorkspaceSwitcherTrigger + ' ' + sidebar.hoverable
						: menu.menuSelectTrigger + ' picker'
				}
			>
				<span className={inSidebar ? sidebar.sidebarWorkspaceSwitcherLabel : 'selected'}>
					{items.find(([id]) => id === value)?.[1]}
				</span>
				<TlaIcon icon={inSidebar ? 'chevron-up-down' : 'chevron-down'} />
			</Select.Trigger>
			<Select.Portal>
				<Select.Content
					className={menu.menuSelectContent + ' options'}
					position="popper"
					align={inSidebar ? 'start' : 'end'}
					{...TLA_MENU_POSITION}
				>
					<Select.Viewport>
						{items.map(([id, label]) => (
							<Select.Item key={id} value={id || 'none'} className={menu.menuSelectOption}>
								<Select.ItemIndicator>
									<TlaIcon icon="check" />
								</Select.ItemIndicator>
								<Select.ItemText>{label}</Select.ItemText>
							</Select.Item>
						))}
					</Select.Viewport>
				</Select.Content>
			</Select.Portal>
		</Select.Root>
	)
}

export function Popup({
	title,
	trigger,
	children,
}: {
	title: string
	trigger: ReactElement
	children: ReactNode
}) {
	return (
		<Dialog.Root>
			<Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
			<Dialog.Portal>
				<Dialog.Overlay className="tlui-dialog__overlay" />
				<div className="tlui-dialog__positioner">
					<Dialog.Content className="tlui-dialog__content popup" aria-describedby={undefined}>
						<div className="tlui-dialog__header">
							<Dialog.Title className="tlui-dialog__header__title">{title}</Dialog.Title>
							<Dialog.Close className={sidebar.sidebarToggle} aria-label="Close">
								<TlaIcon icon="close" />
							</Dialog.Close>
						</div>
						<div className="tlui-dialog__body">{children}</div>
						<div className="tlui-dialog__footer__actions">
							<Dialog.Close asChild>
								<TlaButton>Done</TlaButton>
							</Dialog.Close>
						</div>
					</Dialog.Content>
				</div>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
