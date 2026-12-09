import { captureException } from '@sentry/react'
import { CommentTool, commentToolOverrides } from '@tldraw/commenting'
import { canEditFile } from '@tldraw/dotcom-shared'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
	commentPermissions,
	computed,
	createDebugValue,
	createSessionStateSnapshotSignal,
	createTLCurrentUser,
	debugFlags,
	DefaultContextMenu,
	DefaultContextMenuContent,
	DefaultDebugMenu,
	DefaultDebugMenuContent,
	defineMessages,
	Editor,
	getUserPreferences,
	react,
	throttle,
	TLComponents,
	TLUiOverrides,
	Tldraw,
	TldrawUiMenuItem,
	TLSessionStateSnapshot,
	tltime,
	TLUiDialogsContextType,
	useAtom,
	useDialogs,
	useEditor,
	useEvent,
	useToasts,
	useTranslation,
	useValue,
} from 'tldraw'
import { SneakyMermaidHandler } from '../../../components/SneakyMermaidHandler/SneakyMermaidHandler'
import { ThemeUpdater } from '../../../components/ThemeUpdater/ThemeUpdater'
import { useOpenUrlAndTrack } from '../../../hooks/useOpenUrlAndTrack'
import { usePerformanceTracking } from '../../../hooks/usePerformanceTracking'
import {
	boardSizeFields,
	estimateFileSizeBucket,
	useRoomLoadTracking,
} from '../../../hooks/useRoomLoadTracking'
import { trackEvent, useHandleUiEvents } from '../../../utils/analytics'
import { assetUrls } from '../../../utils/assetUrls'
import { createAssetFromUrl } from '../../../utils/createAssetFromUrl'
import { embedShapeUtils } from '../../../utils/embedShapeUtil'
import { reportFileLoad } from '../../../utils/fileLoad'
import { markFirstLoad, reportFirstLoad } from '../../../utils/firstLoad'
import { globalEditor } from '../../../utils/globalEditor'
import { LOADS_DEBUG_FLAG } from '../../../utils/loadTracker'
import { TldrawApp } from '../../app/TldrawApp'
import { ReadyWrapper } from '../../hooks/ReadyWrapper'
import { useIsAppLoading, useMaybeApp } from '../../hooks/useAppState'
import { useIsCommentingEnabledForUser } from '../../hooks/useIsCommentingEnabledForUser'
import { useSetIsReady } from '../../hooks/useIsReady'
import { useNewRoomCreationTracking } from '../../hooks/useNewRoomCreationTracking'
import { useShareLinkOpenTracking } from '../../hooks/useShareLinkOpenTracking'
import { createCanvasOpsReceiver } from '../../utils/canvas-ops/receiver'
import { getLocalSessionState } from '../../utils/local-session-state'
import { maybeSlurp } from '../../utils/slurping'
import { TlaAnonDotDevLink } from '../TlaAnonDotDevLink/TlaAnonDotDevLink'
import {
	TlaAnonAddToLibraryMenuItem,
	TlaAnonLibrariesPanel,
	TlaAnonLibrariesProvider,
} from '../TlaLibraries/TlaAnonLibraries'
import { TlaAddToLibraryMenuItem, TlaLibrariesPanel } from '../TlaLibraries/TlaLibrariesPanel'
import { registerAgentBylineEditHandler } from './agentCommentEdits'
import { CommentsOnCanvas, SignInToComment } from './CommentsOnCanvas'
import {
	canCommentIn,
	useFileEditorRef,
	useFileLoad,
	useFileRole,
	useFileSyncStore,
} from './fileSyncHostContext'
import { McpClusterOverlayUtil, mcpClusterViewFlag } from './McpClusterOverlayUtil'
import { SneakyCommentDeepLink } from './sneaky/SneakyCommentDeepLink'
import { SneakyDarkModeSync } from './sneaky/SneakyDarkModeSync'
import { SneakyDebugModeToast } from './sneaky/SneakyDebugModeToast'
import { SneakyTldrawFileDropHandler } from './sneaky/SneakyFileDropHandler'
import { SneakyLargeFileHander } from './sneaky/SneakyLargeFileHandler'
import { SneakySetDocumentTitle } from './sneaky/SneakySetDocumentTitle'
import { SneakyToolSwitcher } from './sneaky/SneakyToolSwitcher'
import { TlaPinContent, TlaThreadRow } from './TlaAgentCommentSurfaces'
import { TlaCommentByline } from './TlaCommentByline'
import { A11yAudit } from './TlaDebug'
import { components } from './tlaEditorComponents'
import { TlaEditorWrapper } from './TlaEditorWrapper'
import { useAnonCommentToolOverrides } from './useAnonCommentToolOverrides'
import { useExtraDragIconOverrides } from './useExtraToolDragIcons'
import { useFileEditorOverrides } from './useFileEditorOverrides'

