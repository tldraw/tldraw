import { type ReactNode, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
	defineMessages,
	EditorPortal,
	useDialogs,
	useEditor,
	useTranslation,
	useUiEvents,
	useValue,
	type TLLibrary,
	type TLLibraryItemId,
} from 'tldraw'
import type { LibrarySource, TLLibraryOwner } from '../lib/LibrarySource'
import { flattenLibraryTree, getLibraryTree } from '../lib/libraryTree'
import { BrowseLibrariesDialog, type LibraryBrowseGroup } from './browse-libraries-dialog'
import { BrowseMoreButton } from './browse-more-button'
import {
	type LibrariesComponents,
	LibrariesComponentsProvider,
	useLibrariesComponentOverrides,
} from './libraries-components'
import { LibrariesPanelHeader as DefaultLibrariesPanelHeader } from './libraries-panel-header'
import { LibrariesSheet } from './libraries-sheet'
import { LibrarySection } from './library-section'
import { useLibrariesEnabled } from './license'
import { withHandlers } from './long-press'
import { NearViewProvider } from './near-view'
import { NoDocumentLibraries as DefaultNoDocumentLibraries } from './no-document-libraries'
import { NoLibraries as DefaultNoLibraries } from './no-libraries'
import { normalizeQuery } from './panel-search'
import { getPanelSections } from './panel-sections'
import { defaultPlaceLibraryItem, type LibraryItemPlacer } from './place-item'
import type { PrepareItemContent } from './save-shapes'
import { SearchResults } from './search-results'
import { librariesPanelOpen, librariesSearchQuery } from './state'
import { useLibraryCreate } from './use-create-library'
import { useIsPhone } from './use-is-phone'
import { useLibraryItemDrag } from './use-item-drag'
import { useItemMoveDrop } from './use-item-move-drop'
import { useItemOrdering } from './use-item-ordering'
import { useLibraries } from './use-libraries'
import { useLibraryDrop } from './use-library-drop'
import { usePlaceItem } from './use-place-item'

const messages = defineMessages({
	title: { id: 'libraries.title', defaultMessage: 'Libraries' },
	thisFile: { id: 'libraries.panel.this-file', defaultMessage: 'This file' },
	search: { id: 'libraries.search.label', defaultMessage: 'Search libraries' },
	searchPlaceholder: { id: 'libraries.search.placeholder', defaultMessage: 'Search…' },
})

/** @public */
export interface LibrariesPanelProps {
	source: LibrarySource
	/** Which side of the canvas the panel floats on. Defaults to `'left'`. */
	side?: 'left' | 'right'
	/**
	 * Items of the host's own for the panel's ⋯ menu, e.g. {@link LibraryMenuItem}s. Shown in a
	 * read-only editor too.
	 */
	menuItems?: ReactNode
	/** Changes an item's content before the panel's + saves it, e.g. {@link wrapInGroup}. */
	prepareItemContent?: PrepareItemContent
	/** Replaces or hides pieces of the panel. See {@link LibrariesComponents}. */
	components?: LibrariesComponents
	/**
	 * Places an item when it's clicked or dragged out, e.g. without selecting it. Defaults to
	 * {@link defaultPlaceLibraryItem}.
	 */
	placeItem?: LibraryItemPlacer
	/**
	 * Groups of the host's own for the "Browse libraries" dialog, after the libraries the source
	 * has available to add, such as libraries the app ships as data. Called reactively, so it can
	 * read signals. With it, "Browse libraries" is offered even by a source that doesn't add
	 * libraries to documents.
	 */
	getBrowseGroups?(): LibraryBrowseGroup[]
	/**
	 * What Browse says under an owner with no libraries, such as "No workspace libraries" where the
	 * owners are workspaces. Called while rendering, so it can use the host's translations. Returns
	 * `undefined` to keep the default, "No libraries yet".
	 */
	getNoLibrariesLabel?(owner: TLLibraryOwner): string | undefined
}

