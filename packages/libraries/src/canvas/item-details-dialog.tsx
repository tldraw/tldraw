import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
	defineMessages,
	TldrawUiDialogBody,
	TldrawUiDialogCloseButton,
	TldrawUiDialogHeader,
	TldrawUiDialogTitle,
	useEditor,
	useTranslation,
	useValue,
	type TLLibrary,
	type TLLibraryId,
	type TLLibraryThumbnail,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import { getThumbnailForColorMode, type TLLibraryItem } from '../lib/schema'
import { ItemMenu } from '../ui/item-menu'
import { RenameInput } from '../ui/rename-input'
import { useLibraryCan } from './use-library-can'
import { useLibraryItemActions } from './use-library-item-actions'
import { useLibraryThumbnailUrls } from './use-library-thumbnail-urls'

const messages = defineMessages({
	title: { id: 'libraries.item-details.title', defaultMessage: 'Details' },
	unnamedItem: { id: 'libraries.unnamed-item', defaultMessage: 'Unnamed item' },
	name: { id: 'libraries.item-details.name', defaultMessage: 'Name' },
	library: { id: 'libraries.item-details.library', defaultMessage: 'Library' },
	created: { id: 'libraries.item-details.created', defaultMessage: 'Created on' },
	createdOn: { id: 'libraries.item-details.saved-on', defaultMessage: '{date, date, medium}' },
	createdBy: { id: 'libraries.item-details.created-by', defaultMessage: 'Created by' },
})

/**
 * Renders Details as a view of a dialog that's already open, such as Browse, in place of a dialog
 * of its own: the view's header, given the item's name and menu, in place of a header with a ✕.
 */
export type RenderItemDetailsHeader = (parts: { itemName: string; menu?: ReactNode }) => ReactNode

export interface ItemDetailsDialogProps {
	source: LibrarySource
	item: TLLibraryItem
	library: TLLibrary
	onClose(): void
	renderHeader?: RenderItemDetailsHeader
}

/**
 * An item's preview and facts, with a menu to rename, move, copy or delete it. It follows the item
 * to the library it's moved to, and closes once the item is deleted.
 */
export function ItemDetailsDialog({
	source,
	item: initialItem,
	library: initialLibrary,
	onClose,
	renderHeader = renderDialogHeader,
}: ItemDetailsDialogProps) {
	const msg = useTranslation()
	const [shownItem, setShownItem] = useState({
		id: initialItem.id,
		libraryId: initialItem.libraryId,
	})
	const [moving, setMoving] = useState(false)
	const libraryId = shownItem.libraryId
	const current = useValue(
		'item details item',
		() => source.getItems(libraryId).find((i) => i.id === shownItem.id),
		[source, libraryId, shownItem.id]
	)
	const [lastItem, setLastItem] = useState(initialItem)
	useEffect(() => {
		if (current) setLastItem(current)
	}, [current])
	const item = current ?? lastItem
	const shown = useRef(current !== undefined)
	useEffect(() => {
		if (current) shown.current = true
		else if (shown.current && !moving) onClose()
	}, [current, moving, onClose])
	const library = useValue(
		'item details library',
		() =>
			[
				...source.getLibraries(),
				...(source.getAvailableLibraries ? source.getAvailableLibraries() : []),
			].find((l) => l.id === libraryId),
		[source, libraryId]
	)
	const libraryName = library ? library.name : initialLibrary.name
	const details = useValue(
		'item details',
		() => (source.getItemDetails ? source.getItemDetails(item) : {}),
		[source, item]
	)
	// As the library it's shown in has it, which it may not yet while it moves there.
	const shownItemRecord = item.libraryId === libraryId ? item : { ...item, libraryId }
	const canRename = useLibraryCan(source, 'update-library-items', { items: [shownItemRecord] })
	const canDelete = useLibraryCan(source, 'delete-library-items', { items: [shownItemRecord] })
	const { rename, move, copy, requestDelete, moveTargets, copyTargets } = useLibraryItemActions(
		source,
		libraryId
	)
	const [renaming, setRenaming] = useState(false)
	const [element, setElement] = useState<HTMLElement | null>(null)
	const items = useMemo(() => [item], [item])
	const thumbnailUrl = useLibraryThumbnailUrls(source, items, { container: element })[item.id]
	const name = item.name ?? msg(messages.unnamedItem)

	return (
		<>
			{renderHeader({
				itemName: name,
				menu: (
					<ItemMenu
						id={`${item.id}-details`}
						onRename={canRename ? () => setRenaming(true) : undefined}
						moveTargets={moveTargets}
						onMove={(toLibraryId) => {
							setMoving(true)
							move(item.id, toLibraryId as TLLibraryId).then((movedId) => {
								if (movedId) setShownItem({ id: movedId, libraryId: toLibraryId as TLLibraryId })
								setMoving(false)
							})
						}}
						copyTargets={copyTargets}
						onCopy={(toLibraryId) => copy(item.id, toLibraryId as TLLibraryId)}
						onDelete={canDelete ? () => requestDelete(item.id) : undefined}
					/>
				),
			})}
			<TldrawUiDialogBody className={bodyClassName(renderHeader)}>
				<div ref={setElement}>
					<span className="tlui-libraries-tile__thumbnail">
						{thumbnailUrl && <img src={thumbnailUrl} alt="" draggable={false} />}
					</span>
				</div>
				{details.description && (
					<p className="tlui-libraries-details__description">{details.description}</p>
				)}
				<dl ref={focusDialog} className="tlui-libraries-details__facts">
					<dt>{msg(messages.name)}</dt>
					<dd>
						{renaming && (
							<RenameInput
								className="tlui-libraries-details__rename"
								defaultValue={item.name ?? ''}
								onComplete={(newName) => {
									setRenaming(false)
									rename(item.id, newName)
								}}
								onCancel={() => setRenaming(false)}
							/>
						)}
						{!renaming && canRename && (
							<button
								type="button"
								className="tlui-libraries-details__name"
								onClick={() => setRenaming(true)}
							>
								{name}
							</button>
						)}
						{!renaming && !canRename && name}
					</dd>
					<dt>{msg(messages.library)}</dt>
					<dd>{libraryName}</dd>
					{item.createdAt !== undefined && (
						<>
							<dt>{msg(messages.created)}</dt>
							<dd>{msg(messages.createdOn, { date: item.createdAt })}</dd>
						</>
					)}
					{details.creatorName && (
						<>
							<dt>{msg(messages.createdBy)}</dt>
							<dd>{details.creatorName}</dd>
						</>
					)}
				</dl>
			</TldrawUiDialogBody>
		</>
	)
}

