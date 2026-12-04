import {
	getGlobalDocument,
	react,
	tlenvReactive,
	useContainerIfExists,
	useMaybeEditor,
	useValue,
} from '@tldraw/editor'
import { Tooltip as _Tooltip } from 'radix-ui'
import React, { createContext, forwardRef, useContext, useEffect, useState } from 'react'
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

	return <_Tooltip.Provider delayDuration={DEFAULT_TOOLTIP_DELAY_MS}>{children}</_Tooltip.Provider>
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

		const orientationCtx = useTldrawUiOrientation()
		const sideToUse = side ?? orientationCtx.tooltipSide

		useEffect(() => {
			if (!isOpen) return
			const close = () => setIsOpen(false)
			openTooltipClosers.add(close)
			return () => {
				openTooltipClosers.delete(close)
			}
		}, [isOpen])

		if (disabled || !content || !showTooltips) {
			return <>{children}</>
		}

		const delayDurationToUse = enhancedA11yMode
			? 0
			: (delayDuration ?? editor?.options.tooltipDelayMs ?? DEFAULT_TOOLTIP_DELAY_MS)

		return (
			<_Tooltip.Root
				open={isOpen}
				onOpenChange={setIsOpen}
				delayDuration={delayDurationToUse}
				disableHoverableContent={!enhancedA11yMode}
			>
				<_Tooltip.Trigger
					asChild
					ref={ref}
					onPointerMove={(event) => {
						// Radix would open the tooltip of anything dragged over, such as while dragging
						// a shape out of the toolbar. Preventing the event stops it.
						if (event.buttons !== 0) event.preventDefault()
					}}
				>
					{children}
				</_Tooltip.Trigger>
				<_Tooltip.Portal container={container}>
					{/* Hide rather than drop the trigger: a pen press flips the pointer to coarse, and
					    remounting the button mid-press would lose the press. */}
					{(!isCoarsePointer || showOnMobile) && (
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
	}
)
