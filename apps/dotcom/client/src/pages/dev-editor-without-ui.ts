import { TLComponents } from 'tldraw'

/**
 * An editor's UI with every panel, menu and toolbar removed. Unlike `hideUi`, it keeps the layer
 * dialogs, toasts and the command palette render in.
 */
export const EDITOR_WITHOUT_UI: TLComponents = {
	Toolbar: null,
	StylePanel: null,
	MainMenu: null,
	PageMenu: null,
	NavigationPanel: null,
	HelpMenu: null,
	ActionsMenu: null,
	QuickActions: null,
	ZoomMenu: null,
	Minimap: null,
	MenuPanel: null,
	HelperButtons: null,
	DebugPanel: null,
	DebugMenu: null,
	SharePanel: null,
}
