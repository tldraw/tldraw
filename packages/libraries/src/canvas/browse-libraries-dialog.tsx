import {
	createContext,
	type ReactNode,
	type SyntheticEvent,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import {
	defineMessages,
	TldrawUiButton,
	TldrawUiButtonIcon,
	TldrawUiButtonLabel,
	TldrawUiDialogBody,
	TldrawUiDialogCloseButton,
	TldrawUiDialogFooter,
	TldrawUiDialogHeader,
	TldrawUiDialogTitle,
	TldrawUiIcon,
	useDirection,
	useEditor,
	useShowTooltips,
	useToasts,
	useTranslation,
	useValue,
	type TLLibrary,
	type TLLibraryId,
	type TLLibraryThumbnail,
} from 'tldraw'
import type { LibrarySource, TLLibraryOwner } from '../lib/LibrarySource'
import { getLibraryItemCount, getLibraryPreviewItems } from '../lib/librarySummary'
import { getThumbnailForColorMode, type TLLibraryItem } from '../lib/schema'
import { getContextMenuHandlers, openContextMenu } from '../ui/context-menu'
import { getItemMenuId, ItemMenu, type ItemMenuProps } from '../ui/item-menu'
import { ItemTile } from '../ui/item-tile'
import { LibraryMenu, type LibraryMenuProps } from '../ui/library-menu'
import { RenameInput } from '../ui/rename-input'
import { useBrowseFolds } from './browse-folds'
import {
	type BrowseListedLibrary,
	type BrowseSections,
	getBrowseSections,
	isAddedToDocument,
	keepBrowsePlacement,
} from './browse-groups'
import { CreateLibraryButton } from './create-library-button'
import {
	ItemDetailsDialog,
	ReadOnlyItemDetailsDialog,
	type RenderItemDetailsHeader,
} from './item-details-dialog'
import { CreateLibraryItem, type LibrariesPanelHeaderCreate } from './libraries-panel-header'
import { useLongPress, withHandlers } from './long-press'
import { activeLibraryId, librariesPanelOpen } from './state'
import { useLibraryActions } from './use-library-actions'
import { libraryCan } from './use-library-can'
import { useLibraryItemActions } from './use-library-item-actions'
import { useLibraryThumbnailUrls } from './use-library-thumbnail-urls'

/** Tiles in a row's strip, two rows of five. A library with more items shows one fewer, then a "+ N" tile. */
const PREVIEW_COUNT = 10

const messages = defineMessages({
	renameLibrary: { id: 'libraries.library-menu.rename', defaultMessage: 'Rename' },
	title: { id: 'libraries.browse.title', defaultMessage: 'Browse libraries' },
	empty: { id: 'libraries.browse.empty', defaultMessage: 'No libraries to add.' },
	emptyLibrary: { id: 'libraries.browse.empty-library', defaultMessage: 'This library is empty.' },
	noOwnLibraries: { id: 'libraries.browse.no-own-libraries', defaultMessage: 'No libraries yet' },
	create: { id: 'libraries.panel.create-library', defaultMessage: 'Create library' },
	more: { id: 'libraries.browse.more', defaultMessage: '{count, plural, other {+ #}}' },
	moreLabel: {
		id: 'libraries.browse.more-label',
		defaultMessage: '{count, plural, one {# more item} other {# more items}}',
	},
	add: { id: 'libraries.browse.add', defaultMessage: 'Add to file' },
	view: { id: 'libraries.browse.view', defaultMessage: 'View the items in {name}' },
	back: { id: 'libraries.back', defaultMessage: 'Back' },
	unnamedItem: { id: 'libraries.unnamed-item', defaultMessage: 'Unnamed item' },
	loadErrorTitle: {
		id: 'libraries.browse.load-error.title',
		defaultMessage: "Couldn't load items",
	},
	added: { id: 'libraries.browse.added', defaultMessage: 'Added to file' },
	addErrorTitle: {
		id: 'libraries.browse.add-error.title',
		defaultMessage: "Couldn't add library",
	},
	remove: { id: 'libraries.browse.remove', defaultMessage: 'Remove from file' },
	changeErrorTitle: {
		id: 'libraries.library-error.title',
		defaultMessage: "Couldn't change library",
	},
})

/**
 * A group of the host's own in the "Browse libraries" dialog, listed after the source's, such as
 * libraries an app ships as data.
 * @public
 */
export interface LibraryBrowseGroup {
	id: string
	label: string
	entries: LibraryBrowseEntry[]
}

/** @public */
export interface LibraryBrowseEntry {
	id: string
	name: string
	itemCount: number
	/** Thumbnails of a few of its items. Up to the first ten are shown. */
	previews: (TLLibraryThumbnail | undefined)[]
	/**
	 * Whether the document already shows it: listed with those added to the file as "Added", and
	 * can't be added again.
	 */
	added: boolean
	/**
	 * The library the document shows for it, once added. Where the source lists a library with this
	 * id, the entry is then listed as that library, with the library's own actions, and listed again
	 * as the entry once the document no longer shows it.
	 */
	libraryId?: TLLibraryId
	canAdd: boolean
	/** Adds it to the document, resolving to the id of the library that now shows for it. */
	add(): Promise<TLLibraryId>
	/**
	 * Removes it from the document, leaving the library itself as it is. Leave out where it isn't
	 * added or can't be removed, and it shows as "Added" with no way to remove it.
	 */
	remove?(): Promise<void>
	/**
	 * Loads all its items, for viewing them before adding it. Leave out and it can't be opened to
	 * view them.
	 */
	getItems?(): Promise<LibraryBrowseEntryItem[]>
}

/** An item of a {@link LibraryBrowseEntry}, as shown before the library is added. @public */
export interface LibraryBrowseEntryItem {
	id: string
	name?: string
	thumbnail?: TLLibraryThumbnail
}

/**
 * What the dialog has opened to view, looked up again as the groups change: the source's library,
 * or a host's entry, which is viewed as the library it's added as once it is, and as the entry again
 * once that library is gone.
 */
interface Viewing {
	libraryId?: TLLibraryId
	entryId?: string
}

export interface BrowseLibrariesDialogProps {
	source: LibrarySource
	getBrowseGroups?(): LibraryBrowseGroup[]
	/**
	 * What Browse says under an owner with no libraries, such as "No workspace libraries" where the
	 * owners are workspaces. Called while rendering, so it can use the host's translations. Returns
	 * `undefined` to keep the default, "No libraries yet".
	 */
	getNoLibrariesLabel?(owner: TLLibraryOwner): string | undefined
	/** For "Create library" in the header's menu and the footer. Left out where it isn't allowed. */
	create?: LibrariesPanelHeaderCreate
	/** Closes the dialog, as creating a library does to show it in the panel. */
	onClose?(): void
	/**
	 * Shows it as a view in the libraries sheet in place of a dialog, with a Back button that calls
	 * this where the dialog has its ✕.
	 */
	onBack?(): void
}

/** Keeps the row the user last pressed or focused where it is on screen as the list changes. */
const HoldInViewContext = createContext<((row: HTMLElement) => void) | undefined>(undefined)

function useHoldInView() {
	const held = useRef<{ row: HTMLElement; top: number; stop(): void } | undefined>(undefined)
	useLayoutEffect(() => {
		const hold = held.current
		if (!hold || !hold.row.isConnected) return
		const body = hold.row.closest('.tlui-dialog__body')
		const top = hold.row.getBoundingClientRect().top
		if (body && top !== hold.top) body.scrollTop += top - hold.top
		hold.top = hold.row.getBoundingClientRect().top
	})
	useEffect(() => () => held.current?.stop(), [])
	return useCallback((row: HTMLElement) => {
		if (held.current && held.current.row === row) return
		if (held.current) held.current.stop()
		const body = row.closest('.tlui-dialog__body')
		const onScroll = () => {
			if (held.current) held.current.top = row.getBoundingClientRect().top
		}
		if (body) body.addEventListener('scroll', onScroll, { passive: true })
		held.current = {
			row,
			top: row.getBoundingClientRect().top,
			stop: () => body?.removeEventListener('scroll', onScroll),
		}
	}, [])
}

/** Set where Browse is a view in the libraries sheet: leaves it for the libraries again. */
const SheetBackContext = createContext<(() => void) | undefined>(undefined)

export function BrowseLibrariesDialog({ onBack, ...props }: BrowseLibrariesDialogProps) {
	return (
		<SheetBackContext.Provider value={onBack}>
			<BrowseLibraries {...props} />
		</SheetBackContext.Provider>
	)
}

type BrowseRowEntry = BrowseListedLibrary & { key: string }

/** A group as Browse shows it: under a header that folds it, where it has a name. */
interface BrowseListGroup {
	key: string
	label?: string
	rows: BrowseRowEntry[]
	/** For an owner's group with no libraries: who a library created there would belong to. */
	empty?: { ownerId?: string; ownerName?: string }
}

/** The groups `sections` lists, in its order. */
function getBrowseLists(sections: BrowseSections): BrowseListGroup[] {
	const row = (listed: BrowseListedLibrary): BrowseRowEntry => ({
		...listed,
		key: listed.kind === 'source' ? `source:${listed.library.id}` : `host:${listed.entry.id}`,
	})
	return [
		...sections.owners.map((group) => ({
			key: `owner:${group.ownerId ?? ''}`,
			label: group.ownerName,
			rows: group.libraries.map((library) => row({ kind: 'source', library })),
			empty:
				group.libraries.length === 0
					? { ownerId: group.ownerId, ownerName: group.ownerName }
					: undefined,
		})),
		...sections.hosts.map((group) => ({
			key: `host:${group.id}`,
			label: group.label,
			rows: group.libraries.map(row),
		})),
	]
}

/** The row `viewing` is of, as `rows` list it now. */
function findViewed(rows: BrowseRowEntry[], viewing: Viewing) {
	const { libraryId, entryId } = viewing
	const entryIdOf = (row: BrowseRowEntry) => (row.kind === 'source' ? row.entryId : row.entry.id)
	return (
		rows.find((row) => row.kind === 'source' && row.library.id === libraryId) ??
		rows.find((row) => entryId !== undefined && entryIdOf(row) === entryId)
	)
}

function BrowseLibraries({
	source,
	getBrowseGroups: getHostGroups,
	getNoLibrariesLabel,
	create,
	onClose,
}: Omit<BrowseLibrariesDialogProps, 'onBack'>) {
	const editor = useEditor()
	const sheetBack = useContext(SheetBackContext)
	const msg = useTranslation()
	const nextSections = useValue(
		'browse sections',
		() => getBrowseSections(source, getHostGroups ? getHostGroups() : []),
		[source, getHostGroups]
	)
	const shownSections = useRef<BrowseSections | undefined>(undefined)
	const sections = useMemo(
		() => keepBrowsePlacement(shownSections.current, nextSections),
		[nextSections]
	)
	useLayoutEffect(() => {
		shownSections.current = sections
	}, [sections])
	const groups = useMemo(() => getBrowseLists(sections), [sections])
	const rows = groups.flatMap((group) => group.rows)
	const [collapsed, toggleCollapsed] = useBrowseFolds(source.id)
	const holdInView = useHoldInView()
	const [viewing, setViewing] = useState<Viewing | null>(null)
	const viewed = viewing ? findViewed(rows, viewing) : undefined
	const viewedLibraryId = viewed && viewed.kind === 'source' ? viewed.library.id : undefined
	useLayoutEffect(() => {
		if (viewedLibraryId === undefined) return
		setViewing((current) => current && { ...current, libraryId: viewedLibraryId })
	}, [viewedLibraryId])
	const listRef = useRef<HTMLDivElement>(null)
	useLayoutEffect(() => {
		if (sheetBack || viewing) return
		const content = listRef.current && listRef.current.closest('.tlui-dialog__content')
		if (content instanceof HTMLElement) content.focus()
	}, [sheetBack, viewing])
	const back = () => setViewing(null)
	const close = sheetBack ?? onClose
	const createAndShow = create && {
		owners: create.owners,
		onCreate(ownerId?: string) {
			create.onCreate(ownerId)
			librariesPanelOpen.set(editor, true)
			if (close) close()
		},
	}

	const renderRow = (row: BrowseRowEntry) =>
		row.kind === 'source' ? (
			<SourceLibraryRow
				key={row.key}
				source={source}
				library={row.library}
				onView={() => setViewing({ libraryId: row.library.id, entryId: row.entryId })}
			/>
		) : (
			<HostLibraryRow
				key={row.key}
				entry={row.entry}
				onView={row.entry.getItems ? () => setViewing({ entryId: row.entry.id }) : undefined}
			/>
		)

	if (viewed && viewed.kind === 'source') {
		return <SourceLibraryView source={source} library={viewed.library} onBack={back} />
	}
	if (viewed && viewed.kind === 'host') {
		return <HostLibraryView entry={viewed.entry} onBack={back} />
	}

	return (
		<HoldInViewContext.Provider value={holdInView}>
			<BrowseHeader
				title={msg(messages.title)}
				onBack={sheetBack}
				hidesTitle={!!sheetBack}
				menu={
					createAndShow && (
						<LibraryMenu id="libraries-browse-menu">
							<CreateLibraryItem id="libraries-browse-menu-create" create={createAndShow} />
						</LibraryMenu>
					)
				}
			/>
			<TldrawUiDialogBody className="tlui-libraries-browse tlui-libraries-browse--list">
				<div ref={listRef} className="tlui-libraries-browse__groups">
					{groups.length === 0 && (
						<p className="tlui-libraries-browse__empty tlui-libraries-browse__empty--view">
							{msg(messages.empty)}
						</p>
					)}
					{groups.map((group) => {
						const isCollapsed = group.label !== undefined && collapsed.has(group.key)
						const canCreate =
							!!createAndShow &&
							(group.empty?.ownerId === undefined ||
								createAndShow.owners.some((owner) => owner.id === group.empty?.ownerId))
						return (
							<section
								key={group.key}
								className="tlui-libraries-browse__group"
								aria-label={group.label}
							>
								{group.label !== undefined && (
									<TldrawUiButton
										type="normal"
										className="tlui-libraries-browse__group-toggle"
										aria-expanded={!isCollapsed}
										onClick={() => toggleCollapsed(group.key)}
									>
										<TldrawUiButtonLabel>{group.label}</TldrawUiButtonLabel>
										<TldrawUiIcon
											icon="chevron-down"
											label=""
											small
											aria-hidden
											className="tlui-libraries-chevron"
										/>
									</TldrawUiButton>
								)}
								{!isCollapsed && (
									<ul className="tlui-libraries-browse__rows">
										{group.rows.map(renderRow)}
										{group.empty && (
											<li className="tlui-libraries-browse__no-libraries">
												<p className="tlui-libraries-browse__no-libraries-label">
													{(group.empty.ownerId !== undefined &&
														getNoLibrariesLabel?.({
															id: group.empty.ownerId,
															name: group.empty.ownerName ?? '',
														})) ||
														msg(messages.noOwnLibraries)}
												</p>
												{createAndShow && canCreate && (
													<TldrawUiButton
														type="normal"
														className="tlui-libraries-browse__no-libraries-create"
														onClick={() => createAndShow.onCreate(group.empty?.ownerId)}
													>
														<TldrawUiButtonLabel>{msg(messages.create)}</TldrawUiButtonLabel>
													</TldrawUiButton>
												)}
											</li>
										)}
									</ul>
								)}
							</section>
						)
					})}
				</div>
			</TldrawUiDialogBody>
			{createAndShow && (
				<TldrawUiDialogFooter className="tlui-libraries-browse__footer">
					<CreateLibraryButton create={createAndShow} />
				</TldrawUiDialogFooter>
			)}
		</HoldInViewContext.Provider>
	)
}

/**
 * A Browse view's title, after a Back button where there's somewhere to go back to, and before its
 * menu and the dialog's ✕. In the libraries sheet there's always a Back, which takes focus, and no
 * ✕. While renaming, an input in place of the title.
 */
function BrowseHeader({
	title,
	onBack,
	hidesTitle,
	menu,
	rename,
	onStartRename,
}: {
	title: string
	onBack?(): void
	/**
	 * Hides the title, which is still there for screen readers. For the list of libraries in the
	 * sheet, where going back matters more than its name.
	 */
	hidesTitle?: boolean
	menu?: ReactNode
	rename?: { onComplete(name: string): void; onCancel(): void }
	/** Makes the title a button that starts renaming. */
	onStartRename?(): void
}) {
	const msg = useTranslation()
	const dir = useDirection()
	const showTooltips = useShowTooltips()
	const inSheet = useContext(SheetBackContext) !== undefined
	const backRef = useRef<HTMLButtonElement>(null)
	useLayoutEffect(() => {
		if (inSheet && backRef.current) backRef.current.focus()
	}, [inSheet])
	return (
		<TldrawUiDialogHeader
			className={
				hidesTitle && onBack
					? 'tlui-libraries-browse__header tlui-libraries-browse__header--hides-title'
					: 'tlui-libraries-browse__header'
			}
		>
			{onBack && (
				<TldrawUiButton
					ref={backRef}
					type="normal"
					className="tlui-libraries-browse__back"
					onClick={onBack}
					onTouchEnd={(e) => {
						if (!e.cancelable) return
						e.preventDefault()
						onBack()
					}}
				>
					<TldrawUiButtonIcon icon={dir === 'rtl' ? 'chevron-right' : 'chevron-left'} small />
					<TldrawUiButtonLabel>{msg(messages.back)}</TldrawUiButtonLabel>
				</TldrawUiButton>
			)}
			{rename ? (
				<RenameInput
					className="tlui-libraries-browse__rename"
					defaultValue={title}
					onComplete={rename.onComplete}
					onCancel={rename.onCancel}
				/>
			) : (
				<TldrawUiDialogTitle>
					{onStartRename ? (
						<button
							type="button"
							className="tlui-libraries-browse__title-rename"
							title={showTooltips ? msg(messages.renameLibrary) : undefined}
							onDoubleClick={onStartRename}
						>
							{title}
						</button>
					) : (
						title
					)}
				</TldrawUiDialogTitle>
			)}
			{menu}
			{!inSheet && <TldrawUiDialogCloseButton />}
		</TldrawUiDialogHeader>
	)
}

function useAdd(add: () => Promise<TLLibraryId>) {
	const editor = useEditor()
	const msg = useTranslation()
	const { addToast } = useToasts()
	const [adding, setAdding] = useState(false)
	const run = () => {
		setAdding(true)
		add()
			.then(
				(libraryId) => activeLibraryId.set(editor, libraryId),
				() =>
					addToast({
						title: msg(messages.addErrorTitle),
						severity: 'error',
					})
			)
			.finally(() => setAdding(false))
	}
	return { adding, run }
}

function useRemove(remove: (() => Promise<void>) | undefined) {
	const msg = useTranslation()
	const { addToast } = useToasts()
	const [removing, setRemoving] = useState(false)
	if (!remove) return { removing, run: undefined }
	const run = () => {
		setRemoving(true)
		remove()
			.catch(() =>
				addToast({
					title: msg(messages.changeErrorTitle),
					severity: 'error',
				})
			)
			.finally(() => setRemoving(false))
	}
	return { removing, run }
}

/** Whether a library is in the file, and adding it to or removing it from the file. */
interface LibraryPlacement {
	added: boolean
	/** Leave out where it can't be added now: it's added, being added, or the user may not. */
	onAdd?(): void
	/** Leave out where it isn't added, or can't be removed. */
	onRemove?(): void
	busy: boolean
}

/** Adding the source's library to the file and removing it, as Browse offers them. */
function useSourcePlacement(source: LibrarySource, library: TLLibrary): LibraryPlacement {
	const editor = useEditor()
	const libraryId = library.id
	const added = useValue('library added', () => isAddedToDocument(source, libraryId), [
		source,
		libraryId,
	])
	const can = useValue(
		'library placement permissions',
		() => {
			const mayUpdate = libraryCan(editor, source, 'update-document-libraries', {
				libraries: [library],
			})
			const available =
				!!source.getAvailableLibraries &&
				source.getAvailableLibraries().some((l) => l.id === libraryId)
			return {
				add: !!source.addLibraryToDocument && available && mayUpdate,
				remove:
					!!source.removeLibraryFromDocument && isAddedToDocument(source, libraryId) && mayUpdate,
			}
		},
		[editor, source, library]
	)
	const add = useAdd(async () => {
		if (!source.addLibraryToDocument) throw new Error(`Source ${source.id} can't add libraries`)
		await source.addLibraryToDocument(libraryId)
		return libraryId
	})
	const remove = useRemove(
		added && can.remove
			? async () => {
					if (!source.removeLibraryFromDocument) {
						throw new Error(`Source ${source.id} can't remove libraries`)
					}
					await source.removeLibraryFromDocument(libraryId)
				}
			: undefined
	)
	return {
		added,
		onAdd: !added && can.add && !add.adding ? add.run : undefined,
		onRemove: remove.removing ? undefined : remove.run,
		busy: add.adding || remove.removing,
	}
}

/** Adding a host's entry to the file and removing it, as Browse offers them. */
function useHostPlacement(entry: LibraryBrowseEntry): LibraryPlacement {
	const add = useAdd(entry.add)
	const remove = useRemove(entry.added ? entry.remove : undefined)
	return {
		added: entry.added,
		onAdd: !entry.added && entry.canAdd && !add.adding ? add.run : undefined,
		onRemove: remove.removing ? undefined : remove.run,
		busy: add.adding || remove.removing,
	}
}

/**
 * The menu for the source's library in Browse, and renaming it in place: the library's own
 * actions, with adding it to and removing it from the file first.
 */
function useSourceLibraryMenu(
	source: LibrarySource,
	library: TLLibrary,
	placement: LibraryPlacement
) {
	const { onRenameComplete, menuActions } = useLibraryActions(source, library)
	const [renaming, setRenaming] = useState(false)
	const menuProps: Omit<LibraryMenuProps, 'id'> = {
		onAddToDocument: placement.onAdd,
		onRemoveFromDocument: placement.onRemove,
		onRename: menuActions.onRename && (() => setRenaming(true)),
		copy: menuActions.copy,
		onDelete: menuActions.onDelete,
	}
	const rename = renaming
		? {
				onComplete(name: string) {
					setRenaming(false)
					onRenameComplete(name)
				},
				onCancel: () => setRenaming(false),
			}
		: undefined
	return { menuProps, rename, startRename: menuProps.onRename }
}

function SourceLibraryRow({
	source,
	library,
	onView,
}: {
	source: LibrarySource
	library: TLLibrary
	onView(): void
}) {
	const libraryId = library.id
	const itemCount = useValue('library item count', () => getLibraryItemCount(source, libraryId), [
		source,
		libraryId,
	])
	const previews = useValue(
		'library preview items',
		() => getLibraryPreviewItems(source, libraryId, PREVIEW_COUNT),
		[source, libraryId]
	)
	const [element, setElement] = useState<HTMLElement | null>(null)
	const urls = useLibraryThumbnailUrls(source, previews, { container: element })
	const placement = useSourcePlacement(source, library)
	const { menuProps, rename } = useSourceLibraryMenu(source, library, placement)
	return (
		<BrowseRow
			rowRef={setElement}
			menuId={`libraries-browse-menu-${libraryId}`}
			name={library.name}
			itemCount={itemCount}
			thumbnailUrls={previews.map((item) => urls[item.id] ?? undefined)}
			placement={placement}
			menuProps={menuProps}
			rename={rename}
			onView={onView}
		/>
	)
}

function HostLibraryRow({ entry, onView }: { entry: LibraryBrowseEntry; onView?(): void }) {
	const editor = useEditor()
	const colorMode = useValue('color mode', () => editor.getColorMode(), [editor])
	const placement = useHostPlacement(entry)
	return (
		<BrowseRow
			menuId={`libraries-browse-menu-host-${entry.id}`}
			name={entry.name}
			itemCount={entry.itemCount}
			thumbnailUrls={entry.previews
				.slice(0, PREVIEW_COUNT)
				.map((thumbnail) => thumbnail && getThumbnailForColorMode(thumbnail, colorMode))}
			placement={placement}
			menuProps={{ onAddToDocument: placement.onAdd, onRemoveFromDocument: placement.onRemove }}
			onView={onView}
		/>
	)
}

/**
 * A library in Browse: its name and action over a strip of its first items. Right-click, a long
 * press, or the context menu key opens its menu.
 */
function BrowseRow({
	rowRef,
	menuId,
	name,
	itemCount,
	thumbnailUrls,
	placement,
	menuProps,
	rename,
	onView,
}: {
	rowRef?(element: HTMLElement | null): void
	menuId: string
	name: string
	itemCount: number
	thumbnailUrls: (string | undefined)[]
	placement: LibraryPlacement
	menuProps: Omit<LibraryMenuProps, 'id'>
	/** Set while the name is being edited. */
	rename?: { onComplete(name: string): void; onCancel(): void }
	/** Opens the library to view its items. Leave out for one that can't be. */
	onView?(): void
}) {
	const editor = useEditor()
	const msg = useTranslation()
	const holdInView = useContext(HoldInViewContext)
	const hold = (e: SyntheticEvent<HTMLElement>) => {
		if (holdInView) holdInView(e.currentTarget)
	}
	const contextMenu = getContextMenuHandlers((opener, point) =>
		openContextMenu(editor, menuId, { opener, point })
	)
	const press = useLongPress(!rename)(() => openContextMenu(editor, menuId))
	const overflows = itemCount > PREVIEW_COUNT
	const tileCount = overflows ? PREVIEW_COUNT - 1 : Math.min(itemCount, PREVIEW_COUNT)
	const tiles = Array.from({ length: tileCount }, (_, i) => (
		<span key={i} className="tlui-libraries-tile__thumbnail">
			{thumbnailUrls[i] && <img src={thumbnailUrls[i]} alt="" draggable={false} />}
		</span>
	))
	if (overflows) {
		const more = itemCount - tileCount
		tiles.push(
			<span
				key="more"
				className="tlui-libraries-tile__thumbnail tlui-libraries-browse__more"
				aria-label={msg(messages.moreLabel, { count: more })}
			>
				{msg(messages.more, { count: more })}
			</span>
		)
	}
	return (
		<li
			ref={rowRef}
			className="tlui-libraries-browse__row"
			data-empty={itemCount === 0 || undefined}
			data-viewable={(onView && !rename) || undefined}
			onClick={
				onView && !rename
					? (e) => {
							if (e.defaultPrevented) return
							const target = e.target as Element
							if (target.closest('[role="menu"], input, button:not(.tlui-libraries-browse__view)'))
								return
							onView()
						}
					: undefined
			}
			onPointerDownCapture={hold}
			onFocusCapture={hold}
			{...press}
			{...(rename ? {} : contextMenu)}
		>
			<div className="tlui-libraries-browse__row-title">
				{rename ? (
					<RenameInput
						className="tlui-libraries-browse__rename"
						defaultValue={name}
						onComplete={rename.onComplete}
						onCancel={rename.onCancel}
					/>
				) : (
					<>
						{onView ? (
							<button
								type="button"
								className="tlui-libraries-browse__name tlui-libraries-browse__view"
								aria-label={msg(messages.view, { name })}
							>
								{name}
							</button>
						) : (
							<span className="tlui-libraries-browse__name">{name}</span>
						)}
						<BrowseAction placement={placement} revealOnHover />
					</>
				)}
				<LibraryMenu id={menuId} trigger="none" {...menuProps} />
			</div>
			{itemCount === 0 && (
				<p className="tlui-libraries-browse__empty">{msg(messages.emptyLibrary)}</p>
			)}
			{itemCount > 0 && (
				<div className="tlui-libraries-browse__strip" aria-hidden>
					{tiles}
				</div>
			)}
		</li>
	)
}

/**
 * "Add to file" for a library not in the file, or "Remove from file" for one that is. In a row, with
 * a pointer that hovers, it rests as a muted + or "Added ✓" until the row is hovered or focused.
 * A library the user can't remove shows "Added ✓" alone.
 */
function BrowseAction({
	placement,
	revealOnHover = false,
}: {
	placement: LibraryPlacement
	revealOnHover?: boolean
}) {
	const msg = useTranslation()
	const { added, onAdd, onRemove, busy } = placement
	const reveal = revealOnHover || undefined
	if (added && !onRemove && !busy) {
		return (
			<span className="tlui-libraries-browse__added">
				{msg(messages.added)}
				<TldrawUiIcon icon="check" label="" small />
			</span>
		)
	}
	if (added) {
		return (
			<TldrawUiButton
				type="normal"
				className="tlui-libraries-browse__action"
				data-reveal={reveal}
				data-disabled={!onRemove || undefined}
				aria-disabled={!onRemove}
				onClick={onRemove}
			>
				{revealOnHover && (
					<span className="tlui-libraries-browse__action-rest" aria-hidden>
						{msg(messages.added)}
						<TldrawUiIcon icon="check" label="" small />
					</span>
				)}
				<TldrawUiButtonLabel>{msg(messages.remove)}</TldrawUiButtonLabel>
			</TldrawUiButton>
		)
	}
	return (
		<TldrawUiButton
			type="normal"
			className="tlui-libraries-browse__action"
			data-reveal={reveal}
			data-disabled={!onAdd || undefined}
			aria-disabled={!onAdd}
			onClick={onAdd}
		>
			<TldrawUiButtonLabel>{msg(messages.add)}</TldrawUiButtonLabel>
			<TldrawUiButtonIcon icon="plus" small />
		</TldrawUiButton>
	)
}

interface ViewedItem {
	id: string
	name?: string
	thumbnailUrl?: string
}

/** What a library opened from Browse offers for each of its items. */
interface ViewedItemActions {
	/** The item's Details, shown in place of the library's items until `onClose`. */
	renderDetails(
		item: ViewedItem,
		onClose: () => void,
		renderHeader: RenderItemDetailsHeader
	): ReactNode
	/** The item menu's actions besides Details. */
	getMenuProps?(item: ViewedItem): Omit<ItemMenuProps, 'id' | 'trigger' | 'onShowDetails'>
}

/**
 * An item of a library opened from Browse. Pressing it shows its Details in Browse, and right-click,
 * a long press, or the context menu key opens its menu.
 */
function BrowseItemTile({
	item,
	actions,
	onShowDetails: showDetails,
}: {
	item: ViewedItem
	actions: ViewedItemActions
	onShowDetails(): void
}) {
	const editor = useEditor()
	const msg = useTranslation()
	const id = `browse-${item.id}`
	const menuId = getItemMenuId(id)
	const contextMenu = getContextMenuHandlers((opener, point) =>
		openContextMenu(editor, menuId, { opener, point })
	)
	const press = useLongPress(true)(() => openContextMenu(editor, menuId))
	return (
		<li className="tlui-libraries-browse__item" data-item-id={item.id}>
			<ItemTile
				name={item.name}
				accessibleLabel={item.name ?? msg(messages.unnamedItem)}
				thumbnailUrl={item.thumbnailUrl}
				buttonProps={withHandlers(
					{ onClick: showDetails, onContextMenu: contextMenu.onContextMenu },
					{ ...press, onKeyDown: contextMenu.onKeyDown }
				)}
				menu={
					<ItemMenu
						id={id}
						trigger="none"
						onShowDetails={showDetails}
						{...(actions.getMenuProps ? actions.getMenuProps(item) : {})}
					/>
				}
			/>
		</li>
	)
}

/**
 * A library opened from Browse: all its items, with its menu above and its action below. An item's
 * Details take the items' place, with a Back that returns to them where they were scrolled to and
 * focuses the item's tile again.
 */
function LibraryView({
	name,
	items,
	itemActions,
	itemsRef,
	placement,
	menuId,
	menuProps,
	rename,
	onStartRename,
	onBack,
}: {
	name: string
	/** Undefined while they load. */
	items: ViewedItem[] | undefined
	itemActions: ViewedItemActions
	itemsRef?(element: HTMLElement | null): void
	placement: LibraryPlacement
	menuId: string
	menuProps: Omit<LibraryMenuProps, 'id'>
	rename?: { onComplete(name: string): void; onCancel(): void }
	onStartRename?(): void
	onBack(): void
}) {
	const editor = useEditor()
	const msg = useTranslation()
	const inSheet = useContext(SheetBackContext) !== undefined
	const [detailsOf, setDetailsOf] = useState<ViewedItem | null>(null)
	const returnTo = useRef<{ itemId: string; scrollTop: number } | null>(null)
	const listRef = useRef<HTMLUListElement | null>(null)
	const setListRef = useCallback(
		(element: HTMLUListElement | null) => {
			listRef.current = element
			if (itemsRef) itemsRef(element)
		},
		[itemsRef]
	)
	useLayoutEffect(() => {
		if (inSheet) return
		const content = listRef.current && listRef.current.closest('.tlui-dialog__content')
		if (content instanceof HTMLElement) content.focus()
	}, [inSheet])
	useLayoutEffect(() => {
		const target = returnTo.current
		const list = listRef.current
		if (detailsOf || !target || !list) return
		returnTo.current = null
		const body = list.closest('.tlui-dialog__body')
		if (body) body.scrollTop = target.scrollTop
		const tile = [...list.children].find(
			(child) => child instanceof HTMLElement && child.dataset.itemId === target.itemId
		)
		const button = tile && tile.querySelector('button')
		// After the dialog's focus scope has moved focus off the removed Back button.
		editor.timers.requestAnimationFrame(() => {
			if (button && button.isConnected) button.focus()
		})
	}, [detailsOf, editor])
	const showDetails = (item: ViewedItem) => {
		const body = listRef.current && listRef.current.closest('.tlui-dialog__body')
		returnTo.current = { itemId: item.id, scrollTop: body ? body.scrollTop : 0 }
		setDetailsOf(item)
	}
	const closeDetails = useCallback(() => setDetailsOf(null), [])
	const footer = (
		<TldrawUiDialogFooter className="tlui-libraries-browse__footer">
			<BrowseAction placement={placement} />
		</TldrawUiDialogFooter>
	)
	if (detailsOf) {
		return (
			<>
				{itemActions.renderDetails(detailsOf, closeDetails, ({ itemName, menu }) => (
					<BrowseHeader title={itemName} onBack={closeDetails} menu={menu} />
				))}
				{footer}
			</>
		)
	}
	return (
		<>
			<BrowseHeader
				title={name}
				onBack={onBack}
				menu={<LibraryMenu id={menuId} {...menuProps} />}
				rename={rename}
				onStartRename={onStartRename}
			/>
			<TldrawUiDialogBody className="tlui-libraries-browse">
				{items && items.length === 0 ? (
					<p className="tlui-libraries-browse__empty tlui-libraries-browse__empty--view">
						{msg(messages.emptyLibrary)}
					</p>
				) : (
					<ul ref={setListRef} className="tlui-libraries-browse__items" aria-busy={!items}>
						{items &&
							items.map((item) => (
								<BrowseItemTile
									key={item.id}
									item={item}
									actions={itemActions}
									onShowDetails={() => showDetails(item)}
								/>
							))}
					</ul>
				)}
			</TldrawUiDialogBody>
			{footer}
		</>
	)
}

function SourceLibraryView({
	source,
	library,
	onBack,
}: {
	source: LibrarySource
	library: TLLibrary
	onBack(): void
}) {
	const editor = useEditor()
	const libraryId = library.id
	const items = useValue('library items', () => source.getItems(libraryId), [source, libraryId])
	useEffect(() => {
		if (source.loadItems) source.loadItems(libraryId)
	}, [source, libraryId])
	const loading = useValue(
		'library items loading',
		() => !!source.isLoadingItems && source.isLoadingItems(libraryId),
		[source, libraryId]
	)
	const [element, setElement] = useState<HTMLElement | null>(null)
	const urls = useLibraryThumbnailUrls(source, items, { container: element })
	const placement = useSourcePlacement(source, library)
	const { menuProps, rename, startRename } = useSourceLibraryMenu(source, library, placement)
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
	const byId = new Map<string, TLLibraryItem>(items.map((item) => [item.id, item]))
	const itemActions: ViewedItemActions = {
		renderDetails: ({ id }, onClose, renderHeader) => {
			const item = byId.get(id)
			return (
				item && (
					<ItemDetailsDialog
						source={source}
						item={item}
						library={library}
						onClose={onClose}
						renderHeader={renderHeader}
					/>
				)
			)
		},
		getMenuProps: ({ id }) => {
			const item = byId.get(id)
			if (!item) return {}
			return {
				moveTargets,
				onMove: (toLibraryId) => move(item.id, toLibraryId as TLLibraryId),
				copyTargets,
				onCopy: (toLibraryId) => copy(item.id, toLibraryId as TLLibraryId),
				onDelete: deletableIds.has(item.id) ? () => requestDelete(item.id) : undefined,
			}
		},
	}
	return (
		<LibraryView
			name={library.name}
			items={
				loading && items.length === 0
					? undefined
					: items.map((item) => ({
							id: item.id,
							name: item.name,
							thumbnailUrl: urls[item.id] ?? undefined,
						}))
			}
			itemActions={itemActions}
			itemsRef={setElement}
			placement={placement}
			menuId={`libraries-browse-view-menu-${libraryId}`}
			menuProps={menuProps}
			rename={rename}
			onStartRename={startRename}
			onBack={onBack}
		/>
	)
}

function HostLibraryView({ entry, onBack }: { entry: LibraryBrowseEntry; onBack(): void }) {
	const editor = useEditor()
	const msg = useTranslation()
	const { addToast } = useToasts()
	const colorMode = useValue('color mode', () => editor.getColorMode(), [editor])
	const placement = useHostPlacement(entry)
	const [loaded, setLoaded] = useState<LibraryBrowseEntryItem[]>()
	// A host may hand over a new `getItems` each time it lists its groups, so the fetch is keyed on
	// the library rather than on the function.
	const getItems = useRef(entry.getItems)
	useLayoutEffect(() => {
		getItems.current = entry.getItems
	})
	const entryId = entry.id
	const canGetItems = !!entry.getItems
	useEffect(() => {
		if (!getItems.current) return
		let cancelled = false
		getItems.current().then(
			(items) => {
				if (!cancelled) setLoaded(items)
			},
			() => {
				if (!cancelled) addToast({ title: msg(messages.loadErrorTitle), severity: 'error' })
			}
		)
		return () => {
			cancelled = true
		}
	}, [entryId, canGetItems, addToast, msg])
	const items = useMemo(
		() =>
			loaded &&
			loaded.map((item) => ({
				id: item.id,
				name: item.name,
				thumbnailUrl: item.thumbnail && getThumbnailForColorMode(item.thumbnail, colorMode),
			})),
		[loaded, colorMode]
	)
	const thumbnails = useMemo(
		() => new Map(loaded ? loaded.map((item) => [item.id, item.thumbnail]) : []),
		[loaded]
	)
	const itemActions: ViewedItemActions = {
		renderDetails: (item, _onClose, renderHeader) => (
			<ReadOnlyItemDetailsDialog
				name={item.name}
				libraryName={entry.name}
				thumbnail={thumbnails.get(item.id)}
				renderHeader={renderHeader}
			/>
		),
	}
	return (
		<LibraryView
			name={entry.name}
			items={items}
			itemActions={itemActions}
			placement={placement}
			menuId={`libraries-browse-view-menu-host-${entry.id}`}
			menuProps={{ onAddToDocument: placement.onAdd, onRemoveFromDocument: placement.onRemove }}
			onBack={onBack}
		/>
	)
}