/**
 * A floating panel on one side of the canvas for browsing a {@link LibrarySource}, shown while
 * {@link librariesPanelOpen} is set. Each library is a section that folds shut. A source that
 * says why its libraries are shown (see {@link LibrarySource.getLibraryPlacement}) lists the user's
 * default, then those in the document, starting with the document's own; any
 * other source lists its libraries as they come. Setting {@link activeLibraryId} brings that
 * library into view. Clicking an item places a copy of it in the middle of the viewport; dragging
 * one out drops it under the pointer, and dragging shapes from the canvas onto a library's section
 * saves a copy of them there. A right-click or a long press on an item or a library's name
 * opens its menu, as do the context menu key and Shift+F10 on one that has focus.
 *
 * A drag starts once the pointer has left the panel and moved past the editor's
 * `uiDragDistanceSquared` option (`uiCoarseDragDistanceSquared` for touch and pen), as dragging a
 * tool out of the toolbar does. Set them with `<Tldraw options={{ … }}>`.
 *
 * On a phone, below the breakpoint where tldraw's toolbar takes its mobile layout, the panel is a
 * modal sheet along the bottom of the screen instead, at half its height or reaching up to the top
 * bar. There, a tap on an item places it and closes the sheet, and items aren't dragged out.
 *
 * Its size and position follow CSS variables set on the panel or any element around it:
 *
 * - `--tlui-libraries-panel-inset-top`: the gap above the panel. Defaults to `48px`, below the
 *   main menu.
 * - `--tlui-libraries-panel-inset-side`: the gap between the panel and its side of the canvas.
 *   Defaults to `8px`.
 * - `--tlui-libraries-panel-max-height`: the tallest the panel grows before it scrolls. Defaults to
 *   the canvas's height less the two insets, at most `720px`.
 * - `--tlui-libraries-columns`: tiles to a row. Defaults to `3`.
 *
 * `--tlui-libraries-tile-width` is the width of a tile, `96px` by default, and the panel is three
 * tiles wide (336px, with 12px between the tiles and at its sides) whatever the number of columns. The default is set on the panel itself, so override
 * it with a rule on `.tlui-libraries-panel`. Read it to size an `ItemTile` override or anything
 * else to match the tiles.
 * @public @react
 */
export function LibrariesPanel({ components, ...props }: LibrariesPanelProps) {
	return (
		<LibrariesComponentsProvider components={components}>
			<LibrariesPanelContent {...props} />
		</LibrariesComponentsProvider>
	)
}

