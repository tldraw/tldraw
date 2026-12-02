import {
	type HTMLAttributes,
	type MouseEvent,
	type PointerEvent,
	type TouchEvent,
	useEffect,
	useMemo,
} from 'react'
import { useEditor, Vec, type VecModel } from 'tldraw'

const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP_SQUARED = 10 * 10

type PressProps = Pick<
	HTMLAttributes<HTMLElement>,
	| 'onPointerDown'
	| 'onPointerMove'
	| 'onPointerUp'
	| 'onPointerCancel'
	| 'onTouchEnd'
	| 'onClickCapture'
>

/**
 * Props that call `onLongPress` when a touch or pen rests on an element without moving, and swallow
 * the click its release would make, and the mouse events a browser makes for a touch, whose press
 * would move focus out of a menu just opened. Mouse presses are left alone: right-click opens the same menus.
 * With `enabled` false, no props. The props may go on several elements: only the one that was
 * pressed swallows the click.
 */
export function useLongPress(enabled: boolean): (onLongPress: () => void) => PressProps {
	const editor = useEditor()
	const press = useMemo(() => {
		let timer: number | undefined
		let start: VecModel | undefined
		// The element whose long press fired, until the click its release makes has been swallowed.
		let fired: EventTarget | undefined
		let firedTimer: number | undefined
		// A pen's release, or a touch whose touchend can't be prevented, may make no click, and left
		// set this would swallow a later keyboard press on the element, which is a click too. The
		// click a release does make follows it in the same task.
		const forgetFiredSoon = () => {
			editor.timers.clearTimeout(firedTimer)
			firedTimer = editor.timers.setTimeout(() => {
				fired = undefined
			}, 0)
		}
		const cancel = () => {
			editor.timers.clearTimeout(timer)
			timer = undefined
			start = undefined
		}
		const getProps = (onLongPress: () => void): PressProps => {
			if (!enabled) return {}
			return {
				onPointerDown(e: PointerEvent<HTMLElement>) {
					cancel()
					fired = undefined
					if (e.pointerType === 'mouse') return
					const target = e.currentTarget
					start = { x: e.clientX, y: e.clientY }
					timer = editor.timers.setTimeout(() => {
						cancel()
						fired = target
						onLongPress()
					}, LONG_PRESS_MS)
				},
				onPointerMove(e: PointerEvent<HTMLElement>) {
					if (!start) return
					if (Vec.Dist2(start, { x: e.clientX, y: e.clientY }) > LONG_PRESS_SLOP_SQUARED) cancel()
				},
				onPointerUp(e: PointerEvent<HTMLElement>) {
					cancel()
					// A touch is dealt with on its touchend, which follows.
					if (fired && e.pointerType !== 'touch') forgetFiredSoon()
				},
				onPointerCancel() {
					cancel()
					// No click follows a cancelled press.
					fired = undefined
				},
				onTouchEnd(e: TouchEvent<HTMLElement>) {
					if (fired !== e.currentTarget) return
					if (!e.cancelable) {
						forgetFiredSoon()
						return
					}
					e.preventDefault()
					// No click follows a prevented touchend to clear this, and left set it would swallow
					// the next tap on anything else these props cover.
					fired = undefined
				},
				onClickCapture(e: MouseEvent<HTMLElement>) {
					if (fired !== e.currentTarget) return
					fired = undefined
					e.preventDefault()
					e.stopPropagation()
				},
			}
		}
		return { getProps, cancel }
	}, [editor, enabled])
	// A press still held when its element unmounts would otherwise fire for something that's gone.
	useEffect(() => press.cancel, [press])
	return press.getProps
}

/** `props` with each of `extra`'s handlers called after the one it already has. */
export function withHandlers<T extends object>(
	props: T,
	extra: Partial<Record<keyof HTMLAttributes<HTMLElement>, (e: any) => void>>
): T {
	const merged: Record<string, unknown> = { ...(props as Record<string, unknown>) }
	for (const [name, handler] of Object.entries(extra) as [string, (e: unknown) => void][]) {
		const own = merged[name]
		merged[name] =
			typeof own === 'function'
				? (e: unknown) => {
						own(e)
						handler(e)
					}
				: handler
	}
	return merged as T
}