const messages = defineMessages({
	slurpFailed: {
		defaultMessage: 'Could not restore your local drawing. Try reloading this page.',
	},
	fileHistory: { defaultMessage: 'File history' },
})

// A signed-in user's board mounts before Zero has their preferences. With no `user`, the editor
// falls back to this browser's signed-out preferences, whose language can differ from theirs, so
// the toolbar flashed that language. Their last-shown locale stands in until the app loads.
const appLoadingUser = createTLCurrentUser({
	userPreferences: computed('app loading user preferences', () => {
		const prefs = getUserPreferences()
		return { ...prefs, locale: getLocalSessionState().locale ?? prefs.locale }
	}),
})

// Composing needs a signed-in author who may comment; otherwise the room rejects what they post.
const tlaCommentTools = [
	CommentTool.configure({
		// also gates moving a pin, which asks no permission of its own
		canComment: ({ editor, currentUserId }) => currentUserId !== null && editor.can('add-comment'),
		components: {
			ComposerFallback: SignInToComment,
			CommentByline: TlaCommentByline,
			ThreadRow: TlaThreadRow,
			PinContent: TlaPinContent,
		},
	}),
]

// A commenter's canvas is read-only; otherwise read-only mode hides their comment tool.
const commenterToolOverrides: TLUiOverrides = {
	tools(_editor, tools) {
		const comment = tools.comment
		if (comment) {
			comment.readonlyOk = true
			comment.isAvailable = (editor) => editor.can('add-comment')
		}
		return tools
	},
}

interface TlaEditorProps {
	fileSlug: string
	isEmbed?: boolean
	deepLinks?: boolean
}

function SneakyFileEditorRegistration() {
	const editor = useEditor()
	const editorRef = useFileEditorRef()
	useEffect(() => {
		editorRef.current = editor
		return () => {
			editorRef.current = null
		}
	}, [editor, editorRef])
	return null
}

function SneakyFileRoleReadonly() {
	const editor = useEditor()
	const role = useFileRole()
	useEffect(() => {
		if (!role) return
		// The room connects every session writable and judges by role, so the UI has to be told.
		return react('read-only from file role', () => {
			const current = role.get()
			if (current === null) return
			editor.updateInstanceState({ isReadonly: !canEditFile(current) })
		})
	}, [editor, role])
	return null
}

function SneakyFileRoleCommentPermissions() {
	const editor = useEditor()
	const role = useFileRole()
	useEffect(() => {
		// One answer for every comment permission; otherwise a viewer is offered replies and reactions.
		const removers = commentPermissions.map((permission) =>
			editor.registerPermissionHandler(permission, () => canCommentIn(editor, role))
		)
		return () => removers.forEach((remove) => remove())
	}, [editor, role])
	return null
}

export function TlaEditor(props: TlaEditorProps) {
	// force re-mount when the file slug changes to prevent state from leaking between files
	return (
		<>
			<SneakySetDocumentTitle />
			<ReadyWrapper key={props.fileSlug}>
				<TlaEditorInner {...props} key={props.fileSlug} />
			</ReadyWrapper>
		</>
	)
}