function LibrariesPanelContent({
	source,
	side = 'left',
	menuItems,
	prepareItemContent,
	placeItem,
	getBrowseGroups,
	getNoLibrariesLabel,
}: Omit<LibrariesPanelProps, 'components'>) {
	const editor = useEditor()
	const {
		LibrariesPanelHeader = DefaultLibrariesPanelHeader,
		NoLibraries = DefaultNoLibraries,
		NoDocumentLibraries = DefaultNoDocumentLibraries,
	} = useLibrariesComponentOverrides()
	const msg = useTranslation()
	const { addDialog } = useDialogs()
	const trackEvent = useUiEvents()
	const librariesEnabled = useLibrariesEnabled()
	const open = useValue('libraries panel open', () => librariesPanelOpen.get(editor), [editor])
	const query = useValue('libraries search query', () => librariesSearchQuery.get(editor), [editor])
	const listed = useLibraries(source)
	const outline = useMemo(() => flattenLibraryTree(getLibraryTree(listed)), [listed])
	const libraries = useMemo(() => outline.map((node) => node.library), [outline])
	const depths = useMemo(
		() => new Map(outline.map((node) => [node.library.id, node.depth])),
		[outline]
	)
	const sections = useValue('library sections', () => getPanelSections(source, libraries), [
		source,
		libraries,
	])
	const isPhone = useIsPhone()
	const [browsing, setBrowsing] = useState(false)
	if (browsing && (!open || !isPhone)) setBrowsing(false)
	const [sectionsElement, setSectionsElement] = useState<HTMLDivElement | null>(null)
	const sectionsRef = useRef<HTMLDivElement | null>(null)
	const sectionsCallbackRef = useCallback((element: HTMLDivElement | null) => {
		sectionsRef.current = element
		setSectionsElement(element)
	}, [])
	const browseMoreRef = useRef<HTMLButtonElement>(null)
	const browsedFromFooter = useRef(false)
	const backFromBrowse = useRef(false)
	useLayoutEffect(() => {
		if (browsing || !backFromBrowse.current) return
		backFromBrowse.current = false
		if (browsedFromFooter.current && browseMoreRef.current) {
			browseMoreRef.current.focus()
			return
		}
		// Browse also opens from the header's menu, which unmounts while browsing on a phone: put
		// focus back on its trigger rather than dropping it on the body.
		sectionsRef.current?.parentElement
			?.querySelector<HTMLElement>('.tlui-libraries-panel__header [aria-haspopup="menu"]')
			?.focus()
	}, [browsing])
	const placeAndClose = useMemo<LibraryItemPlacer | undefined>(() => {
		if (!isPhone) return placeItem
		const place = placeItem ?? defaultPlaceLibraryItem
		return (editor, placement) => {
			const ids = place(editor, placement)
			librariesPanelOpen.set(editor, false)
			return ids
		}
	}, [isPhone, placeItem])
	const getDragProps = useLibraryItemDrag(source, { placeItem: placeAndClose })
	const [panel, setPanel] = useState<HTMLElement | null>(null)
	const shapesDropTarget = useLibraryDrop(source, panel, prepareItemContent)
	const itemMoveDrop = useItemMoveDrop(source, panel)
	const { getMoveProps } = itemMoveDrop
	const getItemProps = useCallback(
		(itemId: TLLibraryItemId) => withHandlers(getDragProps(itemId), getMoveProps(itemId)),
		[getDragProps, getMoveProps]
	)
	const dropTarget = shapesDropTarget ?? itemMoveDrop.target
	const placeOnClick = usePlaceItem(source, placeAndClose)
	const placeItemOnClick = useCallback(
		(itemId: TLLibraryItemId) => placeOnClick(itemId, 'libraries'),
		[placeOnClick]
	)
	const { sort } = useItemOrdering(source)
	const create = useLibraryCreate(source)

	const canBrowse =
		!!(source.getAvailableLibraries && source.addLibraryToDocument) || !!getBrowseGroups
	const browse = ({ fromFooter = false }: { fromFooter?: boolean } = {}) => {
		browsedFromFooter.current = fromFooter
		trackEvent('open-browse-libraries', { source: 'libraries' })
		if (isPhone) {
			setBrowsing(true)
			return
		}
		addDialog({
			component: ({ onClose }) => (
				<BrowseLibrariesDialog
					source={source}
					getBrowseGroups={getBrowseGroups}
					getNoLibrariesLabel={getNoLibrariesLabel}
					create={create}
					onClose={onClose}
				/>
			),
		})
	}
	const leaveBrowse = () => {
		backFromBrowse.current = true
		setBrowsing(false)
	}

	if (!librariesEnabled || !open) return null
	const searching = libraries.length > 0 && normalizeQuery(query) !== ''

	const renderSections = (list: TLLibrary[]) =>
		list.map((library) => (
			<LibrarySection
				key={library.id}
				source={source}
				library={library}
				depth={depths.get(library.id) ?? 0}
				getItemProps={getItemProps}
				placeItem={placeItemOnClick}
				prepareItemContent={prepareItemContent}
				isDropTarget={library.id === dropTarget}
			/>
		))

	const renderLists = () => {
		if (searching) {
			return (
				<SearchResults
					source={source}
					libraries={libraries}
					query={query}
					getItemProps={getItemProps}
					placeItem={placeItemOnClick}
					prepareItemContent={prepareItemContent}
					dropTarget={dropTarget}
				/>
			)
		}
		return sections ? (
			<>
				{renderSections(sections.defaults)}
				<div role="group" aria-label={msg(messages.thisFile)}>
					{renderSections(sections.document)}
					{renderSections(sections.thisFile)}
					{sections.document.length === 0 &&
						sections.thisFile.length === 0 &&
						NoDocumentLibraries && <NoDocumentLibraries />}
				</div>
			</>
		) : (
			renderSections(libraries)
		)
	}

	const contents = (
		<>
			{LibrariesPanelHeader && (
				<LibrariesPanelHeader
					menuItems={menuItems}
					sort={libraries.length > 0 ? sort : undefined}
					create={create}
					onBrowse={canBrowse ? () => browse() : undefined}
					search={
						libraries.length > 0
							? { label: msg(messages.search), placeholder: msg(messages.searchPlaceholder) }
							: undefined
					}
				/>
			)}
			<div
				ref={sectionsCallbackRef}
				className="tlui-libraries-sections"
				onScroll={() => editor.menus.clearOpenMenus()}
			>
				<NearViewProvider root={sectionsElement}>
					{libraries.length === 0 && !sections && NoLibraries && <NoLibraries />}
					{renderLists()}
				</NearViewProvider>
			</div>
			{!searching && canBrowse && (
				<BrowseMoreButton ref={browseMoreRef} onBrowse={() => browse({ fromFooter: true })} />
			)}
		</>
	)

	if (isPhone) {
		return (
			<LibrariesSheet label={browsing ? undefined : msg(messages.title)}>
				{browsing ? (
					<BrowseLibrariesDialog
						source={source}
						getBrowseGroups={getBrowseGroups}
						getNoLibrariesLabel={getNoLibrariesLabel}
						create={create}
						onBack={leaveBrowse}
					/>
				) : (
					contents
				)}
			</LibrariesSheet>
		)
	}

	return (
		<EditorPortal>
			<section
				ref={setPanel}
				className="tlui-libraries-panel"
				data-side={side}
				aria-label={msg(messages.title)}
				onContextMenu={(e) => e.stopPropagation()}
			>
				{contents}
			</section>
		</EditorPortal>
	)
}
