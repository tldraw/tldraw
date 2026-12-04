import {
	getGlobalDocument,
	react,
	tlenvReactive,
	useContainerIfExists,
	useMaybeEditor,
	useValue,
} from '@tldraw/editor'
import { Tooltip as _Tooltip } from 'radix-ui'
import React, { createContext, forwardRef, useContext, useEffect, useRef, useState } from 'react'
import { useDirection } from '../../hooks/useTranslation/useTranslation'
import { useTldrawUiOrientation } from './layout'

const DEFAULT_TOOLTIP_DELAY_MS = 700

/** @public */
export interface TldrawUiTooltipProps {
	children: React.ReactNode
	content?: string | React.ReactNode
	side?: 'top' | 'right' | 'bottom' | 'left'
	sideOffset?: number
	disabled?: boolean
	showOnMobile?: boolean
	delayDuration?: number
	/**
	 * Set this when the tooltip holds information the user can't get anywhere else, rather than
	 * naming a control. The tooltip then shows even when the user has turned tooltips off.
	 */
	informative?: boolean
}

// Each open tooltip registers a close function here, so hideAllTooltips can reach it. Closing
// from outside skips Radix's provider, so the next tooltip after one opens without the delay.
const openTooltipClosers = new Set<() => void>()

/** @public */
export function hideAllTooltips() {
	for (const close of [...openTooltipClosers]) close()
}

const ShowTooltipsContext = createContext<boolean>(true)

/** @public */
export interface TldrawUiShowTooltipsProviderProps {
	showTooltips: boolean
	children: React.ReactNode
}

/**
 * Sets whether tooltips show for UI rendered outside of an editor, where there is no
 * `showTooltips` user preference to read. Inside an editor, the user's preference wins.
 *
 * @public @react
 */
export function TldrawUiShowTooltipsProvider({
	showTooltips,
	children,
}: TldrawUiShowTooltipsProviderProps) {
	return (
		<ShowTooltipsContext.Provider value={showTooltips}>{children}</ShowTooltipsContext.Provider>
	)
}

/**
 * Whether the user wants tooltips. When false, {@link TldrawUiTooltip} renders only its children, and
 * custom UI should also leave the native `title` attribute off its elements.
 *
 * @public
 */
export function useShowTooltips(): boolean {
	const editor = useMaybeEditor()
	const fallback = useContext(ShowTooltipsContext)
	return useValue('showTooltips', () => editor?.user.getShowTooltips() ?? fallback, [
		editor,
		fallback,
	])
}

const HasTooltipProviderContext = createContext(false)

/** @public */
export interface TldrawUiTooltipProviderProps {
	children: React.ReactNode
}

/** @public @react */
export function TldrawUiTooltipProvider({ children }: TldrawUiTooltipProviderProps) {
	const editor = useMaybeEditor()

	// Radix's outside-press dismissal listens in the bubble phase, so it misses presses that a
	// control stops from propagating. Any press should close tooltips (#7288).
	useEffect(() => {
		const doc = editor?.getContainerDocument() ?? getGlobalDocument()
		doc.addEventListener('pointerdown', hideAllTooltips, { capture: true })
		return () => doc.removeEventListener('pointerdown', hideAllTooltips, { capture: true })
	}, [editor])

	useEffect(() => {
		if (!editor) return
		return react('hide tooltips while the camera moves', () => {
			if (editor.getCameraState() === 'moving') hideAllTooltips()
		})
	}, [editor])

	return (
		<_Tooltip.Provider>
			<HasTooltipProviderContext.Provider value={true}>
				{children}
			</HasTooltipProviderContext.Provider>
		</_Tooltip.Provider>
	)
}

/** @public @react */
export const TldrawUiTooltip = forwardRef<HTMLButtonElement, TldrawUiTooltipProps>(
	(
		{
			children,
			content,
			side,
			sideOffset = 5,
			disabled = false,
			showOnMobile = false,
			delayDuration,
			informative = false,
		},
		ref
	) => {
		const editor = useMaybeEditor()
		const container = useContainerIfExists()
		const dir = useDirection()
		const hasProvider = useContext(HasTooltipProviderContext)
		const showTooltipsPreference = useShowTooltips()
		const showTooltips = informative || showTooltipsPreference
		const enhancedA11yMode = useValue(
			'enhancedA11yMode',
			() => editor?.user.getEnhancedA11yMode(),
			[editor]
		)
		const isCoarsePointer = useValue(
			'coarse pointer',
			() => tlenvReactive.get().isCoarsePointer,
			[]
		)
		const [isOpen, setIsOpen] = useState(false)
		// Set when a touch or pen press starts, for tap-to-toggle on showOnMobile tooltips.
		const tapStartedOpen = useRef<boolean | null>(null)

		const orientationCtx = useTldrawUiOrientation()
		const sideToUse = side ?? orientationCtx.tooltipSide

		// The Radix root stays mounted when the tooltip is off: swapping it for a bare child would
		// remount the child, losing focus or a press in progress.
		const isEnabled = !disabled && !!content && showTooltips
		const isVisibleForPointer = !isCoarsePointer || showOnMobile

		useEffect(() => {
			if (!isEnabled) setIsOpen(false)
		}, [isEnabled])

		useEffect(() => {
			if (!isOpen) return
			const close = () => setIsOpen(false)
			openTooltipClosers.add(close)
			return () => {
				openTooltipClosers.delete(close)
			}
		}, [isOpen])

		const delayDurationToUse = enhancedA11yMode
			? 0
			: (delayDuration ?? editor?.options.tooltipDelayMs ?? DEFAULT_TOOLTIP_DELAY_MS)

		const root = (
			<_Tooltip.Root
				open={isOpen && isEnabled}
				onOpenChange={setIsOpen}
				delayDuration={delayDurationToUse}
				disableHoverableContent={!enhancedA11yMode}
			>
				<_Tooltip.Trigger
					asChild
					ref={ref}
					// Preventing these events stops Radix from opening the tooltip.
					onPointerMove={(event) => {
						// Otherwise anything dragged over opens, such as while dragging a shape out of
						// the toolbar.
						if (!isEnabled || event.buttons !== 0) event.preventDefault()
					}}
					onFocus={(event) => {
						if (!isEnabled) event.preventDefault()
					}}
					onPointerDown={(event) => {
						tapStartedOpen.current =
							isEnabled && showOnMobile && event.pointerType !== 'mouse' ? isOpen : null
					}}
					onClick={(event) => {
						const startedOpen = tapStartedOpen.current
						tapStartedOpen.current = null
						if (startedOpen === null) return
						// Radix never opens on touch, and closes on click. Taps toggle instead.
						event.preventDefault()
						setIsOpen(!startedOpen)
					}}
				>
					{children}
				</_Tooltip.Trigger>
				<_Tooltip.Portal container={container}>
					{isEnabled && isVisibleForPointer && (
						<_Tooltip.Content
							className="tlui-tooltip"
							side={sideToUse}
							sideOffset={sideOffset}
							avoidCollisions
							collisionPadding={8}
							dir={dir}
							// Escape dismisses the tooltip only, rather than also reaching the editor.
							onEscapeKeyDown={(event) => event.stopPropagation()}
						>
							{content}
							<_Tooltip.Arrow className="tlui-tooltip__arrow" />
						</_Tooltip.Content>
					)}
				</_Tooltip.Portal>
			</_Tooltip.Root>
		)

		// Radix throws without a provider, and the root renders even when the tooltip is off, so
		// primitives like the slider would throw when rendered outside of tldraw's UI.
		return hasProvider ? root : <_Tooltip.Provider>{root}</_Tooltip.Provider>
	}
)
