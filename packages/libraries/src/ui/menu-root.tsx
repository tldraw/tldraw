import {
	forwardRef,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import {
	TldrawUiButton,
	TldrawUiButtonIcon,
	TldrawUiDropdownMenuRoot,
	TldrawUiDropdownMenuTrigger,
	useMaybeEditor,
	useMenuIsOpen,
} from 'tldraw'
import { ContextMenuAnchor, forgetContextMenu, hasContextMenuPoint } from './context-menu'

/**
 * A library or item menu, opened from a ⋯ button or, with `trigger` `'none'`, only by its id. Opened
 * at a point, as on a right-click, it shows there even when it has a button.
 *
 * The Radix menu is mounted only while it's open. A mounted Radix menu sets state after every
 * render, so one left mounted in a section re-rendered by each change of a burst passes React's
 * limit on nested updates.
 */
export function MenuRoot({
	id,
	trigger,
	label,
	children,
}: {
	id: string
	trigger: 'button' | 'none'
	label: string
	children: ReactNode
}) {
	const editor = useMaybeEditor()
	const [isOpen, setOpen] = useMenuIsOpen(id)
	const [isMounted, setMounted] = useState(isOpen)
	if (isOpen && !isMounted) setMounted(true)
	const button = useRef<HTMLButtonElement>(null)
	const refocus = useRef(false)

	useEffect(() => () => forgetContextMenu(editor, id), [editor, id])

	// Unmounted a frame after closing, once Radix has handed focus back to its trigger.
	useEffect(() => {
		if (isOpen || !isMounted) return
		const frame = requestAnimationFrame(() => {
			refocus.current = !!button.current && button.current === document.activeElement
			setMounted(false)
		})
		return () => cancelAnimationFrame(frame)
	}, [isOpen, isMounted])

	useLayoutEffect(() => {
		if (isMounted || !refocus.current) return
		refocus.current = false
		if (button.current) button.current.focus()
	}, [isMounted])

	if (!isMounted) {
		if (trigger === 'none') return null
		const open = () => {
			forgetContextMenu(editor, id)
			setOpen(true)
		}
		return (
			<MenuButton
				ref={button}
				label={label}
				onPointerDown={(e) => {
					if (e.button !== 0 || e.ctrlKey) return
					e.preventDefault()
					open()
				}}
				onKeyDown={(e) => {
					if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ArrowDown') return
					e.preventDefault()
					open()
				}}
				// For a click with no press before it, as from a screen reader or `click()`. A press
				// has already opened the menu, which replaces this button before its click.
				onClick={open}
			/>
		)
	}

	return (
		<TldrawUiDropdownMenuRoot id={id}>
			{trigger === 'none' ? (
				<ContextMenuAnchor menuId={id} />
			) : hasContextMenuPoint(editor, id) ? (
				// Opened by a right-click: at the pointer, not from the button.
				<>
					<MenuButton ref={button} label={label} />
					<ContextMenuAnchor menuId={id} />
				</>
			) : (
				<TldrawUiDropdownMenuTrigger>
					<MenuButton ref={button} label={label} />
				</TldrawUiDropdownMenuTrigger>
			)}
			{children}
		</TldrawUiDropdownMenuRoot>
	)
}

interface MenuButtonProps {
	label: string
	onPointerDown?(e: PointerEvent<HTMLButtonElement>): void
	onKeyDown?(e: KeyboardEvent<HTMLButtonElement>): void
	onClick?(e: MouseEvent<HTMLButtonElement>): void
}

const MenuButton = forwardRef<HTMLButtonElement, MenuButtonProps>(function MenuButton(
	{ label, ...handlers },
	ref
) {
	return (
		<TldrawUiButton
			ref={ref}
			type="icon"
			className="tlui-libraries-menu-button"
			tooltip={label}
			title={label}
			aria-haspopup="menu"
			aria-expanded={false}
			{...handlers}
		>
			<TldrawUiButtonIcon icon="dots-vertical" small />
		</TldrawUiButton>
	)
})
