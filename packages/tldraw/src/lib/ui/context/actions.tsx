import {
	defineMessages,
	Box,
	DefaultColorStyle,
	DefaultFillStyle,
	Editor,
	GeoShapeGeoStyle,
	HALF_PI,
	PageRecordType,
	StyleProp,
	TLImageShape,
	TLShapeId,
	TLShapePartial,
	TLVideoShape,
	Vec,
	approximately,
	commandsCapability,
	compact,
	fetch,
	kickoutOccludedShapes,
	openWindow,
	useAtom,
	useMaybeEditor,
	useValue,
} from '@tldraw/editor'
import * as React from 'react'
import { defaultHandleExternalTextContent } from '../../defaultExternalContentHandlers'
import { downloadFile } from '../../utils/export/exportAs'
import { fitFrameToContent, removeFrame } from '../../utils/frames/frames'
import { legacyActionItems } from '../actionItems'
import { generateShapeAnnouncementMessage } from '../components/A11y'
import { commandPaletteOpen } from '../components/CommandPalette/commandPaletteOpen'
import { EditLinkDialog } from '../components/EditLinkDialog'
import { isMinimapCollapsed, toggleMinimap } from '../components/NavigationPanel/minimapCollapsed'
import { PORTRAIT_BREAKPOINT } from '../constants'
import { useShowCollaborationUi } from '../hooks/useCollaborationStatus'
import { TLUiTranslationKey } from '../hooks/useTranslation/TLUiTranslationKey'
import { useTranslation } from '../hooks/useTranslation/useTranslation'
import { TLUiIconType } from '../icon-types'
import { TLUiOverrideHelpers, useDefaultHelpers } from '../overrides'
import { TLUiActionItemsContext, uiActionItemsSlot } from '../uiSlots'
import { useA11y } from './a11y'
import {
	areAllSelectedFrameLike,
	areAllSelectedFrames,
	canApplySelectionAction as canApplySelection,
	canApplyToUnlockedSelection,
	canFitFrameToContent,
	canFlipSelection,
	canReadClipboard,
	canWriteClipboard,
	hasDownloadableMediaSelected,
	hasLinkShapeSelected,
	hasLockedShapesOnPage,
	hasShapesOnPage,
	hasThreeStackableShapes,
	hasUnlockedSelection,
	isContentOffscreen,
	isGroupAllowed,
	isUngroupAllowed,
	supportsDownloadingOriginal,
} from './action-predicates'
import { isActionRunnable } from './action-state'
import { useBreakpoint } from './breakpoints'
import { useTldrawUiComponents } from './components'
import { TLUiEventHandler, TLUiEventSource, useUiEvents } from './events'

