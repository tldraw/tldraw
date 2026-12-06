import {
	type ButtonHTMLAttributes,
	type PointerEvent,
	useLayoutEffect,
	useMemo,
	useRef,
} from 'react'
import {
	defineMessages,
	getPointerInfo,
	hideAllTooltips,
	react,
	TLLibraryItemId,
	TLContent,
	useEditor,
	useToasts,
	useTranslation,
	useUiEvents,
	Vec,
	VecModel,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import { getContentTooNewToast } from './content-too-new-toast'
import { defaultPlaceLibraryItem, findListedItem, type LibraryItemPlacer } from './place-item'
import { draggingLibraryItem } from './state'
import { getLibraryErrorReason } from './ui-events'
import { useIsPhone } from './use-is-phone'
import { usePlaceItem } from './use-place-item'

const messages = defineMessages({
	placeErrorTitle: { id: 'libraries.place-error.title', defaultMessage: "Couldn't place item" },
})

// Hovering loads each tile's content ahead of a press, so a long list would otherwise keep it all.
const MAX_LOADED_CONTENTS = 50

/** @public */
export interface LibraryItemDragOptions {
	/**
	 * Places the item, on a click or once a drag starts. Defaults to
	 * {@link defaultPlaceLibraryItem}.
	 */
	placeItem?: LibraryItemPlacer
	/**
	 * The element the pointer has to leave before a press on a tile becomes a drag. Defaults to the
	 * {@link LibrariesPanel} around the tile, or the tile itself outside one. Return the element
	 * that holds the tiles in a layout of your own, so a drag doesn't start while the pointer is
	 * still over it.
	 */
	getDragRegion?(tile: HTMLElement): Element | null
}

type DragState =
	| { name: 'idle' }
	| {
			name: 'pointing'
			pointerId: number
			itemId: TLLibraryItemId
			screenSpaceStart: VecModel
			region: Element
			regionRect: DOMRect
			lastMove?: PointerEvent
	  }
	| { name: 'dragging'; pointerId: number }
	// A drag that couldn't start: nothing was placed, so there is nothing to drop on release.
	| { name: 'failed'; pointerId: number }

/**
 * Props for an item's tile, the button that shows it, so that clicking it places the item in the
 * middle of the viewport and dragging it out drops the item under the pointer: the props the
 * {@link LibrariesPanel} gives its tiles.
 *
 * A drag starts once the pointer has left the drag region (see
 * {@link LibraryItemDragOptions.getDragRegion}) and moved past the editor's `uiDragDistanceSquared`
 * option (`uiCoarseDragDistanceSquared` for touch and pen), as dragging a tool out of the toolbar
 * does. The item's shapes are then placed under the pointer, selected, and follow it until release.
 * A click or a drag that fails shows a toast. On touch, the browser cancels a drag in any
 * direction a tile's `touch-action` lets it pan, so give tiles one that leaves the drag-out
 * direction to them: the panel's tiles have `pan-y`, scrolling its list vertically and dragging out
 * sideways. On a phone, below the breakpoint where tldraw's toolbar takes its mobile layout, nothing
 * is dragged out: a press only places the item when it ends as a click.
 *
 * @example
 * ```tsx
 * const getItemProps = useLibraryItemDrag(source)
 * return items.map((item) => <button key={item.id} {...getItemProps(item.id)}>{item.name}</button>)
 * ```
 * @public
 */
export function useLibraryItemDrag(
	source: LibrarySource,
	options: LibraryItemDragOptions = {}
): (itemId: TLLibraryItemId) => ButtonHTMLAttributes<HTMLButtonElement> {
	const editor = useEditor()
	const trackEvent = useUiEvents()
	const msg = useTranslation()
	const { addToast } = useToasts()
	const placeOnClick = usePlaceItem(source, options.placeItem)
	const isPhone = useIsPhone()
	// Read through a ref so that new options each render don't drop a drag in progress.
	const latest = useRef({ options, trackEvent, isPhone, msg, addToast })
	useLayoutEffect(() => {
		latest.current = { options, trackEvent, isPhone, msg, addToast }
	})

	return useMemo(() => {
		const getDragRegion = (tile: HTMLElement) => {
			const { getDragRegion } = latest.current.options
			const region = getDragRegion ? getDragRegion(tile) : tile.closest('.tlui-libraries-panel')
			return region ?? tile
		}

		let state: DragState = { name: 'idle' }
		// Items are never replaced, only deleted and re-added, so loaded content stays valid.
		const contents = new Map<TLLibraryItemId, TLContent>()
		const loading = new Set<TLLibraryItemId>()
		const loadErrors = new Map<TLLibraryItemId, unknown>()
		// The click that ends a drag follows its pointer up in the same task, but a release outside
		// the tile doesn't always make one, and left waiting for it this would swallow the next
		// keyboard press on a tile, which is a click too.
		let swallowClick = false
		let swallowClickTimer: number | undefined
		const swallowNextClick = () => {
			swallowClick = true
			editor.timers.clearTimeout(swallowClickTimer)
			swallowClickTimer = editor.timers.setTimeout(() => {
				swallowClick = false
			}, 0)
		}

		const isPastDragDistance = (e: PointerEvent, screenSpaceStart: VecModel) => {
			const minDistanceSq =
				e.pointerType === 'mouse'
					? editor.options.uiDragDistanceSquared
					: editor.options.uiCoarseDragDistanceSquared
			return Vec.Dist2(screenSpaceStart, { x: e.clientX, y: e.clientY }) > minDistanceSq
		}

		const hasLeftRegion = (e: PointerEvent, screenSpaceStart: VecModel, regionRect: DOMRect) => {
			const { left, top, right, bottom } = regionRect
			const { clientX: x, clientY: y } = e
			if (x >= left && x <= right && y >= top && y <= bottom) return false
			return isPastDragDistance(e, screenSpaceStart)
		}

		const stopPointing = () => {
			if (state.name === 'pointing') state.region.classList.remove('tlui-libraries-dragging')
		}

		const startDrag = (
			e: PointerEvent,
			screenSpaceStart: VecModel,
			itemId: TLLibraryItemId,
			content: TLContent
		) => {
			const item = findListedItem(source, itemId)
			if (!item) return
			editor.run(() => {
				editor.setCurrentTool('select')
				editor.dispatch({
					type: 'pointer',
					target: 'canvas',
					name: 'pointer_down',
					...getPointerInfo(editor, e),
					point: screenSpaceStart,
				})
				editor.selectNone()

				const markId = editor.markHistoryStoppingPoint('drag library item')
				const { placeItem = defaultPlaceLibraryItem } = latest.current.options
				const ids = placeItem(editor, {
					item,
					content,
					point: editor.inputs.getCurrentPagePoint(),
					select: true,
					via: 'drag',
				})
				editor.setSelectedShapes(ids)
				const shape = editor.getSelectedShapes()[0]
				if (!shape) {
					editor.setCurrentTool('select.idle')
					return
				}

				editor.setCurrentTool('select.translating', {
					type: 'pointer',
					target: 'shape',
					name: 'pointer_move',
					...getPointerInfo(editor, e),
					point: screenSpaceStart,
					shape,
					isCreating: true,
					creatingMarkId: markId,
					onCreate() {
						editor.setCurrentTool('select.idle')
						latest.current.trackEvent('place-library-item', { source: 'libraries', method: 'drag' })
					},
				})

				// The shapes were placed at the press point, under the panel. Move them to the pointer
				// now rather than on the next pointer move.
				editor.dispatch({
					type: 'pointer',
					target: 'canvas',
					name: 'pointer_move',
					...getPointerInfo(editor, e),
				})
				hideAllTooltips()
				editor.getContainer().focus()
			})
		}

		// Translating sets the canvas's cursor, but the panel's elements set their own, including the
		// tile, which holds pointer capture for the whole drag.
		const followTranslating = () => {
			if (!editor.isIn('select.translating')) return
			const container = editor.getContainer()
			container.classList.add('tlui-libraries-dragging')
			draggingLibraryItem.set(editor, true)
			const stop = react('libraries drag', () => {
				if (editor.isIn('select.translating')) return
				container.classList.remove('tlui-libraries-dragging')
				draggingLibraryItem.set(editor, false)
				stop()
			})
		}

		const showDragError = (error: unknown) => {
			const { msg, addToast, trackEvent } = latest.current
			trackEvent('library-error', {
				source: 'libraries',
				action: 'place-library-item',
				reason: getLibraryErrorReason(error),
			})
			addToast(
				getContentTooNewToast(error, msg) ?? {
					title: msg(messages.placeErrorTitle),
					severity: 'error',
				}
			)
		}

		const tryStartDrag = (itemId: TLLibraryItemId) => {
			if (state.name !== 'pointing' || state.itemId !== itemId || !state.lastMove) return
			const { lastMove, screenSpaceStart, regionRect, pointerId } = state
			if (!hasLeftRegion(lastMove, screenSpaceStart, regionRect)) return
			const content = contents.get(itemId)
			if (!content && !loadErrors.has(itemId)) return
			stopPointing()
			// The content may arrive after the editor has become read-only or been disposed.
			if (!content || editor.isDisposed || editor.getIsReadonly()) {
				state = { name: 'failed', pointerId }
				if (!content) showDragError(loadErrors.get(itemId))
				return
			}
			state = { name: 'dragging', pointerId }
			startDrag(lastMove, screenSpaceStart, itemId, content)
			followTranslating()
		}

		const load = (itemId: TLLibraryItemId) => {
			const loaded = contents.get(itemId)
			if (loaded) {
				// Moved to the end, to be the last one dropped.
				contents.delete(itemId)
				contents.set(itemId, loaded)
				return
			}
			if (loading.has(itemId)) return
			loading.add(itemId)
			loadErrors.delete(itemId)
			source.getItemContent(itemId).then(
				({ content }) => {
					loading.delete(itemId)
					contents.set(itemId, content)
					if (contents.size > MAX_LOADED_CONTENTS) {
						contents.delete(contents.keys().next().value!)
					}
					tryStartDrag(itemId)
				},
				// Shown only once the press becomes a drag: a press that ends as a click reports its
				// own failure through placeOnClick.
				(error) => {
					loading.delete(itemId)
					loadErrors.set(itemId, error)
					tryStartDrag(itemId)
				}
			)
		}

		return (itemId: TLLibraryItemId) => ({
			onPointerEnter() {
				load(itemId)
			},
			onPointerDown(e: PointerEvent<HTMLButtonElement>) {
				if (e.button !== 0 || editor.getIsReadonly()) return
				// A second touch would otherwise take over the first one's press or drag, leaving the
				// drag with no pointer to end it.
				if (
					(state.name === 'pointing' || state.name === 'dragging') &&
					state.pointerId !== e.pointerId
				) {
					return
				}
				stopPointing()
				const region = getDragRegion(e.currentTarget)
				state = {
					name: 'pointing',
					pointerId: e.pointerId,
					itemId,
					screenSpaceStart: { x: e.clientX, y: e.clientY },
					region,
					regionRect: region.getBoundingClientRect(),
				}
				e.currentTarget.setPointerCapture(e.pointerId)
				load(itemId)
			},
			onPointerMove(e: PointerEvent<HTMLButtonElement>) {
				if ((e as any).isSpecialRedispatchedEvent) return
				if (state.name !== 'pointing' || state.itemId !== itemId) return
				if (state.pointerId !== e.pointerId) return
				if (latest.current.isPhone) return
				if (isPastDragDistance(e, state.screenSpaceStart)) {
					state.region.classList.add('tlui-libraries-dragging')
				}
				state.lastMove = e
				tryStartDrag(itemId)
			},
			onPointerUp(e: PointerEvent<HTMLButtonElement>) {
				if ((e as any).isSpecialRedispatchedEvent) return
				// A press that was ignored (a right-click, a read-only editor) captured nothing, and
				// releasing a pointer that isn't captured can throw.
				if (state.name === 'idle' || state.pointerId !== e.pointerId) return
				const tile = e.currentTarget
				if (!tile.hasPointerCapture || tile.hasPointerCapture(e.pointerId)) {
					tile.releasePointerCapture(e.pointerId)
				}
				stopPointing()
				const ended = state
				// A touch that moved makes no click to end the press, and content still loading
				// would otherwise start a drag once it arrives, with no pointer down.
				state = { name: 'idle' }
				if (ended.name === 'pointing') {
					// A drag released before it left the region is cancelled, not a click that places
					// the item in the middle of the viewport.
					if (!latest.current.isPhone && isPastDragDistance(e, ended.screenSpaceStart)) {
						swallowNextClick()
					}
					return
				}
				swallowNextClick()
				if (ended.name !== 'dragging' || editor.isDisposed) return
				editor.dispatch({
					type: 'pointer',
					target: 'canvas',
					name: 'pointer_up',
					...getPointerInfo(editor, e),
				})
			},
			onPointerCancel(e: PointerEvent<HTMLButtonElement>) {
				if (state.name === 'idle' || state.pointerId !== e.pointerId) return
				stopPointing()
				if (state.name === 'dragging') editor.cancel()
				state = { name: 'idle' }
			},
			onClick() {
				state = { name: 'idle' }
				if (swallowClick) {
					swallowClick = false
					return
				}
				placeOnClick(itemId, 'libraries')
			},
		})
	}, [editor, source, placeOnClick])
}
