import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
	defineMessages,
	TldrawUiButton,
	TldrawUiButtonIcon,
	useEditor,
	useTranslation,
	useValue,
} from 'tldraw'
import type { TLLibraryOwner } from '../lib/LibrarySource'
import { LibraryMenu, type LibraryMenuSort } from '../ui/library-menu'
import { MenuItem, MenuSubmenu } from '../ui/menu-items'
import { LibrariesSearch } from './libraries-search'
import { librariesPanelOpen, librariesSearchQuery } from './state'

const messages = defineMessages({
	title: { id: 'libraries.title', defaultMessage: 'Libraries' },
	createLibrary: { id: 'libraries.panel.create-library', defaultMessage: 'Create library' },
	addLibrary: { id: 'libraries.panel.add-library', defaultMessage: 'Add library' },
	close: { id: 'libraries.panel.close', defaultMessage: 'Close' },
})

/**
 * Where the {@link LibrariesPanel} can create a library.
 * @public
 */
export interface LibrariesPanelHeaderCreate {
	/** Where a new library can go. With fewer than two, it goes to the one, or the default. */
	owners: TLLibraryOwner[]
	onCreate(ownerId?: string): void
}

/**
 * The labels for the {@link LibrariesPanel}'s search, for its header's button and
 * {@link LibrariesSearch} field.
 * @public
 */
export interface LibrariesPanelHeaderSearch {
	/** Names the button and the field. */
	label: string
	placeholder: string
}

/** @public */
export interface LibrariesPanelHeaderProps {
	/** The host's items for the panel's ⋯ menu, from {@link LibrariesPanelProps.menuItems}. */
	menuItems?: ReactNode
	/** For "Sort by", the order of every library's items. */
	sort?: LibraryMenuSort
	/** For "Create library". Left out when the source doesn't allow creating a library. */
	create?: LibrariesPanelHeaderCreate
	/** For "Add library", which opens the libraries to browse. Left out when there are none. */
	onBrowse?(): void
	/**
	 * For the search button and the field it opens, which filters the panel's items. Left out when
	 * there are no libraries to search. Render a {@link LibrariesSearch} with them, or a field of
	 * your own that sets {@link librariesSearchQuery}.
	 */
	search?: LibrariesPanelHeaderSearch
}

/**
 * The {@link LibrariesPanel}'s header: its title, a button that swaps the title for a search field,
 * and a ⋯ menu to sort the items, add a library to
 * the file, create a library, pick the host's own items and, in a group of its own, close the panel. The default for
 * {@link LibrariesComponents.LibrariesPanelHeader}.
 * @public @react
 */
export function LibrariesPanelHeader({
	menuItems,
	sort,
	create,
	onBrowse,
	search,
}: LibrariesPanelHeaderProps) {
	const editor = useEditor()
	const msg = useTranslation()
	const hasQuery = useValue(
		'has libraries search query',
		() => !!librariesSearchQuery.get(editor),
		[editor]
	)
	// Opened by the button. A query set some other way shows the field too, without taking focus.
	const [isOpened, setIsOpened] = useState(false)
	// Or libraries arriving later would open the field and take focus.
	if (!search && isOpened) setIsOpened(false)
	const isSearching = !!search && (isOpened || hasQuery)
	const searchButton = useRef<HTMLButtonElement>(null)
	const returnsFocus = useRef(false)
	useEffect(() => {
		if (isSearching || !returnsFocus.current) return
		returnsFocus.current = false
		if (searchButton.current) searchButton.current.focus()
	}, [isSearching])

	return (
		<header className="tlui-libraries-panel__header">
			{isSearching ? (
				<LibrariesSearch
					label={search.label}
					placeholder={search.placeholder}
					autoFocus={isOpened}
					onClose={({ returnFocus }) => {
						returnsFocus.current = returnFocus
						setIsOpened(false)
					}}
				/>
			) : (
				<span className="tlui-libraries-panel__title">{msg(messages.title)}</span>
			)}
			<div className="tlui-libraries-panel__header-actions">
				{search && !isSearching && (
					<TldrawUiButton
						ref={searchButton}
						type="icon"
						className="tlui-libraries-panel__search-button"
						tooltip={search.label}
						title={search.label}
						onClick={() => setIsOpened(true)}
					>
						<TldrawUiButtonIcon icon="search" small />
					</TldrawUiButton>
				)}
				<LibraryMenu id="libraries-panel-menu" sort={sort}>
					{onBrowse && <MenuItem label={msg(messages.addLibrary)} onClick={onBrowse} />}
					{create && <CreateLibraryItem create={create} />}
					{menuItems}
					{/* Close in a group of its own. The menu's own last group is for a library's Delete. */}
					{(sort || onBrowse || create || menuItems) && (
						<div role="separator" className="tlui-libraries-menu__divider" />
					)}
					<MenuItem
						label={msg(messages.close)}
						onClick={() => librariesPanelOpen.set(editor, false)}
					/>
				</LibraryMenu>
			</div>
		</header>
	)
}

/** "Create library", or a submenu of who it can be created for when there's a choice. */
export function CreateLibraryItem({
	id = 'libraries-panel-menu-create',
	create,
}: {
	/** The submenu's id, unique among the menus on screen: Browse has this item too. */
	id?: string
	create: LibrariesPanelHeaderCreate
}) {
	const msg = useTranslation()
	const label = msg(messages.createLibrary)

	if (create.owners.length <= 1) {
		return <MenuItem label={label} onClick={() => create.onCreate(create.owners[0]?.id)} />
	}

	return (
		<MenuSubmenu id={id} label={label}>
			{create.owners.map((owner) => (
				<MenuItem key={owner.id} label={owner.name} onClick={() => create.onCreate(owner.id)} />
			))}
		</MenuSubmenu>
	)
}