// The action labels, declared so they reach the catalog. An action's `label` is data the menu
// components translate, not an element, so these can't be `<F>`; referencing the descriptor's id
// keeps the string extractable and the prop a plain key, which is what an app overriding one
// passes.
const messages = defineMessages({
	actionOpenCommandPalette: {
		id: 'action.open-command-palette',
		defaultMessage: 'Command palette',
	},
	actionToggleMinimap: { id: 'action.toggle-minimap', defaultMessage: 'Toggle minimap' },
	a11yAdjustShapeStyles: { id: 'a11y.adjust-shape-styles', defaultMessage: 'Adjust shape styles' },
	a11yEnlargeShape: { id: 'a11y.enlarge-shape', defaultMessage: 'Enlarge shape' },
	a11yRepeatShape: { id: 'a11y.repeat-shape', defaultMessage: 'Repeat shape' },
	a11yShrinkShape: { id: 'a11y.shrink-shape', defaultMessage: 'Shrink shape' },
	actionAlignBottom: { id: 'action.align-bottom', defaultMessage: 'Align bottom' },
	actionAlignCenterHorizontal: {
		id: 'action.align-center-horizontal',
		defaultMessage: 'Align horizontally',
	},
	actionAlignCenterHorizontalShort: {
		id: 'action.align-center-horizontal.short',
		defaultMessage: 'Align H',
	},
	actionAlignCenterVertical: {
		id: 'action.align-center-vertical',
		defaultMessage: 'Align vertically',
	},
	actionAlignCenterVerticalShort: {
		id: 'action.align-center-vertical.short',
		defaultMessage: 'Align V',
	},
	actionAlignLeft: { id: 'action.align-left', defaultMessage: 'Align left' },
	actionAlignRight: { id: 'action.align-right', defaultMessage: 'Align right' },
	actionAlignTop: { id: 'action.align-top', defaultMessage: 'Align top' },
	actionBackToContent: { id: 'action.back-to-content', defaultMessage: 'Back to content' },
	actionBringForward: { id: 'action.bring-forward', defaultMessage: 'Bring forward' },
	actionBringToFront: { id: 'action.bring-to-front', defaultMessage: 'Bring to front' },
	actionCopy: { id: 'action.copy', defaultMessage: 'Copy' },
	actionCopyAsJson: { id: 'action.copy-as-json', defaultMessage: 'Copy as JSON' },
	actionCopyAsJsonShort: { id: 'action.copy-as-json.short', defaultMessage: 'JSON' },
	actionCopyAsPng: { id: 'action.copy-as-png', defaultMessage: 'Copy as PNG' },
	actionCopyAsPngShort: { id: 'action.copy-as-png.short', defaultMessage: 'PNG' },
	actionCopyAsSvg: { id: 'action.copy-as-svg', defaultMessage: 'Copy as SVG' },
	actionCopyAsSvgShort: { id: 'action.copy-as-svg.short', defaultMessage: 'SVG' },
	actionCopyHoveredStyles: {
		id: 'action.copy-hovered-styles',
		defaultMessage: 'Copy hovered styles',
	},
	actionCut: { id: 'action.cut', defaultMessage: 'Cut' },
	actionDelete: { id: 'action.delete', defaultMessage: 'Delete' },
	actionDistributeHorizontal: {
		id: 'action.distribute-horizontal',
		defaultMessage: 'Distribute horizontally',
	},
	actionDistributeHorizontalShort: {
		id: 'action.distribute-horizontal.short',
		defaultMessage: 'Distribute H',
	},
	actionDistributeVertical: {
		id: 'action.distribute-vertical',
		defaultMessage: 'Distribute vertically',
	},
	actionDistributeVerticalShort: {
		id: 'action.distribute-vertical.short',
		defaultMessage: 'Distribute V',
	},
	actionDownloadOriginal: { id: 'action.download-original', defaultMessage: 'Download original' },
	actionDuplicate: { id: 'action.duplicate', defaultMessage: 'Duplicate' },
	actionEditLink: { id: 'action.edit-link', defaultMessage: 'Edit link…' },
	actionEnhancedA11yMode: {
		id: 'action.enhanced-a11y-mode',
		defaultMessage: 'Toggle enhanced accessibility mode',
	},
	actionEnhancedA11yModeMenu: {
		id: 'action.enhanced-a11y-mode.menu',
		defaultMessage: 'Enhanced accessibility mode',
	},
	actionExitPenMode: { id: 'action.exit-pen-mode', defaultMessage: 'Exit pen mode' },
	actionExportAllAsPng: { id: 'action.export-all-as-png', defaultMessage: 'Export as PNG' },
	actionExportAllAsPngShort: { id: 'action.export-all-as-png.short', defaultMessage: 'PNG' },
	actionExportAllAsSvg: { id: 'action.export-all-as-svg', defaultMessage: 'Export as SVG' },
	actionExportAllAsSvgShort: { id: 'action.export-all-as-svg.short', defaultMessage: 'SVG' },
	actionExportAsPng: { id: 'action.export-as-png', defaultMessage: 'Export as PNG' },
	actionExportAsPngShort: { id: 'action.export-as-png.short', defaultMessage: 'PNG' },
	actionExportAsSvg: { id: 'action.export-as-svg', defaultMessage: 'Export as SVG' },
	actionExportAsSvgShort: { id: 'action.export-as-svg.short', defaultMessage: 'SVG' },
	actionFitFrameToContent: { id: 'action.fit-frame-to-content', defaultMessage: 'Fit to content' },
	actionFlipHorizontal: { id: 'action.flip-horizontal', defaultMessage: 'Flip horizontally' },
	actionFlipHorizontalShort: { id: 'action.flip-horizontal.short', defaultMessage: 'Flip H' },
	actionFlipVertical: { id: 'action.flip-vertical', defaultMessage: 'Flip vertically' },
	actionFlipVerticalShort: { id: 'action.flip-vertical.short', defaultMessage: 'Flip V' },
	actionGroup: { id: 'action.group', defaultMessage: 'Group' },
	actionOpenCursorChat: { id: 'action.open-cursor-chat', defaultMessage: 'Cursor chat' },
	actionOpenKbdShortcuts: { id: 'action.open-kbd-shortcuts', defaultMessage: 'Keyboard shortcuts' },
	actionPack: { id: 'action.pack', defaultMessage: 'Pack' },
	actionPaste: { id: 'action.paste', defaultMessage: 'Paste' },
	actionPasteErrorDescription: {
		id: 'action.paste-error-description',
		defaultMessage:
			'Could not paste due to missing clipboard permissions. Please enable the permissions and try again.',
	},
	actionPasteErrorTitle: { id: 'action.paste-error-title', defaultMessage: 'Pasting failed' },
	actionPrint: { id: 'action.print', defaultMessage: 'Print…' },
	actionRedo: { id: 'action.redo', defaultMessage: 'Redo' },
	actionRemoveFrame: { id: 'action.remove-frame', defaultMessage: 'Remove frame' },
	actionRotateCcw: { id: 'action.rotate-ccw', defaultMessage: 'Rotate counterclockwise' },
	actionRotateCw: { id: 'action.rotate-cw', defaultMessage: 'Rotate clockwise' },
	actionSelectAll: { id: 'action.select-all', defaultMessage: 'Select all' },
	actionSelectNone: { id: 'action.select-none', defaultMessage: 'Select none' },
	actionSendBackward: { id: 'action.send-backward', defaultMessage: 'Send backward' },
	actionSendToBack: { id: 'action.send-to-back', defaultMessage: 'Send to back' },
	actionStackHorizontal: { id: 'action.stack-horizontal', defaultMessage: 'Stack horizontally' },
	actionStackHorizontalShort: { id: 'action.stack-horizontal.short', defaultMessage: 'Stack H' },
	actionStackVertical: { id: 'action.stack-vertical', defaultMessage: 'Stack vertically' },
	actionStackVerticalShort: { id: 'action.stack-vertical.short', defaultMessage: 'Stack V' },
	actionStopFollowing: { id: 'action.stop-following', defaultMessage: 'Stop following' },
	actionStretchHorizontal: {
		id: 'action.stretch-horizontal',
		defaultMessage: 'Stretch horizontally',
	},
	actionStretchHorizontalShort: {
		id: 'action.stretch-horizontal.short',
		defaultMessage: 'Stretch H',
	},
	actionStretchVertical: { id: 'action.stretch-vertical', defaultMessage: 'Stretch vertically' },
	actionStretchVerticalShort: { id: 'action.stretch-vertical.short', defaultMessage: 'Stretch V' },
	actionToggleDarkMode: { id: 'action.toggle-dark-mode', defaultMessage: 'Toggle dark mode' },
	actionToggleDarkModeMenu: { id: 'action.toggle-dark-mode.menu', defaultMessage: 'Dark mode' },
	actionToggleDebugMode: { id: 'action.toggle-debug-mode', defaultMessage: 'Toggle debug mode' },
	actionToggleDebugModeMenu: { id: 'action.toggle-debug-mode.menu', defaultMessage: 'Debug mode' },
	actionToggleDynamicSizeMode: {
		id: 'action.toggle-dynamic-size-mode',
		defaultMessage: 'Toggle dynamic size',
	},
	actionToggleDynamicSizeModeMenu: {
		id: 'action.toggle-dynamic-size-mode.menu',
		defaultMessage: 'Dynamic size',
	},
	actionToggleEdgeScrolling: {
		id: 'action.toggle-edge-scrolling',
		defaultMessage: 'Toggle edge scrolling',
	},
	actionToggleEdgeScrollingMenu: {
		id: 'action.toggle-edge-scrolling.menu',
		defaultMessage: 'Edge scrolling',
	},
	actionToggleFocusMode: { id: 'action.toggle-focus-mode', defaultMessage: 'Toggle focus mode' },
	actionToggleFocusModeMenu: { id: 'action.toggle-focus-mode.menu', defaultMessage: 'Focus mode' },
	actionToggleGrid: { id: 'action.toggle-grid', defaultMessage: 'Toggle grid' },
	actionToggleGridMenu: { id: 'action.toggle-grid.menu', defaultMessage: 'Show grid' },
	actionToggleInvertZoom: {
		id: 'action.toggle-invert-zoom',
		defaultMessage: 'Toggle invert mouse zoom',
	},
	actionToggleInvertZoomMenu: {
		id: 'action.toggle-invert-zoom.menu',
		defaultMessage: 'Invert mouse zoom',
	},
	actionToggleKeyboardShortcuts: {
		id: 'action.toggle-keyboard-shortcuts',
		defaultMessage: 'Toggle keyboard shortcuts',
	},
	actionToggleKeyboardShortcutsMenu: {
		id: 'action.toggle-keyboard-shortcuts.menu',
		defaultMessage: 'Enable keyboard shortcuts',
	},
	actionToggleLock: { id: 'action.toggle-lock', defaultMessage: 'Toggle locked' },
	actionTogglePasteAtCursor: {
		id: 'action.toggle-paste-at-cursor',
		defaultMessage: 'Toggle paste at cursor',
	},
	actionTogglePasteAtCursorMenu: {
		id: 'action.toggle-paste-at-cursor.menu',
		defaultMessage: 'Paste at cursor',
	},
	actionToggleReduceMotion: {
		id: 'action.toggle-reduce-motion',
		defaultMessage: 'Toggle reduce motion',
	},
	actionToggleReduceMotionMenu: {
		id: 'action.toggle-reduce-motion.menu',
		defaultMessage: 'Reduce motion',
	},
	actionToggleSnapMode: { id: 'action.toggle-snap-mode', defaultMessage: 'Toggle always snap' },
	actionToggleSnapModeMenu: { id: 'action.toggle-snap-mode.menu', defaultMessage: 'Always snap' },
	actionToggleToolLock: { id: 'action.toggle-tool-lock', defaultMessage: 'Toggle tool lock' },
	actionToggleToolLockMenu: { id: 'action.toggle-tool-lock.menu', defaultMessage: 'Tool lock' },
	actionToggleTransparent: {
		id: 'action.toggle-transparent',
		defaultMessage: 'Toggle transparent background',
	},
	actionToggleTransparentContextMenu: {
		id: 'action.toggle-transparent.context-menu',
		defaultMessage: 'Transparent',
	},
	actionToggleTransparentMenu: {
		id: 'action.toggle-transparent.menu',
		defaultMessage: 'Transparent',
	},
	actionToggleWrapMode: { id: 'action.toggle-wrap-mode', defaultMessage: 'Toggle select on wrap' },
	actionToggleWrapModeMenu: {
		id: 'action.toggle-wrap-mode.menu',
		defaultMessage: 'Select on wrap',
	},
	actionUndo: { id: 'action.undo', defaultMessage: 'Undo' },
	actionUngroup: { id: 'action.ungroup', defaultMessage: 'Ungroup' },
	actionUnlockAll: { id: 'action.unlock-all', defaultMessage: 'Unlock all' },
	actionZoomIn: { id: 'action.zoom-in', defaultMessage: 'Zoom in' },
	actionZoomOut: { id: 'action.zoom-out', defaultMessage: 'Zoom out' },
	actionZoomTo100: { id: 'action.zoom-to-100', defaultMessage: 'Zoom to 100%' },
	actionZoomToFit: { id: 'action.zoom-to-fit', defaultMessage: 'Zoom to fit' },
	actionZoomToSelection: { id: 'action.zoom-to-selection', defaultMessage: 'Zoom to selection' },
	colorStyleWhite: { id: 'color-style.white', defaultMessage: 'White' },
	contextPagesNewPage: { id: 'context.pages.new-page', defaultMessage: 'New page' },
	documentDefaultName: { id: 'document.default-name', defaultMessage: 'Untitled' },
	fillStyleFill: { id: 'fill-style.fill', defaultMessage: 'Fill' },
	fillStyleLinedFill: { id: 'fill-style.lined-fill', defaultMessage: 'Lined fill' },
	pageMenuNewPageInitialName: { id: 'page-menu.new-page-initial-name', defaultMessage: 'Page 1' },
})

/** @public */
export interface TLUiActionItem<
	TransationKey extends string = string,
	IconType extends string = string,
> {
	icon?: IconType | React.ReactElement
	id: string
	kbd?: string
	label?: TransationKey | { [key: string]: TransationKey }
	/** When `true`, the action runs while the editor is readonly. Defaults to `false`. */
	readonlyOk?: boolean
	checkbox?: boolean
	isRequiredA11yAction?: boolean
	/**
	 * Whether the action exists in the current context at all, e.g. clipboard support or debug
	 * mode. When false, menus hide the item (the keyboard shortcuts dialog still lists it) and the
	 * action doesn't run from a menu, a shortcut or `useActions()`. Must be pure and read only
	 * editor state.
	 */
	isAvailable?(editor: Editor): boolean
	/**
	 * Whether the action can run now. When false, menus disable or hide the item and the action
	 * doesn't run from a menu, a shortcut or `useActions()`. Must be pure and read only editor
	 * state: menus re-run it when that state changes, so anything else it reads goes stale.
	 */
	isEnabled?(editor: Editor): boolean
	/** For checkbox actions: whether the item shows as checked. Must be pure and read only editor state. */
	isChecked?(editor: Editor): boolean
	/**
	 * Where the command palette lists the action. `false` leaves it out; `{ group }` lists it in the
	 * `CommandPaletteActionGroup` with that group when one is rendered. Otherwise (`true`, or
	 * without a group) the palette's catch-all group lists it.
	 */
	commandPalette?: boolean | { group?: string }
	onSelect(source: TLUiEventSource): Promise<void> | void
}

/** @public */
export type TLUiActionsContextType = Record<string, TLUiActionItem>

/** @internal */
export const ActionsContext = React.createContext<TLUiActionsContextType | null>(null)

/**
 * The page point the context menu opened at, or null while it is closed. The context menu
 * writes it; actions that place content (paste) read it, since the pointer keeps moving
 * over the menu after it opens (#10423).
 *
 * @internal
 */
