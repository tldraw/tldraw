import { useCallback, useEffect, useRef, type PointerEvent } from 'react'
import {
	useAtom,
	useEditor,
	useValue,
	Vec,
	type TLLibraryId,
	type TLLibraryItemId,
	type VecModel,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import {
	contains,
	getAutoScrollSpeed,
	getLibraryDropTarget,
	type LibraryDropSection,
} from './library-drop-target'
import { findListedItem } from './place-item'
import { activeLibraryId, activeLibraryItemId } from './state'
import { useIsPhone } from './use-is-phone'
import { useItemTransfer } from './use-item-transfer'
import { libraryCan } from './use-library-can'

interface Press {
	pointerId: number
	itemId: TLLibraryItemId
	fromLibraryId: TLLibraryId
	start: VecModel
	point: VecModel
	isDragging: boolean
}

/**
 * Lets an item's tile be dragged onto another library's section in `panel`, to move the item there,
 * or to copy it where it can't leave its library or Alt is held, as the item menu's Move and Copy
 * do. Returns the library the drag is over, and props for each tile.
 *
 * A press on a tile stays in the panel until the pointer leaves it, when {@link useLibraryItemDrag}
 * places the item on the canvas instead; this lets that press go. Touch is left out: a tile's
 * vertical swipe scrolls the list.
 */
export function useItemMoveDrop(source: LibrarySource, panel: HTMLElement | null) {
	const editor = useEditor()
	const isPhone = useIsPhone()
	const { move, copy } = useItemTransfer(source)
	const target = useAtom<TLLibraryId | undefined>('item drop target', undefined)
	const press = useRef<Press | undefined>(undefined)

	const getList = useCallback(
		() => panel?.querySelector<HTMLElement>('.tlui-libraries-sections') ?? undefined,
		[panel]
	)

	const getTargetAt = useCallback(
		(point: VecModel, fromLibraryId: TLLibraryId) => {
			const list = getList()
			if (!list) return undefined
			const sections = Array.from(
				list.querySelectorAll<HTMLElement>('.tlui-libraries-section[data-library-id]'),
				(element): LibraryDropSection => {
					const libraryId = element.dataset.libraryId as TLLibraryId
					return {
						libraryId,
						rect: element.getBoundingClientRect(),
						accepts:
							libraryId !== fromLibraryId &&
							libraryCan(editor, source, 'create-library-items', { items: [{ libraryId }] }),
					}
				}
			)
			return getLibraryDropTarget(point, list.getBoundingClientRect(), sections)
		},
		[editor, getList, source]
	)

	const end = useCallback(() => {
		press.current = undefined
		target.set(undefined)
	}, [target])

	// Checked every frame rather than on pointer moves: sections move under a still pointer when the
	// list scrolls.
	useEffect(() => {
		const onTick = (elapsed: number) => {
			const current = press.current
			const list = getList()
			if (!current?.isDragging || !list) return
			const speed = getAutoScrollSpeed(list.getBoundingClientRect(), current.point)
			if (speed) list.scrollTop += Math.sign(speed) * Math.ceil((Math.abs(speed) * elapsed) / 1000)
			target.set(getTargetAt(current.point, current.fromLibraryId))
		}
		editor.on('tick', onTick)
		return () => {
			editor.off('tick', onTick)
		}
	}, [editor, getList, getTargetAt, target])

	const drop = useCallback(
		(
			itemId: TLLibraryItemId,
			fromLibraryId: TLLibraryId,
			toLibraryId: TLLibraryId,
			asCopy: boolean
		) => {
			const item = findListedItem(source, itemId)
			if (!item) return
			const toName = source.getLibraries().find((library) => library.id === toLibraryId)?.name
			const canMove =
				!!source.moveItem && libraryCan(editor, source, 'delete-library-items', { items: [item] })
			const done =
				canMove && !asCopy ? move(itemId, toLibraryId, toName) : copy(item, toLibraryId, toName)
			void done.then((id) => {
				if (!id || editor.isDisposed) return
				activeLibraryId.set(editor, toLibraryId)
				activeLibraryItemId.set(editor, id)
			})
		},
		[editor, source, move, copy]
	)

	const getMoveProps = useCallback(
		(itemId: TLLibraryItemId) => ({
			onPointerDown(e: PointerEvent<HTMLButtonElement>) {
				if (e.button !== 0 || e.pointerType === 'touch' || isPhone || editor.getIsReadonly()) return
				const item = findListedItem(source, itemId)
				if (!item) return
				const point = { x: e.clientX, y: e.clientY }
				press.current = {
					pointerId: e.pointerId,
					itemId,
					fromLibraryId: item.libraryId,
					start: point,
					point,
					isDragging: false,
				}
			},
			onPointerMove(e: PointerEvent<HTMLButtonElement>) {
				const current = press.current
				if (!current || current.pointerId !== e.pointerId || !panel) return
				const point = { x: e.clientX, y: e.clientY }
				// Out of the panel, the press has become a drag onto the canvas.
				if (!contains(panel.getBoundingClientRect(), point)) {
					end()
					return
				}
				current.point = point
				if (current.isDragging) return
				const minDistanceSq =
					e.pointerType === 'mouse'
						? editor.options.uiDragDistanceSquared
						: editor.options.uiCoarseDragDistanceSquared
				if (Vec.Dist2(current.start, point) > minDistanceSq) current.isDragging = true
			},
			onPointerUp(e: PointerEvent<HTMLButtonElement>) {
				const current = press.current
				if (!current || current.pointerId !== e.pointerId) return
				end()
				if (!current.isDragging) return
				const toLibraryId = getTargetAt({ x: e.clientX, y: e.clientY }, current.fromLibraryId)
				if (toLibraryId) drop(current.itemId, current.fromLibraryId, toLibraryId, e.altKey)
			},
			onPointerCancel(e: PointerEvent<HTMLButtonElement>) {
				if (press.current?.pointerId === e.pointerId) end()
			},
			onKeyDown(e: { key: string }) {
				if (e.key === 'Escape' && press.current?.isDragging) end()
			},
		}),
		[editor, isPhone, source, panel, end, getTargetAt, drop]
	)

	return { target: useValue(target), getMoveProps }
}
