import {
	defineMessages,
	TldrawUiDropdownMenuGroup,
	TldrawUiMenuGroup,
	TldrawUiMenuSubmenu,
	useTranslation,
	type TLLibraryId,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import { InContextMenu, MenuItem, MenuTargetItems } from '../ui/menu-items'
import { useLibrariesEnabled } from './license'
import type { PrepareItemContent } from './save-shapes'
import { useAddSelectionToLibrary } from './use-add-selection-to-library'

const messages = defineMessages({
	addToLibrary: { id: 'libraries.add-to-library', defaultMessage: 'Add to library' },
	newLibrary: { id: 'libraries.add-to-new-library', defaultMessage: 'New library' },
})

/** @public */
export interface AddToLibraryMenuItemProps {
	source: LibrarySource
	/** Changes an item's content before it's saved, e.g. {@link wrapInGroup}. */
	prepareItemContent?: PrepareItemContent
}

/**
 * An "Add to library" submenu listing the libraries the selection can be added to, in the panel's
 * order, and a new library when the source allows creating one. Hidden when nothing is selected or there is nowhere to add it. Drop it into your
 * context menu, e.g. above `DefaultContextMenuContent`.
 * @public @react
 */
export function AddToLibraryMenuItem({ source, prepareItemContent }: AddToLibraryMenuItemProps) {
	const msg = useTranslation()
	const librariesEnabled = useLibrariesEnabled()
	const { canAdd, targets, canCreate, saveSelection, saveToNewLibrary } = useAddSelectionToLibrary(
		source,
		prepareItemContent
	)

	if (!librariesEnabled || !canAdd) return null

	return (
		<TldrawUiMenuGroup id="libraries">
			<TldrawUiMenuSubmenu id="add-to-library" label={messages.addToLibrary.id}>
				<InContextMenu>
					<TldrawUiDropdownMenuGroup className="tlui-libraries-menu__submenu">
						<MenuTargetItems
							targets={targets}
							onSelect={(libraryId) => saveSelection(libraryId as TLLibraryId)}
						/>
						{canCreate && (
							<>
								{targets.length > 0 && (
									<div role="separator" className="tlui-libraries-menu__divider" />
								)}
								<MenuItem label={msg(messages.newLibrary)} onClick={saveToNewLibrary} />
							</>
						)}
					</TldrawUiDropdownMenuGroup>
				</InContextMenu>
			</TldrawUiMenuSubmenu>
		</TldrawUiMenuGroup>
	)
}
