import {
	type ButtonHTMLAttributes,
	type CSSProperties,
	type SyntheticEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { useEditor, useValue, type TLLibrary, type TLLibraryItemId } from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import { getContextMenuHandlers, openContextMenu } from '../ui/context-menu'
import { LibraryMenu as DefaultLibraryMenu } from '../ui/library-menu'
import { useLibrariesComponentOverrides } from './libraries-components'
import { LibraryItems } from './library-items'
import { LibrarySectionHeader as DefaultLibrarySectionHeader } from './library-section-header'
import { useLongPress } from './long-press'
import { useHasBeenNearView, useStuckMarker } from './near-view'
import type { PrepareItemContent } from './save-shapes'
import { activeLibraryId, activeLibraryItemId, collapsedLibraryIds } from './state'
import { useItemOrdering } from './use-item-ordering'
import { useLibraryActions } from './use-library-actions'
import { useLibraryCollapsed } from './use-library-collapsed'

/** Unfolds and scrolls into view when it becomes the active library, e.g. from a toast's "Open". */
export function LibrarySection({
	source,
	library,
	depth = 0,
	getItemProps,
	placeItem,
	prepareItemContent,
	isDropTarget,
}: {
	source: LibrarySource
	library: TLLibrary
	/** How many libraries it's inside, which indents it. */
	depth?: number
	getItemProps(itemId: TLLibraryItemId): ButtonHTMLAttributes<HTMLButtonElement>
	placeItem(itemId: TLLibraryItemId): void
	prepareItemContent?: PrepareItemContent
	/** Whether shapes dragged on the canvas would be saved to it if released now. */
	isDropTarget?: boolean
}) {
	const editor = useEditor()
	const { LibrarySectionHeader = DefaultLibrarySectionHeader, LibraryMenu = DefaultLibraryMenu } =
		useLibrariesComponentOverrides()
	const { isRenaming, onRenameComplete, onRenameCancel, menuActions } = useLibraryActions(
		source,
		library
	)
	const ref = useRef<HTMLElement | null>(null)
	// Also in state, so the tiles can measure once it mounts. The ref stays for the scroll below,
	// which runs before a state update would land.
	const [element, setElement] = useState<HTMLElement | null>(null)
	const setRef = useCallback((el: HTMLElement | null) => {
		ref.current = el
		setElement(el)
	}, [])
	const libraryId = library.id
	const [collapsed, setCollapsed] = useLibraryCollapsed(libraryId)
	const isActive = useValue('library active', () => activeLibraryId.get(editor) === libraryId, [
		editor,
		libraryId,
	])
	// Read while rendering, not in the effect: the tile's effect runs first and clears it.
	const isItemActive = useValue(
		'library item targeted',
		() => activeLibraryItemId.get(editor) !== null,
		[editor]
	)
	useEffect(() => {
		if (!isActive) return
		collapsedLibraryIds.update(editor, (ids) => ids.filter((id) => id !== libraryId))
		// An item's tile scrolls itself into view, and scrolling this section after it would cut
		// that scroll short.
		if (ref.current && !isItemActive) {
			ref.current.scrollIntoView({
				block: 'nearest',
				behavior: editor.user.getAnimationSpeed() > 0 ? 'smooth' : 'auto',
			})
		}
		activeLibraryId.set(editor, null)
	}, [editor, isActive, isItemActive, libraryId])

	const nearView = useHasBeenNearView(element)
	useEffect(() => {
		if (!collapsed && nearView && source.loadItems) source.loadItems(libraryId)
	}, [source, libraryId, collapsed, nearView])

	// Marks the section while its header is stuck over its items, which shows the header's menu
	// button. A 1px sentinel at the section's top has left the scroller's top edge by then; the
	// header can't be watched itself, as the first one rests where it sticks.
	const top = useRef<HTMLDivElement | null>(null)
	useStuckMarker(element, top)

	// Where the section was when it was last moved up or down, until it has moved: the panel then
	// scrolls by as much, so it stays under the pointer rather than jumping away with its menu.
	const topBeforeMove = useRef<number | null>(null)
	const forgetTop = useRef<number | undefined>(undefined)
	useLayoutEffect(() => {
		const el = ref.current
		if (!el || topBeforeMove.current === null) return
		const moved = el.getBoundingClientRect().top - topBeforeMove.current
		if (moved === 0) return
		topBeforeMove.current = null
		editor.timers.clearTimeout(forgetTop.current)
		forgetTop.current = undefined
		const scroller = el.closest('.tlui-libraries-sections')
		if (scroller) scroller.scrollTop += moved
		// The scroll stops short at either end of the list, which can leave the section out of view.
		const header = el.firstElementChild ?? el
		if (header.scrollIntoView) header.scrollIntoView({ block: 'nearest' })
	})
	useEffect(() => () => editor.timers.clearTimeout(forgetTop.current), [editor])
	const keepingPlace = (move: (() => void) | undefined) =>
		move &&
		(() => {
			if (ref.current) topBeforeMove.current = ref.current.getBoundingClientRect().top
			// A move that fails, or changes nothing, mustn't leave a later layout change scrolling the panel.
			// The last move's timer is dropped, or it would end this one's wait early.
			editor.timers.clearTimeout(forgetTop.current)
			forgetTop.current = editor.timers.setTimeout(() => {
				topBeforeMove.current = null
				forgetTop.current = undefined
			}, 1000)
			move()
		})

	const { ordering, reversed } = useItemOrdering(source)
	const menuId = `libraries-library-menu-${libraryId}`
	const isFixedLibrary = useValue(
		'is fixed library',
		() => {
			if (!source.getLibraryPlacement) return false
			const placement = source.getLibraryPlacement(libraryId)
			return placement === 'document' || placement === 'default'
		},
		[source, libraryId]
	)
	const hasMenu = !!LibraryMenu && !isFixedLibrary
	const opensMenu = hasMenu && !isRenaming
	const contextMenu = getContextMenuHandlers((opener, point) =>
		openContextMenu(editor, menuId, { opener, point })
	)
	const headerPress = useLongPress(opensMenu)(() => openContextMenu(editor, menuId))
	const inHeader = (e: SyntheticEvent<HTMLElement>) => {
		const header = e.currentTarget.firstElementChild
		return !!header && header.contains(e.target as Node)
	}

	return (
		<section
			ref={setRef}
			className="tlui-libraries-section"
			data-library-id={libraryId}
			data-drop-target={isDropTarget || undefined}
			style={depth > 0 ? ({ '--tlui-libraries-section-depth': depth } as CSSProperties) : undefined}
			{...headerPress}
			onPointerDown={(e) => {
				if (headerPress.onPointerDown && inHeader(e)) headerPress.onPointerDown(e)
			}}
			onContextMenu={(e) => {
				if (opensMenu && inHeader(e)) contextMenu.onContextMenu(e)
			}}
			onKeyDown={(e) => {
				if (opensMenu && inHeader(e)) contextMenu.onKeyDown(e)
			}}
		>
			{LibrarySectionHeader && (
				<LibrarySectionHeader
					source={source}
					library={library}
					collapsed={collapsed}
					onToggleCollapsed={() => setCollapsed(!collapsed)}
					menu={
						hasMenu && (
							<LibraryMenu
								source={source}
								library={library}
								id={menuId}
								{...menuActions}
								onMoveUp={keepingPlace(menuActions.onMoveUp)}
								onMoveDown={keepingPlace(menuActions.onMoveDown)}
							/>
						)
					}
					isRenaming={isRenaming}
					onRenameComplete={onRenameComplete}
					onRenameCancel={onRenameCancel}
				/>
			)}
			{!collapsed && (
				<LibraryItems
					source={source}
					library={library}
					container={element}
					getItemProps={getItemProps}
					placeItem={placeItem}
					ordering={ordering}
					reversed={reversed}
					prepareItemContent={prepareItemContent}
				/>
			)}
			<div ref={top} className="tlui-libraries-section__top" aria-hidden />
		</section>
	)
}