export const ContextMenuPagePointContext = React.createContext<{ current: Vec | null } | null>(null)

/** @public */
export interface ActionsProviderProps {
	overrides?(
		editor: Editor,
		actions: TLUiActionsContextType,
		helpers: TLUiOverrideHelpers
	): TLUiActionsContextType
	children: React.ReactNode
}

type DefaultActionItem = TLUiActionItem<TLUiTranslationKey, TLUiIconType>

const EMPTY_CONTRIBUTIONS: readonly never[] = []

// The UI event that each built-in command records. Event names predate commands, so some differ
// from the command id.
const COMMAND_EVENTS: Record<string, (track: TLUiEventHandler, source: TLUiEventSource) => void> = {
	undo: (track, source) => track('undo', { source }),
	redo: (track, source) => track('redo', { source }),
	'select-all': (track, source) => track('select-all-shapes', { source }),
	'zoom-in': (track, source) => track('zoom-in', { source, towardsCursor: false }),
	'zoom-out': (track, source) => track('zoom-out', { source, towardsCursor: false }),
	'zoom-to-100': (track, source) => track('reset-zoom', { source }),
	'zoom-to-fit': (track, source) => track('zoom-to-fit', { source }),
}

function makeActions(actions: TLUiActionItem[]) {
	return Object.fromEntries(actions.map((action) => [action.id, action])) as TLUiActionsContextType
}

/**
 * Wraps every action so it only runs when {@link isActionRunnable} for the action under its key,
 * however it's called. Copies of a gated action keep that gate: menu items destructure `onSelect`,
 * so a copy's own predicates couldn't be honoured consistently. Returns new objects: overrides may
 * return the same object on every render, which must not be wrapped twice.
 *
 * @internal
 */
export function gateActions(
	editor: Editor,
	actions: TLUiActionsContextType
): TLUiActionsContextType {
	const gated: TLUiActionsContextType = {}
	for (const [key, action] of Object.entries(actions)) {
		const { onSelect } = action
		gated[key] = {
			...action,
			onSelect(source) {
				const self = gated[key]
				if (!isActionRunnable(editor, self)) return
				return onSelect.call(self, source)
			},
		}
	}
	return gated
}

function getExportName(editor: Editor, defaultName: string) {
	// When we don't have any shapes selected, we want to use the document name
	if (editor.getSelectedShapeIds().length === 0) {
		return editor.getDocumentSettings().name || defaultName
	}
	return undefined
}

function getSelectedOrAllShapeIds(editor: Editor) {
	const ids = editor.getSelectedShapeIds()
	return ids.length > 0 ? ids : Array.from(editor.getCurrentPageShapeIds())
}