export interface ReadOnlyItemDetailsDialogProps {
	name?: string
	libraryName: string
	thumbnail?: TLLibraryThumbnail
	renderHeader?: RenderItemDetailsHeader
}

/** The preview and facts of an item that can't be changed, such as one of a pack not yet added. */
export function ReadOnlyItemDetailsDialog({
	name,
	libraryName,
	thumbnail,
	renderHeader = renderDialogHeader,
}: ReadOnlyItemDetailsDialogProps) {
	const editor = useEditor()
	const msg = useTranslation()
	const colorMode = useValue('color mode', () => editor.getColorMode(), [editor])
	const thumbnailUrl = thumbnail && getThumbnailForColorMode(thumbnail, colorMode)
	return (
		<>
			{renderHeader({ itemName: name ?? msg(messages.unnamedItem) })}
			<TldrawUiDialogBody className={bodyClassName(renderHeader)}>
				<div>
					<span className="tlui-libraries-tile__thumbnail">
						{thumbnailUrl && <img src={thumbnailUrl} alt="" draggable={false} />}
					</span>
				</div>
				<dl ref={focusDialog} className="tlui-libraries-details__facts">
					<dt>{msg(messages.name)}</dt>
					<dd>{name ?? msg(messages.unnamedItem)}</dd>
					<dt>{msg(messages.library)}</dt>
					<dd>{libraryName}</dd>
				</dl>
			</TldrawUiDialogBody>
		</>
	)
}

const renderDialogHeader: RenderItemDetailsHeader = ({ menu }) => (
	<DetailsDialogHeader menu={menu} />
)

function DetailsDialogHeader({ menu }: { menu?: ReactNode }) {
	const msg = useTranslation()
	return (
		<TldrawUiDialogHeader className="tlui-libraries-details__header">
			<TldrawUiDialogTitle>{msg(messages.title)}</TldrawUiDialogTitle>
			{menu}
			<TldrawUiDialogCloseButton />
		</TldrawUiDialogHeader>
	)
}

function bodyClassName(renderHeader: RenderItemDetailsHeader) {
	return renderHeader === renderDialogHeader
		? 'tlui-libraries-details'
		: 'tlui-libraries-details tlui-libraries-details--view'
}

/** Focuses the dialog itself on open, so its first button isn't focused and doesn't show its tooltip. */
function focusDialog(element: HTMLElement | null) {
	if (!element) return
	const dialog = element.closest<HTMLElement>('.tlui-dialog__content')
	if (dialog) dialog.focus()
}