function TlaEditorInner({ fileSlug, deepLinks, isEmbed = false }: TlaEditorProps) {
	const msg = useTranslation()
	const fileLoad = useFileLoad()
	fileLoad.mark('editor-rendered')
	markFirstLoad('editor-rendered')
	const handleUiEvent = useHandleUiEvents()
	const app = useMaybeApp()
	const isAppLoading = useIsAppLoading()

	const fileId = fileSlug

	const setIsReady = useSetIsReady()
	const { addToast } = useToasts()
	const showSlurpFailure = useEvent(() => {
		addToast({
			id: 'local-file-restore-failed',
			severity: 'warning',
			title: msg(messages.slurpFailed),
			keepOpen: true,
		})
	})

	const dialogs = useDialogs()
	// need to wrap this in a useEvent to prevent the context id from changing on us
	const addDialog: TLUiDialogsContextType['addDialog'] = useEvent((dialog) =>
		dialogs.addDialog(dialog)
	)

	// We cycle this flag to cause shapes to remount when slurping images/videos fails.
	// Because in that case we want to show the failure state for the images/videos.
	// i.e. where it appears that they are not present. so the user knows which ones failed.
	// There's probably a better way of doing this but I couldn't think of one.
	const hideAllShapes = useAtom('hideAllShapes', false)
	const getShapeVisibility = useCallback(
		() => (hideAllShapes.get() ? 'hidden' : 'inherit'),
		[hideAllShapes]
	)
	const remountImageShapes = useCallback(() => {
		hideAllShapes.set(true)
		requestAnimationFrame(() => {
			hideAllShapes.set(false)
		})
	}, [hideAllShapes])

	const store = useFileSyncStore()

	const trackRoomLoaded = useRoomLoadTracking()
	const trackNewRoomCreation = useNewRoomCreationTracking()
	const trackShareLinkOpen = useShareLinkOpenTracking()
	const trackPerformance = usePerformanceTracking()

	const handleMount = useCallback(
		(editor: Editor) => {
			markFirstLoad('editor-mounted')
			fileLoad.mark('editor-mounted')
			trackRoomLoaded(editor)
			trackNewRoomCreation(app, fileId)
			trackShareLinkOpen(app, fileId, isEmbed)
			const cleanupPerf = trackPerformance(editor)
			;(window as any).app = app
			;(window as any).editor = editor
			;(window as any).canvasOpsReceiver = createCanvasOpsReceiver(editor)
			// Register the editor globally
			globalEditor.set(editor)

			// Register the external asset handler
			editor.registerExternalAssetHandler('url', createAssetFromUrl)

			if (!app) {
				setIsReady()
				markFirstLoad('board-visible')
				fileLoad.mark('board-visible')
				const size = boardSizeFields(editor)
				reportFirstLoad({ email: null, flagEnabled: false, trackEvent, fileLoad, extra: size })
				reportFileLoad(fileLoad, {
					email: null,
					flagEnabled: false,
					trackEvent,
					extra: { file_size_bucket: estimateFileSizeBucket(editor), ...size },
				})
				return
			}

			const fileState = app.getFileState(fileId)
			const deepLink = new URLSearchParams(window.location.search).get('d')
			let sessionState: TLSessionStateSnapshot | null = null
			if (fileState?.lastSessionState) {
				try {
					sessionState = JSON.parse(fileState.lastSessionState.trim() || 'null')
				} catch (err) {
					// A corrupt stored session state must not take the whole board down with it.
					captureException(err, {
						tags: { operation: 'parse-session-state' },
						extra: { fileId },
					})
				}
			}
			if (sessionState && deepLink) {
				// When using a deep link, only load preferences (not camera/page states)
				// since the deep link will control navigation
				const { pageStates: _, currentPageId: _cpid, ...preferencesOnly } = sessionState
				editor.loadSnapshot({ session: preferencesOnly }, { forceOverwriteSessionState: true })
			} else if (sessionState) {
				// No deep link - load the full session state including camera position
				editor.loadSnapshot({ session: sessionState }, { forceOverwriteSessionState: true })
			}
			if (deepLink) {
				// Let the SDK parse the link: a malformed `?d=` then zooms to fit instead of
				// throwing out of onMount and replacing the board with an error page.
				editor.navigateToDeepLink()
			}
			const fileStateUpdater = new FileStateUpdater(app, fileId, editor)
			const cleanupAgentBylineEdits = registerAgentBylineEditHandler(editor)

			const abortController = new AbortController()
			maybeSlurp({
				app,
				editor,
				fileId,
				abortSignal: abortController.signal,
				addDialog,
				remountImageShapes,
			})
				.catch((err) => {
					// ReadyWrapper keeps the editor invisible and inert until setIsReady runs, so a
					// failed slurp must not stop it from running.
					console.error('Failed to slurp local file', err)
					captureException(err, {
						tags: { operation: 'slurp-local-file' },
						extra: { fileId },
					})
					if (!abortController.signal.aborted) showSlurpFailure()
				})
				.then(() => {
					// A restore aborted by navigating away still resolves; the board it belonged to never
					// showed, so it must not take the one-shot report from the next one.
					if (abortController.signal.aborted) return
					setIsReady()
					markFirstLoad('board-visible')
					fileLoad.mark('board-visible')
					const size = boardSizeFields(editor)
					reportFirstLoad({
						email: app?.email,
						flagEnabled: app?.isLoadRumEnabled ?? false,
						trackEvent,
						fileLoad,
						extra: size,
					})
					reportFileLoad(fileLoad, {
						email: app?.email,
						flagEnabled: app?.isLoadRumEnabled ?? false,
						trackEvent,
						extra: { file_size_bucket: estimateFileSizeBucket(editor), ...size },
					})
				})

			return () => {
				cleanupPerf()
				fileStateUpdater.dispose()
				cleanupAgentBylineEdits()
				abortController.abort()
			}
		},
		[
			addDialog,
			fileLoad,
			trackRoomLoaded,
			trackNewRoomCreation,
			trackShareLinkOpen,
			trackPerformance,
			app,
			fileId,
			isEmbed,
			remountImageShapes,
			setIsReady,
			showSlurpFailure,
		]
	)

	// we need to prevent recording the file exit if the store is in an error state
	const storeError = useRef(false)
	if (store.status === 'error') {
		storeError.current = true
	}

	// Handle entering and exiting the file, with some protection against rapid enters/exits
	useEffect(() => {
		if (!app) return
		if (store.status !== 'synced-remote') return
		let didEnter = false
		let timer: number

		const fileState = app.getFileState(fileId)

		if (fileState && fileState.firstVisitAt) {
			// If there's a file state already then wait a second before marking it as entered
			timer = tltime.setTimeout(
				'file enter timer',
				() => {
					app.onFileEnter(fileId)
					didEnter = true
				},
				1000
			)
		} else {
			// If there's not a file state yet (i.e. if we're visiting this for the first time) then do an enter
			app.onFileEnter(fileId)
			didEnter = true
		}

		return () => {
			clearTimeout(timer)
			if (didEnter && !storeError.current) {
				app.updateFileState(fileId, { lastVisitAt: Date.now() })
			}
		}
	}, [app, fileId, store.status])

	const overrides = useFileEditorOverrides({ fileSlug })
	const extraDragIconOverrides = useExtraDragIconOverrides()
	const anonCommentToolOverrides = useAnonCommentToolOverrides()
	const commentingEnabled = useIsCommentingEnabledForUser()

	const instanceComponents = useMemo((): TLComponents => {
		return {
			...components,
			DebugMenu: () => <CustomDebugMenu />,
			ContextMenu: (props) => (
				<DefaultContextMenu {...props}>
					<TlaAddToLibraryMenuItem fileId={fileId} />
					<TlaAnonAddToLibraryMenuItem />
					<DefaultContextMenuContent />
				</DefaultContextMenu>
			),
			InFrontOfTheCanvas: () => (
				<>
					{commentingEnabled && <CommentsOnCanvas fileId={fileId} />}
					<TlaLibrariesPanel fileId={fileId} />
					<TlaAnonLibrariesPanel />
				</>
			),
		}
	}, [fileId, commentingEnabled])

	// The comment tool overrides stay in for signed-out visitors too: `anonCommentToolOverrides`
	// turns their button into the sign-in dialog. For a session that can't comment the button and `c`
	// shortcut hide via `commenterToolOverrides`, and composing is gated by the tool's `canComment`.
	const editorOverrides = useMemo(
		() => [
			overrides,
			extraDragIconOverrides,
			commentToolOverrides,
			commenterToolOverrides,
			anonCommentToolOverrides,
		],
		[overrides, extraDragIconOverrides, anonCommentToolOverrides]
	)

	return (
		<TlaEditorWrapper>
			<TlaAnonLibrariesProvider>
				<Tldraw
					className="tla-editor"
					store={store}
					assetUrls={assetUrls}
					shapeUtils={embedShapeUtils}
					overlayUtils={overlayUtils}
					tools={commentingEnabled ? tlaCommentTools : undefined}
					user={app?.tlUser ?? (isAppLoading ? appLoadingUser : undefined)}
					onMount={handleMount}
					onUiEvent={handleUiEvent}
					components={instanceComponents}
					options={{
						actionShortcutsLocation: 'toolbar',
						deepLinks: deepLinks ? true : undefined,
					}}
					overrides={editorOverrides}
					getShapeVisibility={getShapeVisibility}
				>
					<ThemeUpdater />
					<SneakyDarkModeSync />
					<SneakyToolSwitcher />
					<SneakyMermaidHandler />
					{app && <SneakyTldrawFileDropHandler />}
					<SneakyLargeFileHander />
					<SneakyDebugModeToast />
					<SneakyFileEditorRegistration />
					<SneakyFileRoleReadonly />
					<SneakyFileRoleCommentPermissions />
					{commentingEnabled && <SneakyCommentDeepLink />}
					<TlaAnonDotDevLink />
				</Tldraw>
			</TlaAnonLibrariesProvider>
		</TlaEditorWrapper>
	)
}

