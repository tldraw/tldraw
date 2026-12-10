import {
	type ButtonHTMLAttributes,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useState,
} from 'react'
import {
	defineMessages,
	useDialogs,
	useEditor,
	useTranslation,
	useValue,
	type TLLibrary,
	type TLLibraryId,
	type TLLibraryItemId,
	type VecModel,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import type { TLLibraryItem } from '../lib/schema'
import { getContextMenuHandlers, openContextMenu } from '../ui/context-menu'
import { ItemGrid, ItemGridTile } from '../ui/item-grid'
import { ItemMenu as DefaultItemMenu, getItemMenuId } from '../ui/item-menu'
import { ItemTile as DefaultItemTile } from '../ui/item-tile'
import { AddSelectionTile as DefaultAddSelectionTile } from './add-selection-tile'
import { EmptyLibrary as DefaultEmptyLibrary } from './empty-library'
import { ItemDetailsDialog } from './item-details-dialog'
import type { TLLibraryItemOrdering } from './item-order'
import { useLibrariesComponentOverrides } from './libraries-components'
import { useLongPress, withHandlers } from './long-press'
import { useHasBeenNearView } from './near-view'
import type { PrepareItemContent } from './save-shapes'
import { activeLibraryItemId } from './state'
import { libraryCan, useLibraryCan } from './use-library-can'
import { useLibraryItemActions } from './use-library-item-actions'
import { useLibraryItems } from './use-library-items'
import { useThumbnailUrls } from './use-library-thumbnail-urls'
import { useSaveSelectionToLibrary } from './use-save-selection-to-library'

const messages = defineMessages({
	noResults: { id: 'libraries.search.no-results', defaultMessage: 'No items found' },
	unnamedItem: { id: 'libraries.unnamed-item', defaultMessage: 'Unnamed item' },
})

export interface LibraryItemsProps {
	source: LibrarySource
	library: TLLibrary
	/** Where the tiles are measured for their thumbnail size. */
	container: HTMLElement | null
	getItemProps(itemId: TLLibraryItemId): ButtonHTMLAttributes<HTMLButtonElement>
	placeItem(itemId: TLLibraryItemId): void
	ordering: TLLibraryItemOrdering
	reversed: boolean
	/** Shows only the items it accepts, without the tile for adding the selection, as search does. */
	itemFilter?(item: TLLibraryItem): boolean
	prepareItemContent?: PrepareItemContent
}

export function LibraryItems({
	source,
	library,
	container,
	getItemProps,
	placeItem,
	ordering,
	reversed,
	itemFilter,
	prepareItemContent,
}: LibraryItemsProps) {
	const editor = useEditor()
	const msg = useTranslation()
	const { addDialog } = useDialogs()
	const overrides = useLibrariesComponentOverrides()
	const {
		ItemTile = DefaultItemTile,
		ItemMenu = DefaultItemMenu,
		EmptyLibrary = DefaultEmptyLibrary,
		AddSelectionTile = DefaultAddSelectionTile,
	} = overrides
	const libraryId = library.id
	const listed = useLibraryItems(source, libraryId, { ordering, reversed })
	const items = useMemo(
		() => (itemFilter ? listed.filter(itemFilter) : listed),
		[listed, itemFilter]
	)
	const [nearItemIds, setNearItemIds] = useState<ReadonlySet<TLLibraryItemId>>(() => new Set())
	const markNear = useCallback(
		(itemId: TLLibraryItemId) =>
			setNearItemIds((ids) => (ids.has(itemId) ? ids : new Set(ids).add(itemId))),
		[]
	)
	const thumbnailUrls = useThumbnailUrls(source, items, { container }, nearItemIds)
	const canAdd =
		useLibraryCan(source, 'create-library-items', { items: [{ libraryId }] }) && !itemFilter
	const deletableIds = useValue(
		'deletable library items',
		() =>
			new Set(
				items
					.filter((item) => libraryCan(editor, source, 'delete-library-items', { items: [item] }))
					.map((item) => item.id)
			),
		[editor, source, items]
	)
	const { move, copy, requestDelete, moveTargets, copyTargets } = useLibraryItemActions(
		source,
		libraryId
	)
	// Every item has Details, so it has a menu whatever the source allows.
	const hasItemMenu = ItemMenu !== null
	const getPressProps = useLongPress(true)
	const getTileProps = useCallback(
		(itemId: TLLibraryItemId) => {
			const props = getItemProps(itemId)
			if (!hasItemMenu) return props
			const open = (opener?: HTMLElement, point?: VecModel) =>
				openContextMenu(editor, getItemMenuId(itemId), { opener, point })
			const contextMenu = getContextMenuHandlers(open)
			return withHandlers(
				{ ...props, onContextMenu: contextMenu.onContextMenu },
				{ ...getPressProps(() => open()), onKeyDown: contextMenu.onKeyDown }
			)
		},
		[getItemProps, hasItemMenu, editor, getPressProps]
	)
	const { saveSelection } = useSaveSelectionToLibrary(source, prepareItemContent)
	const hasSelection = useValue('has selection', () => editor.getSelectedShapeIds().length > 0, [
		editor,
	])

	const loading = useValue(
		'library items loading',
		() => !!source.isLoadingItems && source.isLoadingItems(libraryId),
		[source, libraryId]
	)

	if (items.length === 0 && !canAdd) {
		if (loading) return null
		if (itemFilter) return <p className="tlui-libraries-panel__empty">{msg(messages.noResults)}</p>
		return EmptyLibrary && <EmptyLibrary library={library} />
	}

	const addSelectionTile = canAdd && AddSelectionTile && (
		<AddSelectionTile
			library={library}
			hasSelection={hasSelection}
			onAddSelection={() => saveSelection(libraryId)}
		/>
	)

	return (
		<>
			<ItemGrid>
				{ItemTile &&
					items.map((item) => (
						<NearViewTile key={item.id} itemId={item.id} onNear={markNear}>
							<ItemTile
								item={item}
								name={item.name}
								accessibleLabel={item.name ?? msg(messages.unnamedItem)}
								thumbnailUrl={thumbnailUrls[item.id]}
								buttonProps={getTileProps(item.id)}
								menu={
									ItemMenu && (
										<ItemMenu
											item={item}
											id={item.id}
											trigger="none"
											onInsert={() => placeItem(item.id)}
											onShowDetails={() =>
												addDialog({
													component: ({ onClose }) => (
														<ItemDetailsDialog
															source={source}
															item={item}
															library={library}
															onClose={onClose}
														/>
													),
												})
											}
											moveTargets={moveTargets}
											onMove={(toLibraryId) => move(item.id, toLibraryId as TLLibraryId)}
											copyTargets={copyTargets}
											onCopy={(toLibraryId) => copy(item.id, toLibraryId as TLLibraryId)}
											onDelete={
												deletableIds.has(item.id) ? () => requestDelete(item.id) : undefined
											}
										/>
									)
								}
							/>
						</NearViewTile>
					))}
				{addSelectionTile && <ItemGridTile>{addSelectionTile}</ItemGridTile>}
			</ItemGrid>
		</>
	)
}

function NearViewTile({
	itemId,
	onNear,
	children,
}: {
	itemId: TLLibraryItemId
	onNear(itemId: TLLibraryItemId): void
	children: ReactNode
}) {
	const editor = useEditor()
	const [element, setElement] = useState<HTMLLIElement | null>(null)
	const near = useHasBeenNearView(element)
	useLayoutEffect(() => {
		if (near) onNear(itemId)
	}, [near, itemId, onNear])
	const isActive = useValue(
		'library item active',
		() => activeLibraryItemId.get(editor) === itemId,
		[editor, itemId]
	)
	useEffect(() => {
		if (!isActive || !element) return
		// A frame later, so this scroll lands after its section's, which would otherwise cut it short.
		const frame = editor.timers.requestAnimationFrame(() => {
			activeLibraryItemId.set(editor, null)
			element.scrollIntoView({
				block: 'nearest',
				behavior: editor.user.getAnimationSpeed() > 0 ? 'smooth' : 'auto',
			})
		})
		return () => editor.timers.cancelAnimationFrame(frame)
	}, [editor, isActive, element])
	return <li ref={setElement}>{children}</li>
}
