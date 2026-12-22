import { ComponentType, createContext, useContext } from 'react'
import type { TLUiActionsMenuProps } from '../components/ActionsMenu/DefaultActionsMenu'
import type { TLUiCommandPaletteProps } from '../components/CommandPalette/DefaultCommandPalette'
import type { TLUiContextMenuProps } from '../components/ContextMenu/DefaultContextMenu'
import type { TLUiHelperButtonsProps } from '../components/HelperButtons/DefaultHelperButtons'
import type { TLUiHelpMenuProps } from '../components/HelpMenu/DefaultHelpMenu'
import type { TLUiKeyboardShortcutsDialogProps } from '../components/KeyboardShortcutsDialog/DefaultKeyboardShortcutsDialog'
import type { TLUiMainMenuProps } from '../components/MainMenu/DefaultMainMenu'
import type { TLUiQuickActionsProps } from '../components/QuickActions/DefaultQuickActions'
import type { TLUiPeopleMenuAvatarProps } from '../components/SharePanel/DefaultPeopleMenuAvatar'
import type { TLUiPeopleMenuFacePileProps } from '../components/SharePanel/DefaultPeopleMenuFacePile'
import type { TLUiPeopleMenuItemProps } from '../components/SharePanel/DefaultPeopleMenuItem'
import type { TLUiStylePanelProps } from '../components/StylePanel/DefaultStylePanel'
import type { TLUiRichTextToolbarProps } from '../components/Toolbar/DefaultRichTextToolbar'
import type { TLUiZoomMenuProps } from '../components/ZoomMenu/DefaultZoomMenu'

/** @public */
export interface TLUiComponents {
	ContextMenu?: ComponentType<TLUiContextMenuProps> | null
	ActionsMenu?: ComponentType<TLUiActionsMenuProps> | null
	CommandPalette?: ComponentType<TLUiCommandPaletteProps> | null
	HelpMenu?: ComponentType<TLUiHelpMenuProps> | null
	ZoomMenu?: ComponentType<TLUiZoomMenuProps> | null
	MainMenu?: ComponentType<TLUiMainMenuProps> | null
	Minimap?: ComponentType | null
	StylePanel?: ComponentType<TLUiStylePanelProps> | null
	PageMenu?: ComponentType | null
	NavigationPanel?: ComponentType | null
	Toolbar?: ComponentType | null
	RichTextToolbar?: ComponentType<TLUiRichTextToolbarProps> | null
	ImageToolbar?: ComponentType | null
	VideoToolbar?: ComponentType | null
	KeyboardShortcutsDialog?: ComponentType<TLUiKeyboardShortcutsDialogProps> | null
	QuickActions?: ComponentType<TLUiQuickActionsProps> | null
	HelperButtons?: ComponentType<TLUiHelperButtonsProps> | null
	DebugPanel?: ComponentType | null
	DebugMenu?: ComponentType | null
	MenuPanel?: ComponentType | null
	TopPanel?: ComponentType | null
	SharePanel?: ComponentType | null
	CursorChatBubble?: ComponentType | null
	Dialogs?: ComponentType | null
	Toasts?: ComponentType | null
	A11y?: ComponentType | null
	FollowingIndicator?: ComponentType | null
	PeopleMenu?: ComponentType | null
	PeopleMenuAvatar?: ComponentType<TLUiPeopleMenuAvatarProps> | null
	PeopleMenuItem?: ComponentType<TLUiPeopleMenuItemProps> | null
	PeopleMenuFacePile?: ComponentType<TLUiPeopleMenuFacePileProps> | null
	UserPresenceEditor?: ComponentType | null
}

/** @internal */
export const TldrawUiComponentsContext = createContext<TLUiComponents | null>(null)

/** @public */
export function useTldrawUiComponents() {
	const components = useContext(TldrawUiComponentsContext)
	if (!components) {
		throw new Error('useTldrawUiComponents must be used within a TldrawUiComponentsProvider')
	}
	return components
}