const DOTCOM_DEBUG_FLAGS = {
	...debugFlags,
	logLoads: createDebugValue(LOADS_DEBUG_FLAG, { defaults: { all: false } }),
	mcpClusterView: mcpClusterViewFlag,
}

const overlayUtils = [McpClusterOverlayUtil]

function CustomDebugMenu() {
	const app = useMaybeApp()
	const openAndTrack = useOpenUrlAndTrack('unknown')
	const editor = useEditor()
	const isReadOnly = useValue('isReadOnly', () => editor.getIsReadonly(), [editor])
	const msg = useTranslation()
	return (
		<DefaultDebugMenu>
			<A11yAudit />
			{!isReadOnly && app && (
				<TldrawUiMenuItem
					id="file-history"
					label={msg(messages.fileHistory)}
					readonlyOk
					onSelect={() => {
						const url = new URL(window.location.href)
						url.pathname += '/history'
						openAndTrack(url.toString())
					}}
				/>
			)}
			<DefaultDebugMenuContent customDebugFlags={DOTCOM_DEBUG_FLAGS} />
		</DefaultDebugMenu>
	)
}

const FILE_STATE_UPDATE_INTERVAL = 10_000
class FileStateUpdater {
	disposables = new Set<() => void>()
	constructor(
		private readonly app: TldrawApp,
		private readonly fileId: string,
		editor: Editor
	) {
		this.disposables.add(
			editor.store.listen(
				() => {
					this.didDocumentChange = true
					this.update()
				},
				{ scope: 'document', source: 'user' }
			)
		)
		const flush = () => {
			this.update.flush()
		}
		window.addEventListener('beforeunload', flush)
		this.disposables.add(() => {
			window.removeEventListener('beforeunload', flush)
		})

		const sessionState$ = createSessionStateSnapshotSignal(editor.store)
		let firstTime = true
		this.disposables.add(
			react('update session state', () => {
				const state = sessionState$.get()
				if (firstTime) {
					firstTime = false
					return
				}
				if (!state) return
				this.nextSessionState = state
				this.update()
			})
		)
	}

	private nextSessionState: TLSessionStateSnapshot | null = null
	private didDocumentChange = false

	private update = throttle(
		() => {
			if (!this.nextSessionState && !this.didDocumentChange) return
			const state = this.nextSessionState
			this.nextSessionState = null
			const didChange = this.didDocumentChange
			this.didDocumentChange = false
			this.app.updateFileState(this.fileId, {
				lastSessionState: state ? JSON.stringify(state) : undefined,
				lastEditAt: didChange ? Date.now() : undefined,
				lastVisitAt: Date.now(),
			})
		},
		FILE_STATE_UPDATE_INTERVAL,
		{ trailing: true, leading: false }
	)

	dispose() {
		this.update.flush()
		this.disposables.forEach((dispose) => dispose())
		this.disposables.clear()
	}
}
