import {
	EditorI18nFallbackContext,
	RecursivePartial,
	defaultUserPreferences,
	useMaybeEditor,
	useValue,
} from '@tldraw/editor'
import { memo, ReactNode, useContext, useLayoutEffect } from 'react'
import { TLUiAssetUrls, useDefaultUiAssetUrlsWithOverrides } from '../assetUrls'
import { TldrawUiTooltipProvider } from '../components/primitives/TldrawUiTooltip'
import { ToolsProvider } from '../hooks/useTools'
import { TldrawUiTranslationProvider } from '../hooks/useTranslation/useTranslation'
import {
	MimeTypeContext,
	TLUiOverrides,
	useMergedOverrides,
	useMergedTranslationOverrides,
} from '../overrides'
import { TldrawUiA11yProvider } from './a11y'
import { ActionsProvider } from './actions'
import { AssetUrlsProvider } from './asset-urls'
import { BreakPointProvider } from './breakpoints'
import { TLUiComponents, TldrawUiComponentsProvider } from './components'
import { TldrawUiDialogsProvider } from './dialogs'
import { TLUiEventHandler, TldrawUiEventsProvider } from './events'
import { useTldrawI18n } from './i18n'
import { TldrawUiToastsProvider } from './toasts'

/** @public */
export interface TLUiContextProviderProps {
	/**
	 * Urls for where to find fonts and other assets for the UI.
	 */
	assetUrls?: RecursivePartial<TLUiAssetUrls>

	/**
	 * Overrides for the UI.
	 */
	overrides?: TLUiOverrides | TLUiOverrides[]

	/**
	 * Overrides for the UI components.
	 */
	components?: TLUiComponents

	/**
	 * Callback for when an event occurs in the UI.
	 */
	onUiEvent?: TLUiEventHandler

	/**
	 * Whether to always should the mobile breakpoints.
	 */
	forceMobile?: boolean

	/**
	 * The component's children.
	 */
	children?: ReactNode

	/**
	 * Supported mime types for media files.
	 */
	mediaMimeTypes?: string[]

	/**
	 * The locale to translate the UI into. Defaults to the editor user's locale or, with no
	 * editor, the browser's language. Set it when the UI mounts without an editor, such as an
	 * app's sidebar, so that it follows your user's chosen language.
	 */
	locale?: string
}

/** @public @react */
export const TldrawUiContextProvider = memo<TLUiContextProviderProps>(
	function TldrawUiContextProvider({
		overrides,
		components,
		assetUrls,
		onUiEvent,
		forceMobile,
		mediaMimeTypes,
		locale,
		children,
	}) {
		// To allow mounting the sidebar without an editor running, we use a 'maybe' editor here
		// The sidebar makes use of toasts and dialogs etc, which typically require an editor to be present
		// but we are overriding the providers to allow them to be used without an editor.
		const editor = useMaybeEditor()
		const resolvedLocale = useValue(
			'locale',
			() => locale ?? editor?.user.getLocale() ?? defaultUserPreferences.locale,
			[editor, locale]
		)
		return (
			<MimeTypeContext.Provider value={mediaMimeTypes}>
				<AssetUrlsProvider assetUrls={useDefaultUiAssetUrlsWithOverrides(assetUrls)}>
					<TldrawUiTranslationProvider
						overrides={useMergedTranslationOverrides(overrides)}
						locale={resolvedLocale}
					>
						<SupplyEditorI18n />
						<TldrawUiTooltipProvider>
							<TldrawUiEventsProvider onEvent={onUiEvent}>
								<TldrawUiToastsProvider>
									<TldrawUiDialogsProvider context={'tla'}>
										<TldrawUiA11yProvider>
											<BreakPointProvider forceMobile={forceMobile}>
												<TldrawUiComponentsProvider overrides={components}>
													<InternalProviders overrides={overrides}>{children}</InternalProviders>
												</TldrawUiComponentsProvider>
											</BreakPointProvider>
										</TldrawUiA11yProvider>
									</TldrawUiDialogsProvider>
								</TldrawUiToastsProvider>
							</TldrawUiEventsProvider>
						</TldrawUiTooltipProvider>
					</TldrawUiTranslationProvider>
				</AssetUrlsProvider>
			</MimeTypeContext.Provider>
		)
	}
)

function InternalProviders({
	overrides,
	children,
}: Pick<TLUiContextProviderProps, 'overrides' | 'children'>) {
	const mergedOverrides = useMergedOverrides(overrides)
	return (
		<ActionsProvider overrides={mergedOverrides.actions}>
			<ToolsProvider overrides={mergedOverrides.tools}>{children}</ToolsProvider>
		</ActionsProvider>
	)
}

// Hands the editor this UI's translations when its host passed none — a `<TldrawEditor>` and
// `<TldrawUi>` composed by hand. See `EditorI18nFallbackContext`.
function SupplyEditorI18n() {
	const slot = useContext(EditorI18nFallbackContext)
	const i18n = useTldrawI18n()
	useLayoutEffect(() => {
		if (!slot) return
		slot.current = i18n
		return () => {
			if (slot.current === i18n) slot.current = null
		}
	}, [slot, i18n])
	return null
}
