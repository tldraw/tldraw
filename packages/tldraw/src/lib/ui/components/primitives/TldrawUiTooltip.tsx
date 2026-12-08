import {
	assert,
	atom,
	Editor,
	getGlobalDocument,
	tlenvReactive,
	uniqueId,
	useMaybeEditor,
	useValue,
} from '@tldraw/editor'
import { Tooltip as _Tooltip } from 'radix-ui'
import React, {
	createContext,
	forwardRef,
	ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from 'react'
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

interface TooltipData {
	id: string
	content: ReactNode
	side: 'top' | 'right' | 'bottom' | 'left'
	sideOffset: number
	showOnMobile: boolean
	targetElement: HTMLElement
	delayDuration: number
}

// State machine states
type TooltipState =
	| { name: 'idle' }
	| { name: 'pointer_down' }
	| { name: 'waiting_to_show'; tooltip: TooltipData; cancel(): void }
	| { name: 'showing'; tooltip: TooltipData }
	| { name: 'waiting_to_hide'; tooltip: TooltipData; cancel(): void }

// State machine events
type TooltipEvent =
	| { type: 'pointer_down' }
	| { type: 'pointer_up' }
	| { type: 'show'; tooltip: TooltipData; editor: Editor | null }
	| { type: 'hide'; tooltipId: string; editor: Editor | null; instant: boolean }
	| { type: 'hide_all' }

/** Returns a function that cancels the timeout. */
function setTooltipTimeout(editor: Editor | null, handler: () => void, ms: number) {
	if (editor) {
		const id = editor.timers.setTimeout(handler, ms)
		// The global clearTimeout would leave the id tracked for the life of the editor.
		return () => editor.timers.clearTimeout(id)
	}
	// Tooltips also render outside of an editor, where there are no editor timers to use.
	// eslint-disable-next-line no-restricted-globals
	const id = setTimeout(handler, ms)
	return () => clearTimeout(id)
}

// Singleton tooltip manager using explicit state machine
class TooltipManager {
	private state = atom<TooltipState>('tooltip state', { name: 'idle' })

	hideAllTooltips() {
		this.handleEvent({ type: 'hide_all' })
	}

	handleEvent(event: TooltipEvent) {
		const currentState = this.state.get()

		switch (event.type) {
			case 'pointer_down': {
				// Transition to pointer_down from any state
				this.clearPendingTimeout(currentState)
				this.state.set({ name: 'pointer_down' })
				break
			}

			case 'pointer_up': {
				// Only transition from pointer_down to idle
				if (currentState.name === 'pointer_down') {
					this.state.set({ name: 'idle' })
				}
				break
			}

			case 'show': {
				// Don't show tooltips while pointer is down
				if (currentState.name === 'pointer_down') {
					return
				}

				this.clearPendingTimeout(currentState)

				const { tooltip, editor } = event

				// A tooltip that is already up hands over to the next one without the delay.
				const isTooltipUp = this.getCurrentTooltipData() !== null
				if (isTooltipUp || tooltip.delayDuration <= 0) {
					this.state.set({ name: 'showing', tooltip })
					break
				}

				const cancel = setTooltipTimeout(
					editor,
					() => {
						const state = this.state.get()
						if (state.name === 'waiting_to_show' && state.tooltip.id === tooltip.id) {
							this.state.set({ name: 'showing', tooltip })
						}
					},
					tooltip.delayDuration
				)
				this.state.set({ name: 'waiting_to_show', tooltip, cancel })
				break
			}

			case 'hide': {
				const { tooltipId, editor, instant } = event

				// Leaving before the tooltip appears cancels it. Lingering, as a visible tooltip
				// does, would let it appear after the pointer had gone.
				if (currentState.name === 'waiting_to_show' && currentState.tooltip.id === tooltipId) {
					currentState.cancel()
					this.state.set({ name: 'idle' })
					break
				}

				// Only hide if the tooltip matches
				if (currentState.name === 'showing' && currentState.tooltip.id === tooltipId) {
					if (!instant) {
						// Transition to waiting_to_hide state
						const cancel = setTooltipTimeout(
							editor,
							() => {
								const state = this.state.get()
								if (state.name === 'waiting_to_hide' && state.tooltip.id === tooltipId) {
									this.state.set({ name: 'idle' })
								}
							},
							300
						)
						this.state.set({
							name: 'waiting_to_hide',
							tooltip: currentState.tooltip,
							cancel,
						})
					} else {
						this.state.set({ name: 'idle' })
					}
				} else if (
					currentState.name === 'waiting_to_hide' &&
					currentState.tooltip.id === tooltipId
				) {
					// Already waiting to hide, make it instant if requested
					if (instant) {
						currentState.cancel()
						this.state.set({ name: 'idle' })
					}
				}
				break
			}

			case 'hide_all': {
				this.clearPendingTimeout(currentState)
				// Preserve pointer_down state if that's the current state
				if (currentState.name === 'pointer_down') {
					return
				}
				this.state.set({ name: 'idle' })
				break
			}
		}
	}

	private clearPendingTimeout(state: TooltipState) {
		if (state.name === 'waiting_to_show' || state.name === 'waiting_to_hide') {
			state.cancel()
		}
	}

	getCurrentTooltipData(): TooltipData | null {
		const currentState = this.state.get()
		if (currentState.name !== 'showing' && currentState.name !== 'waiting_to_hide') return null
		const { tooltip } = currentState
		if (tlenvReactive.get().isCoarsePointer && !tooltip.showOnMobile) return null
		return tooltip
	}
}

const tooltipManager = new TooltipManager()

/** @public */
export function hideAllTooltips() {
	tooltipManager.hideAllTooltips()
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

// Context for the tooltip singleton
const TooltipSingletonContext = createContext<boolean>(false)

/** @public */
export interface TldrawUiTooltipProviderProps {
	children: React.ReactNode
}

/** @public @react */
export function TldrawUiTooltipProvider({ children }: TldrawUiTooltipProviderProps) {
	return (
		<_Tooltip.Provider>
			<TooltipSingletonContext.Provider value={true}>
				{children}
				<TooltipSingleton />
			</TooltipSingletonContext.Provider>
		</_Tooltip.Provider>
	)
}

// The singleton tooltip component that renders once
function TooltipSingleton() {
	const [isOpen, setIsOpen] = useState(false)
	const triggerRef = useRef<HTMLDivElement>(null)
	const editor = useMaybeEditor()
	const dir = useDirection()

	const currentTooltip = useValue(
		'current tooltip',
		() => tooltipManager.getCurrentTooltipData(),
		[]
	)

	const cameraState = useValue('camera state', () => editor?.getCameraState(), [editor])

	// Hide tooltip when camera is moving (panning/zooming)
	useEffect(() => {
		if (cameraState === 'moving' && isOpen && currentTooltip) {
			tooltipManager.handleEvent({
				type: 'hide',
				tooltipId: currentTooltip.id,
				editor,
				instant: true,
			})
		}
	}, [cameraState, isOpen, currentTooltip, editor])

	useEffect(() => {
		const doc = editor?.getContainerDocument() ?? getGlobalDocument()
		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === 'Escape' && currentTooltip && isOpen) {
				hideAllTooltips()
				event.stopPropagation()
			}
		}

		doc.addEventListener('keydown', handleKeyDown, { capture: true })
		return () => {
			doc.removeEventListener('keydown', handleKeyDown, { capture: true })
		}
	}, [editor, currentTooltip, isOpen])

	// Hide tooltip and prevent new ones from opening while pointer is down
	useEffect(() => {
		const doc = editor?.getContainerDocument() ?? getGlobalDocument()
		function handlePointerDown() {
			tooltipManager.handleEvent({ type: 'pointer_down' })
		}

		function handlePointerUp() {
			tooltipManager.handleEvent({ type: 'pointer_up' })
		}

		doc.addEventListener('pointerdown', handlePointerDown, { capture: true })
		doc.addEventListener('pointerup', handlePointerUp, { capture: true })
		doc.addEventListener('pointercancel', handlePointerUp, { capture: true })
		return () => {
			doc.removeEventListener('pointerdown', handlePointerDown, { capture: true })
			doc.removeEventListener('pointerup', handlePointerUp, { capture: true })
			doc.removeEventListener('pointercancel', handlePointerUp, { capture: true })
			// Reset pointer state on unmount to prevent stuck state
			tooltipManager.handleEvent({ type: 'pointer_up' })
		}
	}, [editor])

	// Update open state and trigger position
	useEffect(() => {
		if (currentTooltip && triggerRef.current) {
			// Position the invisible trigger element over the active element
			const activeRect = currentTooltip.targetElement.getBoundingClientRect()
			const trigger = triggerRef.current

			trigger.style.position = 'fixed'
			trigger.style.left = '0px'
			trigger.style.top = '0px'
			const cbOffset = trigger.getBoundingClientRect()

			trigger.style.left = `${activeRect.left - cbOffset.left}px`
			trigger.style.top = `${activeRect.top - cbOffset.top}px`

			trigger.style.width = `${activeRect.width}px`
			trigger.style.height = `${activeRect.height}px`
			trigger.style.pointerEvents = 'none'
			trigger.style.zIndex = '9999'

			setIsOpen(true)
		} else {
			setIsOpen(false)
		}
	}, [currentTooltip])

	if (!currentTooltip) {
		return null
	}

	return (
		<_Tooltip.Root open={isOpen} delayDuration={0}>
			<_Tooltip.Trigger asChild>
				<div ref={triggerRef} />
			</_Tooltip.Trigger>
			<_Tooltip.Content
				className="tlui-tooltip"
				side={currentTooltip.side}
				sideOffset={currentTooltip.sideOffset}
				avoidCollisions
				collisionPadding={8}
				dir={dir}
			>
				{currentTooltip.content}
				<_Tooltip.Arrow className="tlui-tooltip__arrow" />
			</_Tooltip.Content>
		</_Tooltip.Root>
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
		const dir = useDirection()
		const tooltipId = useRef<string>(uniqueId())
		const hasProvider = useContext(TooltipSingletonContext)
		const showTooltipsPreference = useShowTooltips()
		const showTooltips = informative || showTooltipsPreference
		const enhancedA11yMode = useValue(
			'enhancedA11yMode',
			() => editor?.user.getEnhancedA11yMode(),
			[editor]
		)

		const orientationCtx = useTldrawUiOrientation()
		const sideToUse = side ?? orientationCtx.tooltipSide

		useEffect(() => {
			const currentTooltipId = tooltipId.current
			return () => {
				if (hasProvider) {
					tooltipManager.handleEvent({
						type: 'hide',
						tooltipId: currentTooltipId,
						editor,
						instant: true,
					})
				}
			}
		}, [editor, hasProvider, showTooltips])

		if (disabled || !content || !showTooltips) {
			return <>{children}</>
		}

		const delayDurationToUse = enhancedA11yMode
			? 0
			: (delayDuration ?? editor?.options.tooltipDelayMs ?? DEFAULT_TOOLTIP_DELAY_MS)

		// Fallback to old behavior if no provider
		if (!hasProvider || enhancedA11yMode) {
			return (
				<_Tooltip.Root
					delayDuration={delayDurationToUse}
					disableHoverableContent={!enhancedA11yMode}
				>
					<_Tooltip.Trigger asChild ref={ref}>
						{children}
					</_Tooltip.Trigger>
					<_Tooltip.Content
						className="tlui-tooltip"
						side={sideToUse}
						sideOffset={sideOffset}
						avoidCollisions
						collisionPadding={8}
						dir={dir}
					>
						{content}
						<_Tooltip.Arrow className="tlui-tooltip__arrow" />
					</_Tooltip.Content>
				</_Tooltip.Root>
			)
		}

		const child = React.Children.only(children)
		assert(React.isValidElement(child), 'TldrawUiTooltip children must be a single element')

		const childElement = child as React.ReactElement<{
			onMouseEnter?(event: React.MouseEvent<HTMLElement>): void
			onMouseLeave?(event: React.MouseEvent<HTMLElement>): void
			onFocus?(event: React.FocusEvent<HTMLElement>): void
			onBlur?(event: React.FocusEvent<HTMLElement>): void
		}>

		const show = (targetElement: HTMLElement) => {
			tooltipManager.handleEvent({
				type: 'show',
				editor,
				tooltip: {
					id: tooltipId.current,
					content,
					targetElement,
					side: sideToUse,
					sideOffset,
					showOnMobile,
					delayDuration: delayDurationToUse,
				},
			})
		}

		const hide = () => {
			tooltipManager.handleEvent({
				type: 'hide',
				tooltipId: tooltipId.current,
				editor,
				instant: false,
			})
		}

		return React.cloneElement(childElement, {
			onMouseEnter: (event: React.MouseEvent<HTMLElement>) => {
				childElement.props.onMouseEnter?.(event)
				show(event.currentTarget)
			},
			onMouseLeave: (event: React.MouseEvent<HTMLElement>) => {
				childElement.props.onMouseLeave?.(event)
				hide()
			},
			onFocus: (event: React.FocusEvent<HTMLElement>) => {
				childElement.props.onFocus?.(event)
				show(event.currentTarget)
			},
			onBlur: (event: React.FocusEvent<HTMLElement>) => {
				childElement.props.onBlur?.(event)
				hide()
			},
		})
	}
)
