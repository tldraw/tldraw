import { Dialog as _Dialog } from 'radix-ui'
import {
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react'
import { defineMessages, useContainer, useEditor, useTranslation } from 'tldraw'
import { librariesPanelOpen } from './state'
import { getVisibleViewport } from './visible-viewport'

const messages = defineMessages({
	resize: { id: 'libraries.sheet.resize', defaultMessage: 'Resize libraries' },
	close: { id: 'libraries.sheet.close', defaultMessage: 'Close libraries' },
})

/** Below tldraw's top bar, which stays in view at the full detent. */
const TOP_GAP = 48
/** The half detent never drops below this, so a landscape phone still shows a row or two. */
const MIN_HALF_HEIGHT = 280
/** The visual viewport this much shorter than the layout viewport means the keyboard is up. */
const KEYBOARD_MIN_HEIGHT = 120
const SETTLE_MS = 200
const OPEN_MS = 150
/** Closing is quicker than opening or moving between heights: nothing is left to look at. */
const CLOSE_MS = 105
/** A flung sheet carries on at the speed it was let go, never quicker than this. */
const MIN_FLING_MS = 80
/** Dragged below this share of the half detent, the sheet closes on release. */
const CLOSE_FRACTION = 0.6
/** Pointer speed, in px per ms, past which a drag's release follows its direction. */
const FLING_SPEED = 0.5
/** A downward fling this fast closes the sheet from any height, rather than stopping at half. */
const HARD_FLING_SPEED = 1.5
/** A press on the handle that moves less than this is a tap. */
const DRAG_SLOP = 4

type Detent = 'half' | 'full'

interface SheetViewport {
	/** The visible bottom edge, from the container's top. */
	bottom: number
	half: number
	full: number
	keyboardOpen: boolean
}

function measure(container: HTMLElement): SheetViewport {
	const win = container.ownerDocument.defaultView ?? window
	const rect = container.getBoundingClientRect()
	const vp = getVisibleViewport(win)
	const top = Math.max(rect.top, vp.top)
	const bottom = Math.min(rect.bottom, vp.bottom)
	const visible = Math.max(0, bottom - top)
	const full = Math.max(0, visible - TOP_GAP)
	return {
		bottom: bottom - rect.top,
		full,
		half: Math.min(full, Math.max(visible / 2, MIN_HALF_HEIGHT)),
		// Not `innerHeight`: once iOS scrolls the page for the keyboard, that's the visual viewport's
		// height too.
		keyboardOpen:
			container.ownerDocument.documentElement.clientHeight - vp.height > KEYBOARD_MIN_HEIGHT,
	}
}

function useSheetViewport() {
	const container = useContainer()
	const [viewport, setViewport] = useState(() => measure(container))
	useLayoutEffect(() => {
		const win = container.ownerDocument.defaultView ?? window
		const update = () =>
			setViewport((prev) => {
				const next = measure(container)
				return prev.bottom === next.bottom &&
					prev.full === next.full &&
					prev.half === next.half &&
					prev.keyboardOpen === next.keyboardOpen
					? prev
					: next
			})
		// iOS scrolls the page to bring a focused field above the keyboard, taking the top bar off
		// screen. The sheet keeps its fields above the keyboard itself, and the page can't otherwise
		// scroll while it's up, so the scroll is undone.
		const { scrollX, scrollY } = win
		const onScroll = () => {
			if (win.scrollX !== scrollX || win.scrollY !== scrollY) win.scrollTo(scrollX, scrollY)
			update()
		}
		update()
		const ro = new ResizeObserver(update)
		ro.observe(container)
		const vv = win.visualViewport
		if (vv) {
			vv.addEventListener('resize', update)
			vv.addEventListener('scroll', onScroll)
		}
		win.addEventListener('resize', update)
		win.addEventListener('scroll', onScroll)
		return () => {
			ro.disconnect()
			if (vv) {
				vv.removeEventListener('resize', update)
				vv.removeEventListener('scroll', onScroll)
			}
			win.removeEventListener('resize', update)
			win.removeEventListener('scroll', onScroll)
		}
	}, [container])
	return viewport
}

/**
 * The sheet's height and offset while it's dragged or moving between heights. A move from one
 * height to another keeps the taller of the two and slides with a transform, then settles.
 */
interface Motion {
	height: number
	offset: number
	/** How long the slide to `offset` takes, or 0 to jump there. */
	duration: number
}

interface Drag {
	pointerId: number
	startY: number
	startHeight: number
	height: number
	lastY: number
	lastTime: number
	speed: number
	moved: boolean
}

/**
 * The {@link LibrariesPanel} on a phone: a modal sheet along the bottom of the visible viewport,
 * half its height or reaching up to the top bar. Dragging or tapping the handle moves between the
 * two, and dragging it down closes the sheet, as does Escape, a tap on the scrim, or its close
 * button, which is there for screen readers only.
 */
export function LibrariesSheet({
	label,
	children,
}: {
	/** The sheet's name. Leave out where what it shows has a `Dialog.Title` of its own. */
	label?: string
	children: ReactNode
}) {
	const editor = useEditor()
	const container = useContainer()
	const msg = useTranslation()
	const viewport = useSheetViewport()
	const [detent, setDetent] = useState<Detent>('half')
	const [motion, setMotion] = useState<Motion>()
	// How long the scrim takes to fade out with the closing sheet, once it's closing.
	const [closingMs, setClosingMs] = useState<number>()
	const contentRef = useRef<HTMLDivElement>(null)
	const returnFocusRef = useRef<HTMLElement | null>(null)
	const dragRef = useRef<Drag | undefined>(undefined)
	const tappedAfterDrag = useRef(false)
	const settleFrames = useRef<number[]>([])
	const settleTimeouts = useRef<number[]>([])

	const heightOf = (d: Detent) =>
		d === 'full' || viewport.keyboardOpen ? viewport.full : viewport.half
	const restHeight = heightOf(detent)
	const height = motion ? motion.height : restHeight

	const clearSettle = useCallback(() => {
		for (const id of settleFrames.current) editor.timers.cancelAnimationFrame(id)
		for (const id of settleTimeouts.current) editor.timers.clearTimeout(id)
		settleFrames.current = []
		settleTimeouts.current = []
	}, [editor])
	useEffect(() => clearSettle, [clearSettle])

	const settle = useCallback(
		(from: number, to: number, opts: { done?(): void; speed?: number; opening?: boolean } = {}) => {
			const { done, speed = 0, opening = false } = opts
			clearSettle()
			// A close that was interrupted mustn't leave the scrim faded out.
			if (to !== 0) setClosingMs(undefined)
			if (editor.user.getAnimationSpeed() === 0 || from === to) {
				setMotion(undefined)
				if (done) done()
				return
			}
			let duration = to === 0 ? CLOSE_MS : opening ? OPEN_MS : SETTLE_MS
			// Flung the way it's going, it keeps the pointer's speed instead of starting over.
			const flungSpeed = Math.sign(speed) === Math.sign(from - to) ? Math.abs(speed) : 0
			if (flungSpeed > FLING_SPEED) {
				duration = Math.min(duration, Math.max(MIN_FLING_MS, Math.abs(from - to) / flungSpeed))
			}
			if (to === 0) setClosingMs(duration)
			const tallest = Math.max(from, to)
			setMotion({ height: tallest, offset: tallest - from, duration: 0 })
			const { timers } = editor
			settleFrames.current.push(
				timers.requestAnimationFrame(() => {
					settleFrames.current.push(
						timers.requestAnimationFrame(() => {
							setMotion({ height: tallest, offset: tallest - to, duration })
							settleTimeouts.current.push(
								timers.setTimeout(() => {
									setMotion(undefined)
									if (done) done()
								}, duration)
							)
						})
					)
				})
			)
		},
		[editor, clearSettle]
	)

	const close = (from: number, speed?: number) =>
		settle(from, 0, { done: () => librariesPanelOpen.set(editor, false), speed })

	const moveTo = (next: Detent, from = height, speed?: number) => {
		setDetent(next)
		settle(from, heightOf(next), { speed })
	}

	useLayoutEffect(() => {
		settle(0, restHeight, { opening: true })
		// oxlint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	const onHandlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
		if (e.button !== 0) return
		e.currentTarget.setPointerCapture(e.pointerId)
		clearSettle()
		setClosingMs(undefined)
		dragRef.current = {
			pointerId: e.pointerId,
			startY: e.clientY,
			startHeight: height,
			height,
			lastY: e.clientY,
			lastTime: e.timeStamp,
			speed: 0,
			moved: false,
		}
	}

	const onHandlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
		const drag = dragRef.current
		if (!drag || drag.pointerId !== e.pointerId) return
		const dy = e.clientY - drag.startY
		if (!drag.moved && Math.abs(dy) < DRAG_SLOP) return
		drag.moved = true
		const elapsed = e.timeStamp - drag.lastTime
		if (elapsed > 0) drag.speed = (e.clientY - drag.lastY) / elapsed
		drag.lastY = e.clientY
		drag.lastTime = e.timeStamp
		drag.height = Math.min(viewport.full, Math.max(0, drag.startHeight - dy))
		setMotion({ height: drag.height, offset: 0, duration: 0 })
	}

	const onHandlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
		const drag = dragRef.current
		if (!drag || drag.pointerId !== e.pointerId) return
		dragRef.current = undefined
		e.currentTarget.releasePointerCapture(e.pointerId)
		if (!drag.moved) return
		tappedAfterDrag.current = true
		const flungDown = drag.speed > FLING_SPEED
		const flungUp = drag.speed < -FLING_SPEED
		if (
			drag.height < viewport.half * CLOSE_FRACTION ||
			(flungDown && drag.height < viewport.half) ||
			drag.speed > HARD_FLING_SPEED
		) {
			close(drag.height, drag.speed)
			return
		}
		let next: Detent = drag.height > (viewport.half + viewport.full) / 2 ? 'full' : 'half'
		if (flungUp) next = 'full'
		if (flungDown) next = 'half'
		moveTo(next, drag.height, drag.speed)
	}

	const onHandlePointerCancel = () => {
		const drag = dragRef.current
		dragRef.current = undefined
		if (drag && drag.moved) settle(drag.height, restHeight)
	}

	const onHandleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
		const next = ({ ArrowUp: 'full', ArrowDown: 'half' } as const)[e.key as 'ArrowUp' | 'ArrowDown']
		if (!next) return
		e.preventDefault()
		if (next !== detent) moveTo(next)
	}

	return (
		<_Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open) close(height)
			}}
		>
			<_Dialog.Portal container={container}>
				<_Dialog.Overlay
					className="tlui-libraries-sheet__overlay"
					data-closing={closingMs === undefined ? undefined : ''}
					style={closingMs === undefined ? undefined : { transitionDuration: `${closingMs}ms` }}
				/>
				<_Dialog.Content
					ref={contentRef}
					className="tlui-libraries-panel tlui-libraries-sheet"
					data-detent={detent}
					aria-describedby={undefined}
					style={{
						top: viewport.bottom - height,
						height,
						transform: motion && motion.offset ? `translateY(${motion.offset}px)` : undefined,
						transition:
							motion && motion.duration ? `transform ${motion.duration}ms ease-out` : undefined,
					}}
					onOpenAutoFocus={(e) => {
						const active = editor.getContainerDocument().activeElement
						returnFocusRef.current = active instanceof HTMLElement ? active : null
						e.preventDefault()
						if (contentRef.current) contentRef.current.focus()
					}}
					onCloseAutoFocus={(e) => {
						e.preventDefault()
						const target = returnFocusRef.current
						if (target && target.isConnected) target.focus()
						else editor.getContainer().focus()
					}}
					onEscapeKeyDown={(e) => {
						// A field with something in it clears first, and the panel's search closes first even
						// when empty, as Escape there hands focus back to the search button.
						const active = editor.getContainerDocument().activeElement
						if (
							active instanceof HTMLInputElement &&
							(active.value !== '' || active.closest('.tlui-libraries-search'))
						) {
							e.preventDefault()
						}
					}}
					onInteractOutside={(e) => {
						const target = e.detail.originalEvent.target
						if (target instanceof Element && target.closest('.tlui-dialog__content')) {
							e.preventDefault()
						}
					}}
					onContextMenu={(e) => e.stopPropagation()}
					onPointerDown={(e) => {
						if (e.pointerType !== 'mouse') e.preventDefault()
					}}
				>
					{label !== undefined && (
						<_Dialog.Title className="tlui-libraries-sheet__title">{label}</_Dialog.Title>
					)}
					<_Dialog.Close className="tlui-libraries-sheet__close">
						{msg(messages.close)}
					</_Dialog.Close>
					<button
						type="button"
						className="tlui-libraries-sheet__handle"
						aria-label={msg(messages.resize)}
						aria-expanded={detent === 'full'}
						onPointerDown={onHandlePointerDown}
						onPointerMove={onHandlePointerMove}
						onPointerUp={onHandlePointerUp}
						onPointerCancel={onHandlePointerCancel}
						onKeyDown={onHandleKeyDown}
						onClick={() => {
							if (tappedAfterDrag.current) {
								tappedAfterDrag.current = false
								return
							}
							moveTo(detent === 'full' ? 'half' : 'full')
						}}
					/>
					{children}
				</_Dialog.Content>
			</_Dialog.Portal>
		</_Dialog.Root>
	)
}
