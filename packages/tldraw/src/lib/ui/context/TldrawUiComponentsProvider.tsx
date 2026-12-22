import { useShallowObjectIdentity } from '@tldraw/editor'
import { ReactNode, useMemo } from 'react'
import { DefaultA11yAnnouncer } from '../components/A11y'
import { DefaultActionsMenu } from '../components/ActionsMenu/DefaultActionsMenu'
import { DefaultCommandPalette } from '../components/CommandPalette/DefaultCommandPalette'
import { DefaultContextMenu } from '../components/ContextMenu/DefaultContextMenu'
import { CursorChatBubble } from '../components/CursorChatBubble'
import { DefaultDebugMenu } from '../components/DebugMenu/DefaultDebugMenu'
import { DefaultDebugPanel } from '../components/DefaultDebugPanel'
import { DefaultFollowingIndicator } from '../components/DefaultFollowingIndicator'
import { DefaultMenuPanel } from '../components/DefaultMenuPanel'
import { DefaultDialogs } from '../components/Dialogs'
import { DefaultHelperButtons } from '../components/HelperButtons/DefaultHelperButtons'
import { DefaultKeyboardShortcutsDialog } from '../components/KeyboardShortcutsDialog/DefaultKeyboardShortcutsDialog'
import { DefaultMainMenu } from '../components/MainMenu/DefaultMainMenu'
import { DefaultMinimap } from '../components/Minimap/DefaultMinimap'
import { DefaultNavigationPanel } from '../components/NavigationPanel/DefaultNavigationPanel'
import { DefaultPageMenu } from '../components/PageMenu/DefaultPageMenu'
import { DefaultQuickActions } from '../components/QuickActions/DefaultQuickActions'
import { DefaultPeopleMenu } from '../components/SharePanel/DefaultPeopleMenu'
import { DefaultPeopleMenuAvatar } from '../components/SharePanel/DefaultPeopleMenuAvatar'
import { DefaultPeopleMenuFacePile } from '../components/SharePanel/DefaultPeopleMenuFacePile'
import { DefaultPeopleMenuItem } from '../components/SharePanel/DefaultPeopleMenuItem'
import { DefaultSharePanel } from '../components/SharePanel/DefaultSharePanel'
import { DefaultUserPresenceEditor } from '../components/SharePanel/DefaultUserPresenceEditor'
import { DefaultStylePanel } from '../components/StylePanel/DefaultStylePanel'
import { DefaultToasts } from '../components/Toasts'
import { DefaultImageToolbar } from '../components/Toolbar/DefaultImageToolbar'
import { DefaultRichTextToolbar } from '../components/Toolbar/DefaultRichTextToolbar'
import { DefaultToolbar } from '../components/Toolbar/DefaultToolbar'
import { DefaultVideoToolbar } from '../components/Toolbar/DefaultVideoToolbar'
import { DefaultZoomMenu } from '../components/ZoomMenu/DefaultZoomMenu'
import { useShowCollaborationUi } from '../hooks/useCollaborationStatus'
import { TldrawUiComponentsContext, TLUiComponents } from './components'

/** @public */
export interface TLUiComponentsProviderProps {
	overrides?: TLUiComponents
	children: ReactNode
}

/** @public @react */
export function TldrawUiComponentsProvider({
	overrides = {},
	children,
}: TLUiComponentsProviderProps) {
	const _overrides = useShallowObjectIdentity(overrides)
	const showCollaborationUi = useShowCollaborationUi()

	return (
		<TldrawUiComponentsContext.Provider
			value={useMemo(
				() => ({
					ContextMenu: DefaultContextMenu,
					ActionsMenu: DefaultActionsMenu,
					CommandPalette: DefaultCommandPalette,
					HelpMenu: null,
					ZoomMenu: DefaultZoomMenu,
					MainMenu: DefaultMainMenu,
					Minimap: DefaultMinimap,
					StylePanel: DefaultStylePanel,
					PageMenu: DefaultPageMenu,
					NavigationPanel: DefaultNavigationPanel,
					Toolbar: DefaultToolbar,
					RichTextToolbar: DefaultRichTextToolbar,
					ImageToolbar: DefaultImageToolbar,
					VideoToolbar: DefaultVideoToolbar,
					KeyboardShortcutsDialog: DefaultKeyboardShortcutsDialog,
					QuickActions: DefaultQuickActions,
					HelperButtons: DefaultHelperButtons,
					DebugPanel: DefaultDebugPanel,
					DebugMenu: DefaultDebugMenu,
					MenuPanel: DefaultMenuPanel,
					SharePanel: showCollaborationUi ? DefaultSharePanel : null,
					CursorChatBubble: showCollaborationUi ? CursorChatBubble : null,
					TopPanel: null,
					Dialogs: DefaultDialogs,
					Toasts: DefaultToasts,
					A11y: DefaultA11yAnnouncer,
					FollowingIndicator: DefaultFollowingIndicator,
					PeopleMenu: DefaultPeopleMenu,
					PeopleMenuAvatar: DefaultPeopleMenuAvatar,
					PeopleMenuItem: DefaultPeopleMenuItem,
					PeopleMenuFacePile: DefaultPeopleMenuFacePile,
					UserPresenceEditor: DefaultUserPresenceEditor,
					..._overrides,
				}),
				[_overrides, showCollaborationUi]
			)}
		>
			{children}
		</TldrawUiComponentsContext.Provider>
	)
}
