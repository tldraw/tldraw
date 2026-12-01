import { ContextMenu as _ContextMenu } from 'radix-ui'
import { createContext, type PointerEvent, type ReactNode, type RefObject, useContext } from 'react'
import {
	preventDefault,
	TldrawUiDropdownMenuCheckboxItem,
	TldrawUiDropdownMenuGroup,
	TldrawUiDropdownMenuItem,
	TldrawUiDropdownMenuSub,
	TldrawUiDropdownMenuSubContent,
	TldrawUiDropdownMenuSubTrigger,
} from 'tldraw'

const InContextMenuContext = createContext(false)

/**
 * Renders the {@link MenuItem}s inside it as context menu items, for placing them in a submenu of
 * tldraw's context menu, whose items come from a different menu than a dropdown's.
 */
export function InContextMenu({ children }: { children: ReactNode }) {
	return <InContextMenuContext.Provider value>{children}</InContextMenuContext.Provider>
}

function MenuItemRoot({ noClose, children }: { noClose?: boolean; children: ReactNode }) {
	const inContextMenu = useContext(InContextMenuContext)
	if (!inContextMenu) {
		return <TldrawUiDropdownMenuItem noClose={noClose}>{children}</TldrawUiDropdownMenuItem>
	}
	return (
		<_ContextMenu.Item
			asChild
			onSelect={noClose ? preventDefault : undefined}
			// Releasing a right-click over an item would otherwise select it.
			onPointerUp={(e) => {
				if (e.button !== 0) preventDefault(e)
			}}
		>
			{children}
		</_ContextMenu.Item>
	)
}

function keepFocusWhile(holdFocus: boolean) {
	return (e: PointerEvent) => {
		if (holdFocus) e.preventDefault()
	}
}

/** @public */
export interface MenuItemProps {
	buttonRef?: RefObject<HTMLButtonElement | null>
	label: string
	/** Muted text after the label, such as who a library belongs to. */
	detail?: string
	danger?: boolean
	noClose?: boolean
	/** Stops the menu moving focus to the item on hover, which would blur and commit a rename. */
	holdFocus?: boolean
	onClick(): void
}

/**
 * An item in the panel's menus, exported as `LibraryMenuItem` for a host's own items in
 * {@link LibrariesPanelProps.menuItems}.
 * @public @react
 */
export function MenuItem({
	buttonRef,
	label,
	detail,
	danger,
	noClose,
	holdFocus = false,
	onClick,
}: MenuItemProps) {
	const keepFocus = keepFocusWhile(holdFocus)
	return (
		<MenuItemRoot noClose={noClose}>
			<button
				ref={buttonRef}
				type="button"
				className={
					danger
						? 'tlui-libraries-menu__item tlui-libraries-menu__item--danger'
						: 'tlui-libraries-menu__item'
				}
				onClick={onClick}
				onPointerMove={keepFocus}
				onPointerLeave={keepFocus}
			>
				<span>{label}</span>
				{detail && <span className="tlui-libraries-menu__item-detail">{detail}</span>}
			</button>
		</MenuItemRoot>
	)
}

/** Stays open when picked, so several options can be set in one visit. */
export function MenuCheckboxItem({
	label,
	checked,
	radio,
	onSelect,
}: {
	label: string
	checked: boolean
	radio?: boolean
	onSelect(): void
}) {
	return (
		<TldrawUiDropdownMenuCheckboxItem
			title={label}
			checked={checked}
			radio={radio}
			onSelect={onSelect}
		>
			<span className="tlui-button__label">{label}</span>
		</TldrawUiDropdownMenuCheckboxItem>
	)
}

export function MenuSubmenu({
	id,
	label,
	holdFocus = false,
	children,
}: {
	id: string
	label: string
	/** As for {@link MenuItem}. */
	holdFocus?: boolean
	children: ReactNode
}) {
	// The submenu trigger takes no event handlers, so its wrapper does what MenuItem's holdFocus does.
	const keepFocus = keepFocusWhile(holdFocus)
	return (
		<TldrawUiDropdownMenuSub id={id}>
			<div
				className="tlui-libraries-menu__submenu-trigger"
				onPointerMoveCapture={keepFocus}
				onPointerOutCapture={keepFocus}
			>
				<TldrawUiDropdownMenuSubTrigger label={label} />
			</div>
			<TldrawUiDropdownMenuSubContent alignOffset={-2} sideOffset={0}>
				<TldrawUiDropdownMenuGroup className="tlui-libraries-menu__submenu">
					{children}
				</TldrawUiDropdownMenuGroup>
			</TldrawUiDropdownMenuSubContent>
		</TldrawUiDropdownMenuSub>
	)
}

/** @public */
export interface LibraryMenuTarget {
	id: string
	name: string
	/** Muted text after the name, such as its owner's name where the name alone is ambiguous. */
	detail?: string
}

/** Menu items for libraries to send something to, in the order given. */
export function MenuTargetItems({
	targets,
	onSelect,
}: {
	targets: LibraryMenuTarget[]
	onSelect(libraryId: string): void
}) {
	return targets.map((target) => (
		<MenuItem
			key={target.id}
			label={target.name}
			detail={target.detail}
			onClick={() => onSelect(target.id)}
		/>
	))
}