/** @internal */
export function ActionsProvider({ overrides, children }: ActionsProviderProps) {
	const _editor = useMaybeEditor()
	const showCollaborationUi = useShowCollaborationUi()
	const helpers = useDefaultHelpers()
	const components = useTldrawUiComponents()
	const trackEvent = useUiEvents()
	const a11y = useA11y()
	const msg = useTranslation()

	// An atom, not a memo dep, so actions don't rebuild on every breakpoint change.
	const breakpoint = useBreakpoint()
	const breakpointAtom = useAtom('actions breakpoint', breakpoint)
	React.useLayoutEffect(() => {
		breakpointAtom.set(breakpoint)
	}, [breakpointAtom, breakpoint])

	const defaultDocumentName = helpers.msg(messages.documentDefaultName)

	const rContextMenuPagePoint = React.useRef<Vec | null>(null)

	const contributions = useValue(
		'ui action items',
		() => _editor?.plugins.list(uiActionItemsSlot) ?? EMPTY_CONTRIBUTIONS,
		[_editor]
	)
	const commands = _editor?.plugins.getOptional(commandsCapability)
	const commandEntries = useValue(
		'ui commands',
		() =>
			commands?.list().map((command) => ({
				command,
				keys: commands.getKeybindings(command.id).map((binding) => binding.keys),
			})) ?? EMPTY_CONTRIBUTIONS,
		[commands]
	)

	// The UI's analytics for commands, from wherever they run: menus, buttons or key bindings.
	React.useEffect(() => {
		if (!_editor) return
		const onCommand = ({ id, source }: { id: string; source: string }) => {
			const track = COMMAND_EVENTS[id]
			if (track) track(trackEvent, source as TLUiEventSource)
		}
		_editor.on('command', onCommand)
		return () => void _editor.off('command', onCommand)
	}, [_editor, trackEvent])

	// should this be a useMemo? looks like it doesn't actually deref any reactive values
	const actions = React.useMemo<TLUiActionsContextType>(() => {
		const editor = _editor as Editor
		if (!editor) return {}
		function scaleShapes(scaleFactor: number) {
			editor.markHistoryStoppingPoint('resize shapes')

			editor.run(() => {
				const scaleOrigin = editor.getSelectionPageBounds()?.center
				// Re-reading the bounds after each resize would make the selection center drift.
				for (const id of editor.getSelectedShapeIds()) {
					editor.resizeShape(id, new Vec(scaleFactor, scaleFactor), { scaleOrigin })
				}
			})
		}

		function updateSelectedShapes(markName: string, update: (ids: TLShapeId[]) => void) {
			editor.markHistoryStoppingPoint(markName)
			editor.run(() => {
				const selectedShapeIds = editor.getSelectedShapeIds()
				update(selectedShapeIds)
				kickoutOccludedShapes(editor, selectedShapeIds)
			})
		}

		function setStyleShortcut<T extends string | number>(
			style: StyleProp<T>,
			value: T,
			markName: string,
			source: TLUiEventSource
		) {
			editor.run(() => {
				editor.updateInstanceState({ isChangingStyle: true })
				editor.markHistoryStoppingPoint(markName)
				if (editor.isIn('select')) {
					editor.setStyleForSelectedShapes(style, value)
				}
				editor.setStyleForNextShapes(style, value)
			})
			trackEvent('set-style', { source, id: style.id, value })
		}

		function readClipboard<T>(read: () => Promise<T> | undefined, onRead: (result: T) => void) {
			read()
				?.then(onRead)
				.catch(() => {
					helpers.addToast({
						title: helpers.msg(messages.actionPasteErrorTitle),
						description: helpers.msg(messages.actionPasteErrorDescription),
						severity: 'error',
					})
				})
		}

		// Toggles dispatch through the final map, or overrides of the actions they pick would be skipped.
		const finalActions: { current?: TLUiActionsContextType } = {}

		function getGroupToggleAction(editor: Editor): 'group' | 'ungroup' | null {
			const onlySelectedShape = editor.getOnlySelectedShape()
			const action =
				onlySelectedShape && editor.isShapeOfType(onlySelectedShape, 'group') ? 'ungroup' : 'group'
			return isActionRunnable(editor, finalActions.current?.[action]) ? action : null
		}

		function getFrameToggleAction(editor: Editor): 'frame-selection' | 'remove-frame' | null {
			const action = areAllSelectedFrames(editor) ? 'remove-frame' : 'frame-selection'
			return isActionRunnable(editor, finalActions.current?.[action]) ? action : null
		}

		function ungroupSelectedShapes(source: TLUiEventSource) {
			trackEvent('ungroup-shapes', { source })
			editor.markHistoryStoppingPoint('ungroup')
			editor.ungroupShapes(editor.getSelectedShapeIds())
		}

		function groupSelectedShapes(source: TLUiEventSource) {
			trackEvent('group-shapes', { source })
			editor.markHistoryStoppingPoint('group')
			editor.groupShapes(editor.getSelectedShapeIds())
		}

		function removeSelectedFrames(source: TLUiEventSource) {
			trackEvent('remove-frame', { source })
			editor.markHistoryStoppingPoint('remove-frame')
			removeFrame(
				editor,
				editor.getSelectedShapes().map((shape) => shape.id)
			)
		}

		// A command from a core plugin, presented as an action. The command owns what it does and
		// when it can run. This entry only adds how the UI shows it. Its key bindings run in the
		// keyboard shortcuts plugin, so `kbd` here is only for display.
		function commandAction(
			id: string,
			presentation: Omit<Partial<DefaultActionItem>, 'id' | 'onSelect'>
		): DefaultActionItem[] {
			const entry = commandEntries.find((e) => e.command.id === id)
			if (!commands || !entry) return []
			const { command, keys } = entry
			return [
				{
					id,
					label: command.label as TLUiTranslationKey,
					kbd: keys.length ? keys.join(',') : undefined,
					readonlyOk: !!command.readonlyOk,
					isEnabled: () => commands.can(id),
					onSelect(source) {
						commands.run(id, source)
					},
					...presentation,
				},
			]
		}

		const ctx: TLUiActionItemsContext = { editor, helpers, trackEvent }
		const contributed = new Map<string, TLUiActionItem>()
		for (const item of contributions.flatMap((items) => items(ctx))) {
			if (contributed.has(item.id)) {
				throw Error(`Two plugins contribute an action with id "${item.id}"`)
			}
			contributed.set(item.id, item)
		}
		const legacy = new Map<string, TLUiActionItem>()
		for (const { items, isAvailable } of legacyActionItems) {
			if (!isAvailable(ctx)) continue
			for (const item of items(ctx)) legacy.set(item.id, item)
		}
		// A plugin's action takes the place of the built-in action with its id, so the built-in
		// actions keep their usual order, which the command palette follows.
		function pluginAction(id: string): DefaultActionItem[] {
			const item = contributed.get(id) ?? legacy.get(id)
			contributed.delete(id)
			// Plugins may use their own labels and icons, which the built-in types don't list.
			return item ? [item as DefaultActionItem] : []
		}

		const actionItems: DefaultActionItem[] = [
			{
				id: 'edit-link',
				isEnabled: (editor) => editor.isIn('select') && hasLinkShapeSelected(editor),
				label: messages.actionEditLink.id,
				icon: 'link',
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					trackEvent('edit-link', { source })
					editor.markHistoryStoppingPoint('edit-link')
					helpers.addDialog({ component: EditLinkDialog })
				},
			},
			...pluginAction('insert-embed'),
			{
				id: 'open-kbd-shortcuts',
				label: messages.actionOpenKbdShortcuts.id,
				kbd: 'cmd+alt+/,ctrl+alt+/',
				readonlyOk: true,
				commandPalette: false,
				onSelect(source) {
					const { KeyboardShortcutsDialog } = components
					if (!KeyboardShortcutsDialog) return
					trackEvent('open-kbd-shortcuts', { source })
					helpers.addDialog({ component: KeyboardShortcutsDialog })
				},
			},
			...pluginAction('insert-media'),
			...commandAction('undo', {
				label: messages.actionUndo.id,
				icon: 'undo',
				commandPalette: { group: 'edit' },
			}),
			...commandAction('redo', {
				label: messages.actionRedo.id,
				icon: 'redo',
				commandPalette: { group: 'edit' },
			}),
			{
				id: 'export-as-svg',
				isEnabled: hasShapesOnPage,
				label: {
					default: messages.actionExportAsSvg.id,
					menu: messages.actionExportAsSvgShort.id,
					['context-menu']: messages.actionExportAsSvgShort.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'export' },
				onSelect(source) {
					const ids = getSelectedOrAllShapeIds(editor)
					if (ids.length === 0) return
					trackEvent('export-as', { format: 'svg', source })
					helpers.exportAs(ids, { format: 'svg', name: getExportName(editor, defaultDocumentName) })
				},
			},
			{
				id: 'export-as-png',
				isEnabled: hasShapesOnPage,
				label: {
					default: messages.actionExportAsPng.id,
					menu: messages.actionExportAsPngShort.id,
					['context-menu']: messages.actionExportAsPngShort.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'export' },
				onSelect(source) {
					const ids = getSelectedOrAllShapeIds(editor)
					if (ids.length === 0) return
					trackEvent('export-as', { format: 'png', source })
					helpers.exportAs(ids, { format: 'png', name: getExportName(editor, defaultDocumentName) })
				},
			},
			{
				id: 'export-all-as-svg',
				isEnabled: hasShapesOnPage,
				label: {
					default: messages.actionExportAllAsSvg.id,
					menu: messages.actionExportAllAsSvgShort.id,
					['context-menu']: messages.actionExportAllAsSvgShort.id,
				},
				readonlyOk: true,
				commandPalette: false,
				onSelect(source) {
					const ids = Array.from(editor.getCurrentPageShapeIds())
					if (ids.length === 0) return
					trackEvent('export-all-as', { format: 'svg', source })
					helpers.exportAs(ids, { format: 'svg', name: getExportName(editor, defaultDocumentName) })
				},
			},
			{
				id: 'export-all-as-png',
				isEnabled: hasShapesOnPage,
				label: {
					default: messages.actionExportAllAsPng.id,
					menu: messages.actionExportAllAsPngShort.id,
					['context-menu']: messages.actionExportAllAsPngShort.id,
				},
				readonlyOk: true,
				commandPalette: false,
				onSelect(source) {
					const ids = Array.from(editor.getCurrentPageShapeIds())
					if (ids.length === 0) return
					trackEvent('export-all-as', { format: 'png', source })
					helpers.exportAs(ids, { format: 'png', name: getExportName(editor, defaultDocumentName) })
				},
			},
			{
				id: 'copy-as-svg',
				isEnabled: hasShapesOnPage,
				label: {
					default: messages.actionCopyAsSvg.id,
					menu: messages.actionCopyAsSvgShort.id,
					['context-menu']: messages.actionCopyAsSvgShort.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'export' },
				onSelect(source) {
					const ids = getSelectedOrAllShapeIds(editor)
					if (ids.length === 0) return
					trackEvent('copy-as', { format: 'svg', source })
					helpers.copyAs(ids, 'svg')
				},
			},
			{
				id: 'copy-as-png',
				isAvailable: canWriteClipboard,
				isEnabled: hasShapesOnPage,
				label: {
					default: messages.actionCopyAsPng.id,
					menu: messages.actionCopyAsPngShort.id,
					['context-menu']: messages.actionCopyAsPngShort.id,
				},
				readonlyOk: true,
				kbd: 'cmd+shift+c,ctrl+shift+c',
				commandPalette: { group: 'export' },
				onSelect(source) {
					const ids = getSelectedOrAllShapeIds(editor)
					if (ids.length === 0) return
					trackEvent('copy-as', { format: 'png', source })
					helpers.copyAs(ids, 'png')
				},
			},
			{
				id: 'copy-as-json',
				isAvailable: (editor) => editor.getInstanceState().isDebugMode,
				isEnabled: hasShapesOnPage,
				label: {
					default: messages.actionCopyAsJson.id,
					menu: messages.actionCopyAsJsonShort.id,
					['context-menu']: messages.actionCopyAsJsonShort.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'export' },
				onSelect(source) {
					const ids = getSelectedOrAllShapeIds(editor)
					if (ids.length === 0) return
					trackEvent('copy-as', { format: 'json', source })
					helpers.copyAs(ids, 'json')
				},
			},
			...pluginAction('toggle-auto-size'),
			...pluginAction('open-embed-link'),
			...pluginAction('select-zoom-tool'),
			...pluginAction('convert-to-bookmark'),
			...pluginAction('convert-to-embed'),
			{
				id: 'duplicate',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				kbd: 'cmd+d,ctrl+d',
				label: messages.actionDuplicate.id,
				icon: 'duplicate',
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					trackEvent('duplicate-shapes', { source })
					const instanceState = editor.getInstanceState()
					let ids: TLShapeId[]
					let offset: { x: number; y: number }

					if (instanceState.duplicateProps) {
						ids = instanceState.duplicateProps.shapeIds
						offset = instanceState.duplicateProps.offset
					} else {
						ids = editor.getSelectedShapeIds()
						const commonBounds = Box.Common(compact(ids.map((id) => editor.getShapePageBounds(id))))
						offset = editor.getCameraOptions().isLocked
							? {
									// same as the adjacent note margin
									x: editor.options.adjacentShapeMargin,
									y: editor.options.adjacentShapeMargin,
								}
							: {
									x: commonBounds.width + editor.options.adjacentShapeMargin,
									y: 0,
								}
					}

					editor.markHistoryStoppingPoint('duplicate shapes')
					editor.duplicateShapes(ids, offset)

					if (instanceState.duplicateProps) {
						// If we are using duplicate props then we update the shape ids to the
						// ids of the newly created shapes to keep the duplication going
						editor.updateInstanceState({
							duplicateProps: {
								...instanceState.duplicateProps,
								shapeIds: editor.getSelectedShapeIds(),
							},
						})
					}
				},
			},
			{
				id: 'ungroup',
				isEnabled: (editor) => editor.isIn('select') && isUngroupAllowed(editor),
				label: messages.actionUngroup.id,
				kbd: 'cmd+shift+g,ctrl+shift+g',
				icon: 'ungroup',
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect: ungroupSelectedShapes,
			},
			{
				id: 'group',
				isEnabled: (editor) => editor.isIn('select') && isGroupAllowed(editor),
				label: messages.actionGroup.id,
				icon: 'group',
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect: groupSelectedShapes,
			},
			{
				id: 'toggle-group',
				isEnabled: (editor) => editor.isIn('select') && getGroupToggleAction(editor) !== null,
				label: messages.actionGroup.id,
				kbd: 'cmd+g,ctrl+g',
				icon: 'group',
				readonlyOk: false,
				commandPalette: false,
				onSelect(source) {
					const action = getGroupToggleAction(editor)
					if (action) return finalActions.current?.[action].onSelect(source)
				},
			},
			...pluginAction('frame-selection'),
			{
				id: 'remove-frame',
				isEnabled: (editor) => editor.isIn('select') && areAllSelectedFrameLike(editor),
				label: messages.actionRemoveFrame.id,
				kbd: 'cmd+alt+shift+g,ctrl+alt+shift+g',
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect: removeSelectedFrames,
			},
			{
				id: 'toggle-frame',
				isEnabled: (editor) => editor.isIn('select') && getFrameToggleAction(editor) !== null,
				label: 'action.frame-selection',
				kbd: 'cmd+alt+g,ctrl+alt+g',
				readonlyOk: false,
				commandPalette: false,
				onSelect(source) {
					const action = getFrameToggleAction(editor)
					if (action) return finalActions.current?.[action].onSelect(source)
				},
			},
			{
				id: 'fit-frame-to-content',
				isEnabled: (editor) => editor.isIn('select') && canFitFrameToContent(editor),
				label: messages.actionFitFrameToContent.id,
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					trackEvent('fit-frame-to-content', { source })
					const onlySelectedShape = editor.getOnlySelectedShape()
					if (onlySelectedShape && editor.isShapeFrameLike(onlySelectedShape)) {
						editor.markHistoryStoppingPoint('fit-frame-to-content')
						fitFrameToContent(editor, onlySelectedShape.id)
					}
				},
			},
			{
				id: 'align-left',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: messages.actionAlignLeft.id,
				kbd: 'alt+A',
				icon: 'align-left',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('align-shapes', { operation: 'left', source })
					updateSelectedShapes('align left', (ids) => editor.alignShapes(ids, 'left'))
				},
			},
			{
				id: 'align-center-horizontal',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: {
					default: messages.actionAlignCenterHorizontal.id,
					['context-menu']: messages.actionAlignCenterHorizontalShort.id,
				},
				kbd: 'alt+H',
				icon: 'align-center-horizontal',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('align-shapes', { operation: 'center-horizontal', source })
					updateSelectedShapes('align center horizontal', (ids) =>
						editor.alignShapes(ids, 'center-horizontal')
					)
				},
			},
			{
				id: 'align-right',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: messages.actionAlignRight.id,
				kbd: 'alt+D',
				icon: 'align-right',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('align-shapes', { operation: 'right', source })
					updateSelectedShapes('align right', (ids) => editor.alignShapes(ids, 'right'))
				},
			},
			{
				id: 'align-center-vertical',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: {
					default: messages.actionAlignCenterVertical.id,
					['context-menu']: messages.actionAlignCenterVerticalShort.id,
				},
				kbd: 'alt+V',
				icon: 'align-center-vertical',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('align-shapes', { operation: 'center-vertical', source })
					updateSelectedShapes('align center vertical', (ids) =>
						editor.alignShapes(ids, 'center-vertical')
					)
				},
			},
			{
				id: 'align-top',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: messages.actionAlignTop.id,
				icon: 'align-top',
				kbd: 'alt+W',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('align-shapes', { operation: 'top', source })
					updateSelectedShapes('align top', (ids) => editor.alignShapes(ids, 'top'))
				},
			},
			{
				id: 'align-bottom',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: messages.actionAlignBottom.id,
				icon: 'align-bottom',
				kbd: 'alt+S',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('align-shapes', { operation: 'bottom', source })
					updateSelectedShapes('align bottom', (ids) => editor.alignShapes(ids, 'bottom'))
				},
			},
			{
				id: 'distribute-horizontal',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 3),
				label: {
					default: messages.actionDistributeHorizontal.id,
					['context-menu']: messages.actionDistributeHorizontalShort.id,
				},
				icon: 'distribute-horizontal',
				kbd: 'alt+shift+h',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('distribute-shapes', { operation: 'horizontal', source })
					updateSelectedShapes('distribute horizontal', (ids) =>
						editor.distributeShapes(ids, 'horizontal')
					)
				},
			},
			{
				id: 'distribute-vertical',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 3),
				label: {
					default: messages.actionDistributeVertical.id,
					['context-menu']: messages.actionDistributeVerticalShort.id,
				},
				icon: 'distribute-vertical',
				kbd: 'alt+shift+V',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('distribute-shapes', { operation: 'vertical', source })
					updateSelectedShapes('distribute vertical', (ids) =>
						editor.distributeShapes(ids, 'vertical')
					)
				},
			},
			{
				id: 'stretch-horizontal',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: {
					default: messages.actionStretchHorizontal.id,
					['context-menu']: messages.actionStretchHorizontalShort.id,
				},
				icon: 'stretch-horizontal',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('stretch-shapes', { operation: 'horizontal', source })
					updateSelectedShapes('stretch horizontal', (ids) =>
						editor.stretchShapes(ids, 'horizontal')
					)
				},
			},
			{
				id: 'stretch-vertical',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: {
					default: messages.actionStretchVertical.id,
					['context-menu']: messages.actionStretchVerticalShort.id,
				},
				icon: 'stretch-vertical',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('stretch-shapes', { operation: 'vertical', source })
					updateSelectedShapes('stretch vertical', (ids) => editor.stretchShapes(ids, 'vertical'))
				},
			},
			{
				id: 'flip-horizontal',
				isEnabled: canFlipSelection,
				label: {
					default: messages.actionFlipHorizontal.id,
					['context-menu']: messages.actionFlipHorizontalShort.id,
				},
				kbd: 'shift+h',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('flip-shapes', { operation: 'horizontal', source })
					updateSelectedShapes('flip horizontal', (ids) => editor.flipShapes(ids, 'horizontal'))
				},
			},
			{
				id: 'flip-vertical',
				isEnabled: canFlipSelection,
				label: {
					default: messages.actionFlipVertical.id,
					['context-menu']: messages.actionFlipVerticalShort.id,
				},
				kbd: 'shift+v',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('flip-shapes', { operation: 'vertical', source })
					updateSelectedShapes('flip vertical', (ids) => editor.flipShapes(ids, 'vertical'))
				},
			},
			{
				id: 'pack',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 2),
				label: messages.actionPack.id,
				icon: 'pack',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('pack-shapes', { source })
					updateSelectedShapes('pack', (ids) =>
						editor.packShapes(ids, editor.options.adjacentShapeMargin)
					)
				},
			},
			{
				id: 'stack-vertical',
				isEnabled: (editor) => editor.isIn('select') && hasThreeStackableShapes(editor),
				label: {
					default: messages.actionStackVertical.id,
					['context-menu']: messages.actionStackVerticalShort.id,
				},
				icon: 'stack-vertical',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('stack-shapes', { operation: 'vertical', source })
					updateSelectedShapes('stack-vertical', (ids) =>
						editor.stackShapes(ids, 'vertical', editor.options.adjacentShapeMargin)
					)
				},
			},
			{
				id: 'stack-horizontal',
				isEnabled: (editor) => editor.isIn('select') && hasThreeStackableShapes(editor),
				label: {
					default: messages.actionStackHorizontal.id,
					['context-menu']: messages.actionStackHorizontalShort.id,
				},
				icon: 'stack-horizontal',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('stack-shapes', { operation: 'horizontal', source })
					updateSelectedShapes('stack-horizontal', (ids) =>
						editor.stackShapes(ids, 'horizontal', editor.options.adjacentShapeMargin)
					)
				},
			},
			{
				id: 'bring-to-front',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.actionBringToFront.id,
				kbd: ']',
				icon: 'bring-to-front',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('reorder-shapes', { operation: 'toFront', source })
					editor.markHistoryStoppingPoint('bring to front')
					editor.bringToFront(editor.getSelectedShapeIds())
				},
			},
			{
				id: 'bring-forward',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.actionBringForward.id,
				icon: 'bring-forward',
				kbd: 'alt+]',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('reorder-shapes', { operation: 'forward', source })
					editor.markHistoryStoppingPoint('bring forward')
					editor.bringForward(editor.getSelectedShapeIds())
				},
			},
			{
				id: 'send-backward',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.actionSendBackward.id,
				icon: 'send-backward',
				kbd: 'alt+[',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('reorder-shapes', { operation: 'backward', source })
					editor.markHistoryStoppingPoint('send backward')
					editor.sendBackward(editor.getSelectedShapeIds())
				},
			},
			{
				id: 'send-to-back',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.actionSendToBack.id,
				icon: 'send-to-back',
				kbd: '[',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					trackEvent('reorder-shapes', { operation: 'toBack', source })
					editor.markHistoryStoppingPoint('send to back')
					editor.sendToBack(editor.getSelectedShapeIds())
				},
			},
			{
				id: 'cut',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.actionCut.id,
				kbd: 'cmd+x,ctrl+x',
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					helpers.cut(source)
				},
			},
			{
				id: 'copy',
				isEnabled: canApplySelection,
				label: messages.actionCopy.id,
				kbd: 'cmd+c,ctrl+c',
				readonlyOk: true,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					helpers.copy(source)
				},
			},
			{
				id: 'paste',
				isAvailable: canReadClipboard,
				label: messages.actionPaste.id,
				kbd: 'cmd+v,ctrl+v',
				readonlyOk: false,
				commandPalette: { group: 'edit' },
				onSelect(source) {
					// Resolve the point before the clipboard read: the menu closes, and clears
					// its point, before the read settles.
					const point =
						source === 'context-menu'
							? (rContextMenuPagePoint.current ?? editor.inputs.getCurrentPagePoint())
							: undefined
					readClipboard(
						() => navigator.clipboard?.read(),
						(clipboardItems) => helpers.paste(clipboardItems, source, point)
					)
				},
			},
			{
				// Cmd+Option+V: paste at cursor (or center if paste-at-cursor pref is on)
				id: 'paste-at-cursor',
				label: messages.actionPaste.id,
				kbd: '$?v',
				readonlyOk: false,
				commandPalette: false,
				onSelect(source) {
					const pasteAtCursor = !editor.user.getIsPasteAtCursorMode()
					const point = pasteAtCursor ? editor.inputs.getCurrentPagePoint() : undefined
					readClipboard(
						() => navigator.clipboard?.read(),
						(clipboardItems) => helpers.paste(clipboardItems, source, point)
					)
				},
			},
			{
				// Cmd+Shift+Option+V: paste plain text at cursor (or center if pref is on)
				id: 'paste-plain-text-at-cursor',
				label: messages.actionPaste.id,
				kbd: '$!?v',
				readonlyOk: false,
				commandPalette: false,
				onSelect() {
					const pasteAtCursor = !editor.user.getIsPasteAtCursorMode()
					const point = pasteAtCursor
						? editor.inputs.getCurrentPagePoint()
						: editor.getViewportPageBounds().center
					readClipboard(
						() => navigator.clipboard?.readText(),
						(text) => {
							if (text?.trim()) {
								editor.markHistoryStoppingPoint('paste')
								defaultHandleExternalTextContent(editor, { text, point })
							}
						}
					)
				},
			},
			...commandAction('select-all', {
				label: messages.actionSelectAll.id,
				commandPalette: { group: 'edit' },
			}),
			{
				id: 'select-none',
				isEnabled: canApplySelection,
				label: messages.actionSelectNone.id,
				readonlyOk: true,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					trackEvent('select-none-shapes', { source })
					editor.markHistoryStoppingPoint('select none')
					editor.selectNone()
				},
			},
			{
				id: 'delete',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.actionDelete.id,
				kbd: '⌫,del',
				icon: 'trash',
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					trackEvent('delete-shapes', { source })
					editor.markHistoryStoppingPoint('delete')
					editor.deleteShapes(editor.getSelectedShapeIds())
				},
			},
			{
				id: 'rotate-cw',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.actionRotateCw.id,
				icon: 'rotate-cw',
				kbd: 'shift+.,shift+alt+.',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					const isFine = editor.inputs.getAltKey()
					trackEvent('rotate-cw', { source, fine: isFine })
					updateSelectedShapes('rotate-cw', (ids) => {
						const rotation = HALF_PI / (isFine ? 96 : 6)
						const offset = editor.getSelectionRotation() % rotation
						const dontUseOffset = approximately(offset, 0) || approximately(offset, rotation)
						editor.rotateShapesBy(ids, rotation - (dontUseOffset ? 0 : offset))
					})
				},
			},
			{
				id: 'rotate-ccw',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.actionRotateCcw.id,
				icon: 'rotate-ccw',
				// omg double comma
				kbd: 'shift+,,shift+alt+,',
				readonlyOk: false,
				commandPalette: { group: 'arrange' },
				onSelect(source) {
					const isFine = editor.inputs.getAltKey()
					trackEvent('rotate-ccw', { source, fine: isFine })
					updateSelectedShapes('rotate-ccw', (ids) => {
						const rotation = HALF_PI / (isFine ? 96 : 6)
						const offset = editor.getSelectionRotation() % rotation
						const offsetCloseToZero = approximately(offset, 0)
						editor.rotateShapesBy(ids, offsetCloseToZero ? -rotation : -offset)
					})
				},
			},
			...commandAction('zoom-in', {
				label: messages.actionZoomIn.id,
				commandPalette: { group: 'view' },
			}),
			{
				id: 'zoom-in-on-cursor',
				label: messages.actionZoomIn.id,
				kbd: 'shift+cmd+=,shift+ctrl+=,shift+=',
				readonlyOk: true,
				commandPalette: false,
				onSelect(source) {
					trackEvent('zoom-in', { source, towardsCursor: true })
					editor.zoomIn(editor.inputs.getCurrentScreenPoint(), {
						animation: { duration: editor.options.animationMediumMs },
					})
				},
			},
			...commandAction('zoom-out', {
				label: messages.actionZoomOut.id,
				commandPalette: { group: 'view' },
			}),
			{
				id: 'zoom-out-on-cursor',
				label: messages.actionZoomOut.id,
				kbd: 'shift+cmd+-,shift+ctrl+-,shift+-',
				readonlyOk: true,
				commandPalette: false,
				onSelect(source) {
					trackEvent('zoom-out', { source, towardsCursor: true })
					editor.zoomOut(editor.inputs.getCurrentScreenPoint(), {
						animation: { duration: editor.options.animationMediumMs },
					})
				},
			},
			...commandAction('zoom-to-100', {
				label: messages.actionZoomTo100.id,
				icon: 'reset-zoom',
				commandPalette: { group: 'view' },
			}),
			...commandAction('zoom-to-fit', {
				label: messages.actionZoomToFit.id,
				commandPalette: { group: 'view' },
			}),
			{
				id: 'zoom-to-selection',
				isEnabled: canApplySelection,
				label: messages.actionZoomToSelection.id,
				kbd: 'shift+2',
				readonlyOk: true,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					trackEvent('zoom-to-selection', { source })
					editor.zoomToSelection({ animation: { duration: editor.options.animationMediumMs } })
				},
			},
			{
				id: 'toggle-snap-mode',
				isChecked: (editor) => editor.user.getIsSnapMode(),
				label: {
					default: messages.actionToggleSnapMode.id,
					menu: messages.actionToggleSnapModeMenu.id,
				},
				readonlyOk: false,
				commandPalette: { group: 'preferences' },
				onSelect(source) {
					trackEvent('toggle-snap-mode', { source })
					editor.user.updateUserPreferences({ isSnapMode: !editor.user.getIsSnapMode() })
				},
				checkbox: true,
			},
			{
				id: 'toggle-dark-mode',
				isChecked: (editor) => editor.user.getIsDarkMode(),
				label: {
					default: messages.actionToggleDarkMode.id,
					menu: messages.actionToggleDarkModeMenu.id,
				},
				kbd: 'cmd+/,ctrl+/',
				readonlyOk: true,
				commandPalette: false,
				onSelect(source) {
					const value = editor.user.getIsDarkMode() ? 'light' : 'dark'
					trackEvent('color-scheme', { source, value })
					editor.user.updateUserPreferences({
						colorScheme: value,
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-wrap-mode',
				isChecked: (editor) => editor.user.getIsWrapMode(),
				label: {
					default: messages.actionToggleWrapMode.id,
					menu: messages.actionToggleWrapModeMenu.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'preferences' },
				onSelect(source) {
					trackEvent('toggle-wrap-mode', { source })
					editor.user.updateUserPreferences({
						isWrapMode: !editor.user.getIsWrapMode(),
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-dynamic-size-mode',
				isChecked: (editor) => editor.user.getIsDynamicResizeMode(),
				label: {
					default: messages.actionToggleDynamicSizeMode.id,
					menu: messages.actionToggleDynamicSizeModeMenu.id,
				},
				readonlyOk: false,
				commandPalette: { group: 'preferences' },
				onSelect(source) {
					trackEvent('toggle-dynamic-size-mode', { source })
					editor.user.updateUserPreferences({
						isDynamicSizeMode: !editor.user.getIsDynamicResizeMode(),
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-paste-at-cursor',
				isChecked: (editor) => editor.user.getIsPasteAtCursorMode(),
				label: {
					default: messages.actionTogglePasteAtCursor.id,
					menu: messages.actionTogglePasteAtCursorMenu.id,
				},
				readonlyOk: false,
				commandPalette: { group: 'preferences' },
				onSelect(source) {
					trackEvent('toggle-paste-at-cursor', { source })
					editor.user.updateUserPreferences({
						isPasteAtCursorMode: !editor.user.getIsPasteAtCursorMode(),
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-reduce-motion',
				isChecked: (editor) => editor.user.getAnimationSpeed() === 0,
				label: {
					default: messages.actionToggleReduceMotion.id,
					menu: messages.actionToggleReduceMotionMenu.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'accessibility' },
				onSelect(source) {
					trackEvent('toggle-reduce-motion', { source })
					editor.user.updateUserPreferences({
						animationSpeed: editor.user.getAnimationSpeed() === 0 ? 1 : 0,
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-keyboard-shortcuts',
				isChecked: (editor) => editor.user.getAreKeyboardShortcutsEnabled(),
				label: {
					default: messages.actionToggleKeyboardShortcuts.id,
					menu: messages.actionToggleKeyboardShortcutsMenu.id,
				},
				readonlyOk: true,
				// Turning shortcuts off from the palette would also turn off its own Cmd+K.
				commandPalette: false,
				onSelect(source) {
					trackEvent('toggle-keyboard-shortcuts', { source })
					editor.user.updateUserPreferences({
						areKeyboardShortcutsEnabled: !editor.user.getAreKeyboardShortcutsEnabled(),
					})
				},
				checkbox: true,
			},
			{
				id: 'enhanced-a11y-mode',
				isChecked: (editor) => editor.user.getEnhancedA11yMode(),
				label: {
					default: messages.actionEnhancedA11yMode.id,
					menu: messages.actionEnhancedA11yModeMenu.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'accessibility' },
				onSelect(source) {
					trackEvent('enhanced-a11y-mode', { source })
					editor.user.updateUserPreferences({
						enhancedA11yMode: !editor.user.getEnhancedA11yMode(),
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-edge-scrolling',
				isChecked: (editor) => editor.user.getEdgeScrollSpeed() !== 0,
				label: {
					default: messages.actionToggleEdgeScrolling.id,
					menu: messages.actionToggleEdgeScrollingMenu.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'preferences' },
				onSelect(source) {
					trackEvent('toggle-edge-scrolling', { source })
					editor.user.updateUserPreferences({
						edgeScrollSpeed: editor.user.getEdgeScrollSpeed() === 0 ? 1 : 0,
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-invert-zoom',
				isEnabled: (editor) => editor.user.getUserPreferences().inputMode === 'mouse',
				isChecked: (editor) => editor.user.getIsZoomDirectionInverted(),
				label: {
					default: messages.actionToggleInvertZoom.id,
					menu: messages.actionToggleInvertZoomMenu.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'preferences' },
				onSelect(source) {
					trackEvent('toggle-invert-zoom', { source })
					editor.user.updateUserPreferences({
						isZoomDirectionInverted: !editor.user.getIsZoomDirectionInverted(),
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-transparent',
				isChecked: (editor) => !editor.getInstanceState().exportBackground,
				label: {
					default: messages.actionToggleTransparent.id,
					menu: messages.actionToggleTransparentMenu.id,
					['context-menu']: messages.actionToggleTransparentContextMenu.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'export' },
				onSelect(source) {
					trackEvent('toggle-transparent', { source })
					editor.updateInstanceState({
						exportBackground: !editor.getInstanceState().exportBackground,
					})
				},
				checkbox: true,
			},
			{
				id: 'toggle-tool-lock',
				isChecked: (editor) => editor.getInstanceState().isToolLocked,
				label: {
					default: messages.actionToggleToolLock.id,
					menu: messages.actionToggleToolLockMenu.id,
				},
				kbd: 'q',
				readonlyOk: false,
				commandPalette: { group: 'preferences' },
				onSelect(source) {
					trackEvent('toggle-tool-lock', { source })
					editor.updateInstanceState({ isToolLocked: !editor.getInstanceState().isToolLocked })
				},
				checkbox: true,
			},
			{
				id: 'unlock-all',
				isEnabled: hasLockedShapesOnPage,
				label: messages.actionUnlockAll.id,
				readonlyOk: false,
				commandPalette: { group: 'edit' },
				onSelect(source) {
					trackEvent('unlock-all', { source })
					const updates = [] as TLShapePartial[]
					for (const shape of editor.getCurrentPageShapes()) {
						if (shape.isLocked) {
							updates.push({ id: shape.id, type: shape.type, isLocked: false })
						}
					}
					if (updates.length > 0) {
						editor.markHistoryStoppingPoint('unlock all')
						editor.updateShapes(updates)
					}
				},
			},
			{
				id: 'toggle-focus-mode',
				isChecked: (editor) => editor.getInstanceState().isFocusMode,
				label: {
					default: messages.actionToggleFocusMode.id,
					menu: messages.actionToggleFocusModeMenu.id,
				},
				readonlyOk: true,
				kbd: 'cmd+.,ctrl+.',
				checkbox: true,
				commandPalette: { group: 'view' },
				onSelect(source) {
					// this needs to be deferred because it causes the menu
					// UI to unmount which puts us in a dodgy state
					editor.timers.requestAnimationFrame(() => {
						editor.run(() => {
							trackEvent('toggle-focus-mode', { source })
							helpers.clearDialogs()
							helpers.clearToasts()
							editor.updateInstanceState({ isFocusMode: !editor.getInstanceState().isFocusMode })
						})
					})
				},
			},
			{
				id: 'toggle-minimap',
				label: messages.actionToggleMinimap.id,
				// Mirrors where TldrawUi and DefaultNavigationPanel actually render the minimap.
				isAvailable: (editor) =>
					!!components.Minimap &&
					!!components.NavigationPanel &&
					!editor.getInstanceState().isFocusMode &&
					breakpointAtom.get() >= PORTRAIT_BREAKPOINT.TABLET,
				isChecked: () => !isMinimapCollapsed(),
				readonlyOk: true,
				commandPalette: { group: 'view' },
				onSelect(source) {
					trackEvent('toggle-minimap', { source })
					toggleMinimap()
				},
				checkbox: true,
			},
			{
				id: 'toggle-grid',
				isChecked: (editor) => editor.getInstanceState().isGridMode,
				label: {
					default: messages.actionToggleGrid.id,
					menu: messages.actionToggleGridMenu.id,
				},
				readonlyOk: true,
				kbd: "cmd+',ctrl+'",
				commandPalette: { group: 'view' },
				onSelect(source) {
					trackEvent('toggle-grid-mode', { source })
					editor.updateInstanceState({ isGridMode: !editor.getInstanceState().isGridMode })
				},
				checkbox: true,
			},
			{
				id: 'toggle-debug-mode',
				isChecked: (editor) => editor.getInstanceState().isDebugMode,
				label: {
					default: messages.actionToggleDebugMode.id,
					menu: messages.actionToggleDebugModeMenu.id,
				},
				readonlyOk: true,
				commandPalette: { group: 'preferences' },
				onSelect(source) {
					trackEvent('toggle-debug-mode', { source })
					editor.updateInstanceState({
						isDebugMode: !editor.getInstanceState().isDebugMode,
					})
				},
				checkbox: true,
			},
			{
				id: 'print',
				isEnabled: hasShapesOnPage,
				label: messages.actionPrint.id,
				kbd: 'cmd+p,ctrl+p',
				readonlyOk: true,
				commandPalette: { group: 'export' },
				onSelect(source) {
					trackEvent('print', { source })
					helpers.printSelectionOrPages()
				},
			},
			{
				id: 'exit-pen-mode',
				isAvailable: (editor) => editor.getInstanceState().isPenMode,
				label: messages.actionExitPenMode.id,
				icon: 'cross-2',
				readonlyOk: true,
				commandPalette: { group: 'help' },
				onSelect(source) {
					trackEvent('exit-pen-mode', { source })
					editor.updateInstanceState({ isPenMode: false })
				},
			},
			{
				id: 'stop-following',
				isAvailable: (editor) => !!editor.getInstanceState().followingUserId,
				label: messages.actionStopFollowing.id,
				icon: 'cross-2',
				readonlyOk: true,
				commandPalette: { group: 'help' },
				onSelect(source) {
					trackEvent('stop-following', { source })
					editor.stopFollowingUser()
				},
			},
			{
				id: 'back-to-content',
				isAvailable: isContentOffscreen,
				label: messages.actionBackToContent.id,
				icon: 'arrow-left',
				readonlyOk: true,
				commandPalette: { group: 'view' },
				onSelect(source) {
					trackEvent('zoom-to-content', { source })
					const bounds = editor.getSelectionPageBounds() ?? editor.getCurrentPageBounds()
					if (!bounds) return
					editor.zoomToBounds(bounds, {
						targetZoom: Math.min(1, editor.getZoomLevel()),
						animation: { duration: 220 },
					})
				},
			},
			{
				id: 'toggle-lock',
				isEnabled: canApplySelection,
				label: messages.actionToggleLock.id,
				kbd: 'shift+l',
				readonlyOk: false,
				commandPalette: { group: 'selection' },
				onSelect(source) {
					editor.markHistoryStoppingPoint('locking')
					trackEvent('toggle-lock', { source })
					editor.toggleLock(editor.getSelectedShapeIds())
				},
			},
			{
				id: 'move-to-new-page',
				isEnabled: (editor) =>
					hasUnlockedSelection(editor, 1) && editor.getPages().length < editor.options.maxPages,
				label: messages.contextPagesNewPage.id,
				readonlyOk: false,
				commandPalette: false,
				onSelect(source) {
					const newPageId = PageRecordType.createId()
					const ids = editor.getSelectedShapeIds()
					editor.run(() => {
						editor.markHistoryStoppingPoint('move_shapes_to_page')
						editor.createPage({
							name: helpers.msg(messages.pageMenuNewPageInitialName),
							id: newPageId,
						})
						editor.moveShapesToPage(ids, newPageId)
					})
					trackEvent('move-to-new-page', { source })
				},
			},
			{
				id: 'select-white-color',
				label: messages.colorStyleWhite.id,
				kbd: 'alt+t',
				readonlyOk: false,
				commandPalette: false,
				onSelect(source) {
					setStyleShortcut(DefaultColorStyle, 'white', 'change-color', source)
				},
			},
			{
				id: 'select-fill-fill',
				label: messages.fillStyleFill.id,
				kbd: 'alt+f',
				readonlyOk: false,
				commandPalette: false,
				onSelect(source) {
					setStyleShortcut(DefaultFillStyle, 'fill', 'change-fill', source)
				},
			},
			{
				id: 'select-fill-lined-fill',
				label: messages.fillStyleLinedFill.id,
				kbd: 'alt+shift+f',
				readonlyOk: false,
				commandPalette: false,
				onSelect(source) {
					setStyleShortcut(DefaultFillStyle, 'lined-fill', 'change-fill', source)
				},
			},
			...pluginAction('flatten-to-image'),
			...pluginAction('select-geo-tool'),
			{
				id: 'change-page-prev',
				kbd: 'alt+left,alt+up',
				readonlyOk: true,
				commandPalette: false,
				onSelect: async (source) => {
					// will select whatever the most recent geo tool was
					const pages = editor.getPages()
					const currentPageIndex = pages.findIndex((page) => page.id === editor.getCurrentPageId())
					if (currentPageIndex < 1) return
					trackEvent('change-page', { source, direction: 'prev' })
					editor.markHistoryStoppingPoint('change-page')
					editor.setCurrentPage(pages[currentPageIndex - 1].id)
				},
			},
			{
				id: 'change-page-next',
				kbd: 'alt+right,alt+down',
				readonlyOk: true,
				commandPalette: false,
				onSelect: async (source) => {
					// will select whatever the most recent geo tool was
					const pages = editor.getPages()
					const currentPageIndex = pages.findIndex((page) => page.id === editor.getCurrentPageId())

					// If we're on the last page...
					if (currentPageIndex === -1 || currentPageIndex >= pages.length - 1) {
						// if the current page is blank or if we're in readonly mode, do nothing
						if (editor.getCurrentPageShapes().length <= 0 || editor.getIsReadonly()) {
							return
						}
						// Otherwise, create a new page
						trackEvent('new-page', { source })
						editor.run(() => {
							editor.markHistoryStoppingPoint('creating page')
							const newPageId = PageRecordType.createId()
							editor.createPage({
								name: helpers.msg(messages.pageMenuNewPageInitialName),
								id: newPageId,
							})
							editor.setCurrentPage(newPageId)
						})
						return
					}

					editor.markHistoryStoppingPoint('change-page')
					editor.setCurrentPage(pages[currentPageIndex + 1].id)
					trackEvent('change-page', { source, direction: 'next' })
				},
			},
			{
				id: 'adjust-shape-styles',
				isEnabled: canApplySelection,
				label: messages.a11yAdjustShapeStyles.id,
				kbd: 'cmd+Enter,ctrl+Enter',
				isRequiredA11yAction: true,
				readonlyOk: false,
				commandPalette: false,
				onSelect: async (source) => {
					const onlySelectedShape = editor.getOnlySelectedShape()
					if (
						onlySelectedShape &&
						(editor.isShapeOfType(onlySelectedShape, 'image') ||
							editor.isShapeOfType(onlySelectedShape, 'video'))
					) {
						const firstToolbarButton = editor
							.getContainer()
							.querySelector('.tlui-contextual-toolbar button:first-child') as HTMLElement | null
						firstToolbarButton?.focus()
						return
					}

					const firstButton = editor
						.getContainer()
						.querySelector('.tlui-style-panel button') as HTMLElement | null
					firstButton?.focus()
					trackEvent('adjust-shape-styles', { source })
				},
			},
			{
				id: 'a11y-open-context-menu',
				isEnabled: canApplySelection,
				kbd: 'cmd+shift+Enter,ctrl+shift+Enter',
				isRequiredA11yAction: true,
				readonlyOk: true,
				commandPalette: false,
				onSelect: async (source) => {
					// For multiple shapes or a single shape, get the selection bounds
					const selectionBounds = editor.getSelectionPageBounds()
					if (!selectionBounds) return

					// Convert page coordinates to screen coordinates
					const screenPoint = editor.pageToScreen(selectionBounds.center)

					// Dispatch a contextmenu event directly at the center of the selection
					editor
						.getContainer()
						.querySelector('.tl-canvas')
						?.dispatchEvent(
							new PointerEvent('contextmenu', {
								clientX: screenPoint.x,
								clientY: screenPoint.y,
								bubbles: true,
							})
						)

					trackEvent('open-context-menu', { source })
				},
			},
			{
				id: 'enlarge-shapes',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.a11yEnlargeShape.id,
				kbd: 'cmd+alt+shift+=,ctrl+alt+shift+=',
				readonlyOk: false,
				commandPalette: false,
				onSelect: async (source) => {
					scaleShapes(1.1)
					trackEvent('enlarge-shapes', { source })
				},
			},
			{
				id: 'shrink-shapes',
				isEnabled: (editor) => canApplyToUnlockedSelection(editor, 1),
				label: messages.a11yShrinkShape.id,
				kbd: 'cmd+alt+shift+-,ctrl+alt+shift+-',
				readonlyOk: false,
				commandPalette: false,
				onSelect: async (source) => {
					scaleShapes(1 / 1.1)
					trackEvent('shrink-shapes', { source })
				},
			},
			{
				id: 'a11y-repeat-shape-announce',
				kbd: 'alt+r',
				label: messages.a11yRepeatShape.id,
				isRequiredA11yAction: true,
				readonlyOk: true,
				commandPalette: false,
				onSelect: async (source) => {
					const selectedShapeIds = editor.getSelectedShapeIds()
					if (!selectedShapeIds.length) return
					const a11yLive = generateShapeAnnouncementMessage({
						editor,
						selectedShapeIds,
						msg,
					})

					if (a11yLive) {
						a11y.announce({ msg: '' })
						editor.timers.requestAnimationFrame(() => {
							a11y.announce({ msg: a11yLive })
						})
						trackEvent('a11y-repeat-shape-announce', { source })
					}
				},
			},
			...pluginAction('crop-image'),
			...pluginAction('image-replace'),
			...pluginAction('video-replace'),
			{
				id: 'download-original',
				isEnabled: hasDownloadableMediaSelected,
				label: messages.actionDownloadOriginal.id,
				readonlyOk: true,
				commandPalette: { group: 'selection' },
				onSelect: async (source) => {
					const selectedShapes = editor.getSelectedShapes()
					if (selectedShapes.length === 0) return

					const mediaShapes = selectedShapes.filter((s): s is TLImageShape | TLVideoShape =>
						supportsDownloadingOriginal(s, editor)
					)

					if (mediaShapes.length === 0) return

					for (const mediaShape of mediaShapes) {
						const asset = editor.getAsset(mediaShape.props.assetId!)
						if (!asset || !asset.props.src) continue

						const url = await editor.resolveAssetUrl(asset.id, { shouldResolveToOriginal: true })
						if (!url) continue

						const name =
							(asset.type === 'video' || asset.type === 'image') &&
							!asset.props.src.startsWith('asset:')
								? asset.props.name
								: 'download'

						try {
							const resp = await fetch(url)
							if (!resp.ok) throw new Error(`Failed to fetch asset: ${resp.status}`)
							const blob = await resp.blob()
							downloadFile(
								new File([blob], name, { type: blob.type }),
								editor.getContainerDocument()
							)
						} catch {
							// Fallback: open in new tab (e.g. if CORS blocked)
							openWindow(url, '_blank')
						}
					}

					trackEvent('download-original', { source })
				},
			},
			{
				id: 'copy-hovered-styles',
				label: messages.actionCopyHoveredStyles.id,
				kbd: 'shift+q',
				readonlyOk: false,
				commandPalette: false,
				async onSelect(source) {
					const shape = editor.getShapeAtPoint(editor.inputs.getCurrentPagePoint(), {
						hitInside: false,
						hitLabels: false,
						hitLocked: editor.options.selectLockedShapes,
						margin: editor.getHitTestMargin(),
					})

					const path = editor.getPath()
					if (!shape || !path.endsWith('.idle')) return

					// Setting styles for the next shape is instance state, not document state, so it
					// isn't undoable and doesn't need a history stopping point.
					editor.run(() => {
						for (const style of editor.styleProps[shape.type].keys()) {
							const value = editor.getShapeStyleIfExists(shape, style)
							if (value === undefined || style === GeoShapeGeoStyle) continue
							editor.setStyleForNextShapes(style, value)
						}
					})

					trackEvent('copy-hovered-styles', { source })
				},
			},
		]

		if (showCollaborationUi) {
			actionItems.push({
				id: 'open-cursor-chat',
				isAvailable: (editor) => !editor.getInstanceState().isCoarsePointer,
				label: messages.actionOpenCursorChat.id,
				readonlyOk: true,
				kbd: '/',
				commandPalette: { group: 'help' },
				onSelect(source) {
					trackEvent('open-cursor-chat', { source })

					// wait a frame before opening as otherwise the open context menu will close it
					editor.timers.requestAnimationFrame(() => {
						editor.updateInstanceState({ isChatting: true })
					})
				},
			})
		}

		// Without a palette to render, the shortcut would open nothing.
		if (components.CommandPalette) {
			actionItems.push({
				id: 'open-command-palette',
				label: messages.actionOpenCommandPalette.id,
				kbd: 'cmd+k,ctrl+k',
				readonlyOk: true,
				commandPalette: false,
				onSelect(source) {
					// The palette stays open while the canvas has focus, so the shortcut also closes it.
					if (commandPaletteOpen.get(editor)) {
						commandPaletteOpen.set(editor, false)
						return
					}
					trackEvent('open-command-palette', { source })
					editor.complete()
					commandPaletteOpen.set(editor, true)
				},
			})
		}

		actionItems.push(...(contributed.values() as Iterable<DefaultActionItem>))

		const actions = makeActions(actionItems)
		const overriddenActions = overrides ? overrides(editor, actions, helpers) : actions
		finalActions.current = gateActions(editor, overriddenActions)
		return finalActions.current
	}, [
		helpers,
		_editor,
		trackEvent,
		overrides,
		defaultDocumentName,
		showCollaborationUi,
		msg,
		a11y,
		components,
		breakpointAtom,
		contributions,
		commands,
		commandEntries,
	])

	return (
		<ContextMenuPagePointContext.Provider value={rContextMenuPagePoint}>
			<ActionsContext.Provider value={asActions(actions)}>{children}</ActionsContext.Provider>
		</ContextMenuPagePointContext.Provider>
	)
}

/** @public */
export function useActions() {
	const ctx = React.useContext(ActionsContext)

	if (!ctx) {
		throw new Error('useTools must be used within a ToolProvider')
	}

	return ctx
}

function asActions<T extends Record<string, TLUiActionItem>>(actions: T) {
	return actions as Record<keyof typeof actions, TLUiActionItem>
}

/** @public */
export function unwrapLabel(label?: TLUiActionItem['label'], menuType?: string) {
	return label
		? typeof label === 'string'
			? label
			: menuType
				? (label[menuType] ?? label['default'])
				: undefined
		: undefined
}
