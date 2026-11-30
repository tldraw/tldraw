import type { ReactNode } from 'react'
import { defineMessages, useEditor, useTranslation } from 'tldraw'
import type { TLLibraryOwner } from '../lib/LibrarySource'
import { LibraryMenu, type LibraryMenuSort } from '../ui/library-menu'
import { MenuItem, MenuSubmenu } from '../ui/menu-items'
import { librariesPanelOpen } from './state'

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
}

/**
 * The {@link LibrariesPanel}'s header: its title and a ⋯ menu to sort the items, add a library to
 * the file, create a library, pick the host's own items and close the panel. The default for
 * {@link LibrariesComponents.LibrariesPanelHeader}.
 * @public @react
 */
export function LibrariesPanelHeader({
	menuItems,
	sort,
	create,
	onBrowse,
}: LibrariesPanelHeaderProps) {
	const editor = useEditor()
	const msg = useTranslation()

	return (
		<header className="tlui-libraries-panel__header">
			<span className="tlui-libraries-panel__title">{msg(messages.title)}</span>
			<div className="tlui-libraries-panel__header-actions">
				<LibraryMenu id="libraries-panel-menu" sort={sort}>
					{onBrowse && <MenuItem label={msg(messages.addLibrary)} onClick={onBrowse} />}
					{create && <CreateLibraryItem create={create} />}
					{menuItems}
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
export function CreateLibraryItem({ create }: { create: LibrariesPanelHeaderCreate }) {
	const msg = useTranslation()
	const label = msg(messages.createLibrary)

	if (create.owners.length <= 1) {
		return <MenuItem label={label} onClick={() => create.onCreate(create.owners[0]?.id)} />
	}

	return (
		<MenuSubmenu id="libraries-panel-menu-create" label={label}>
			{create.owners.map((owner) => (
				<MenuItem key={owner.id} label={owner.name} onClick={() => create.onCreate(owner.id)} />
			))}
		</MenuSubmenu>
	)
}
