import { defineMessages, PageRecordType, TLPageId, useEditor, useValue } from '@tldraw/editor'
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useUiEvents } from '../../context/events'
import { useTranslation } from '../../hooks/useTranslation/useTranslation'
import { TldrawUiButton } from '../primitives/Button/TldrawUiButton'
import { TldrawUiButtonIcon } from '../primitives/Button/TldrawUiButtonIcon'
import { TldrawUiMenuContextProvider } from '../primitives/menus/TldrawUiMenuContext'
import { TldrawUiMenuGroup } from '../primitives/menus/TldrawUiMenuGroup'
import { TldrawUiMenuItem } from '../primitives/menus/TldrawUiMenuItem'
import {
	TldrawUiDropdownMenuContent,
	TldrawUiDropdownMenuRoot,
	TldrawUiDropdownMenuTrigger,
} from '../primitives/TldrawUiDropdownMenu'
import {
	canDeletePage,
	canDuplicatePage,
	canUpdatePage,
	onMovePage,
	pageItemContextMenuPoint,
} from './edit-pages-shared'

const messages = defineMessages({
	pageMenuSubmenuDelete: { id: 'page-menu.submenu.delete', defaultMessage: 'Delete' },
	pageMenuSubmenuDuplicatePage: {
		id: 'page-menu.submenu.duplicate-page',
		defaultMessage: 'Duplicate',
	},
	pageMenuSubmenuMoveDown: { id: 'page-menu.submenu.move-down', defaultMessage: 'Move down' },
	pageMenuSubmenuMoveUp: { id: 'page-menu.submenu.move-up', defaultMessage: 'Move up' },
	pageMenuSubmenuRename: { id: 'page-menu.submenu.rename', defaultMessage: 'Rename' },
	pageMenuSubmenuTitle: { id: 'page-menu.submenu.title', defaultMessage: 'Menu' },
})

/** @public */
export interface PageItemSubmenuProps {
	index: number
	item: { id: string; name: string }
	listSize: number
	onRename?(): void
}
/** @public @react */
export const PageItemSubmenu = memo<PageItemSubmenuProps>(function PageItemSubmenu({
	index,
	listSize,
	item,
	onRename,
}) {
	const editor = useEditor()
	const msg = useTranslation()
	const trackEvent = useUiEvents()
	const pageId = item.id as TLPageId
	const menuId = `page item submenu ${index}`
	// These checks walk every shape on the page, so only run them while the menu is open.
	const canDuplicate = useValue(
		'can duplicate page',
		() => editor.menus.isMenuOpen(menuId) && canDuplicatePage(editor, pageId),
		[editor, menuId, pageId]
	)
	const canUpdate = useValue(
		'can update page',
		() => editor.menus.isMenuOpen(menuId) && canUpdatePage(editor, pageId),
		[editor, menuId, pageId]
	)
	const canDelete = useValue(
		'can delete page',
		() => editor.menus.isMenuOpen(menuId) && canDeletePage(editor, pageId),
		[editor, menuId, pageId]
	)

	const onDuplicate = useCallback(() => {
		editor.markHistoryStoppingPoint('creating page')
		const newId = PageRecordType.createId()
		editor.duplicatePage(item.id as TLPageId, newId)
		trackEvent('duplicate-page', { source: 'page-menu' })
	}, [editor, item, trackEvent])

	const onMoveUp = useCallback(() => {
		onMovePage(editor, item.id as TLPageId, index, index - 1, trackEvent)
	}, [editor, item, index, trackEvent])

	const onMoveDown = useCallback(() => {
		onMovePage(editor, item.id as TLPageId, index, index + 1, trackEvent)
	}, [editor, item, index, trackEvent])

	const onDelete = useCallback(() => {
		editor.markHistoryStoppingPoint('deleting page')
		editor.deletePage(item.id as TLPageId)
		trackEvent('delete-page', { source: 'page-menu' })
	}, [editor, item, trackEvent])

	const contextMenuPoint = useValue(pageItemContextMenuPoint)
	const isOpen = useValue('isOpen', () => editor.menus.isMenuOpen(menuId), [editor, menuId])
	const point =
		isOpen &&
		contextMenuPoint &&
		contextMenuPoint.editor === editor &&
		contextMenuPoint.index === index
			? contextMenuPoint
			: null
	const pointX = point ? point.x : null
	const pointY = point ? point.y : null
	const rAnchor = useRef<HTMLSpanElement>(null)
	useLayoutEffect(() => {
		const anchor = rAnchor.current
		const parent = anchor && anchor.offsetParent
		if (!anchor || !parent || pointX === null || pointY === null) return
		const rect = parent.getBoundingClientRect()
		anchor.style.left = `${pointX - rect.left}px`
		anchor.style.top = `${pointY - rect.top}px`
	}, [pointX, pointY])

	// Forgotten once the menu closes, so it next opens from the button.
	useEffect(() => {
		if (isOpen) return
		const current = pageItemContextMenuPoint.get()
		if (current && current.editor === editor && current.index === index) {
			pageItemContextMenuPoint.set(null)
		}
	}, [isOpen, editor, index])

	const button = (
		<TldrawUiButton
			type="icon"
			tooltip={msg(messages.pageMenuSubmenuTitle)}
			title={msg(messages.pageMenuSubmenuTitle)}
			data-testid="page-menu.item-submenu"
		>
			<TldrawUiButtonIcon icon="dots-vertical" small />
		</TldrawUiButton>
	)

	return (
		<TldrawUiDropdownMenuRoot id={menuId}>
			{point ? (
				<>
					{button}
					<TldrawUiDropdownMenuTrigger>
						<span
							ref={rAnchor}
							aria-hidden
							style={{ position: 'absolute', width: 0, height: 0, pointerEvents: 'none' }}
						/>
					</TldrawUiDropdownMenuTrigger>
				</>
			) : (
				<TldrawUiDropdownMenuTrigger>{button}</TldrawUiDropdownMenuTrigger>
			)}
			<TldrawUiDropdownMenuContent side="bottom" align="start" alignOffset={0} sideOffset={0}>
				<TldrawUiMenuContextProvider type="menu" sourceId="page-menu">
					<TldrawUiMenuGroup id="modify">
						{onRename && (
							<TldrawUiMenuItem
								id="rename"
								label={messages.pageMenuSubmenuRename.id}
								onSelect={onRename}
								disabled={!canUpdate}
							/>
						)}
						<TldrawUiMenuItem
							id="duplicate"
							label={messages.pageMenuSubmenuDuplicatePage.id}
							onSelect={onDuplicate}
							disabled={!canDuplicate}
						/>
						{index > 0 && (
							<TldrawUiMenuItem
								id="move-up"
								onSelect={onMoveUp}
								label={messages.pageMenuSubmenuMoveUp.id}
								disabled={!canUpdate}
							/>
						)}
						{index < listSize - 1 && (
							<TldrawUiMenuItem
								id="move-down"
								label={messages.pageMenuSubmenuMoveDown.id}
								onSelect={onMoveDown}
								disabled={!canUpdate}
							/>
						)}
					</TldrawUiMenuGroup>
					{listSize > 1 && (
						<TldrawUiMenuGroup id="delete">
							<TldrawUiMenuItem
								id="delete"
								onSelect={onDelete}
								label={messages.pageMenuSubmenuDelete.id}
								disabled={!canDelete}
							/>
						</TldrawUiMenuGroup>
					)}
				</TldrawUiMenuContextProvider>
			</TldrawUiDropdownMenuContent>
		</TldrawUiDropdownMenuRoot>
	)
})
