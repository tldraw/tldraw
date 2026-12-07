import { useCallback, useEffect } from 'react'
import {
	useAtom,
	useEditor,
	useValue,
	type TLEventInfo,
	type TLLibraryId,
	type TLPointerEventInfo,
	type VecLike,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import { contains, getLibraryDropTarget, type LibraryDropSection } from './library-drop-target'
import type { PrepareItemContent } from './save-shapes'
import { draggingLibraryItem } from './state'
import { useSaveSelectionToLibrary } from './use-save-selection-to-library'

const isRelease = (info: TLEventInfo): info is TLPointerEventInfo =>
	info.type === 'pointer' && info.name === 'pointer_up'

/**
 * Lets shapes dragged on the canvas be dropped on a library's section in `panel` to save a copy
 * of them there. Returns the library the drag is over. Releasing over it puts the shapes back
 * where they were and saves them as "Add to library" does. The canvas holds the pointer for the
 * whole drag, so the panel gets no pointer events and the pointer is checked against the
 * sections' rects instead.
 */
export function useLibraryDrop(
	source: LibrarySource,
	panel: HTMLElement | null,
	prepareItemContent?: PrepareItemContent
) {
	const editor = useEditor()
	const { saveSelection } = useSaveSelectionToLibrary(source, prepareItemContent)
	// Scrolling the list moves sections under a still pointer, which changes no input.
	const scrolls = useAtom('library drop scrolls', 0)

	const getTargetAt = useCallback(
		(point: VecLike) => {
			if (!panel) return undefined
			if (!editor.isIn('select.translating') || draggingLibraryItem.get(editor)) return undefined
			const list = panel.querySelector('.tlui-libraries-sections')
			if (!list) return undefined
			// Reading rects forces layout on every move of every drag, so read the sections' only
			// when the pointer is over the list.
			const listRect = list.getBoundingClientRect()
			if (!contains(listRect, point)) return undefined
			const sections = Array.from(
				list.querySelectorAll<HTMLElement>('.tlui-libraries-section[data-library-id]'),
				(element): LibraryDropSection => {
					const libraryId = element.dataset.libraryId as TLLibraryId
					return {
						libraryId,
						rect: element.getBoundingClientRect(),
						accepts: source.can('addItem', libraryId),
					}
				}
			)
			return getLibraryDropTarget(point, listRect, sections)
		},
		[editor, source, panel]
	)

	const target = useValue(
		'library drop target',
		() => {
			scrolls.get()
			const { x, y } = editor.inputs.getCurrentScreenPoint()
			const screenBounds = editor.getViewportScreenBounds()
			return getTargetAt({ x: x + screenBounds.x, y: y + screenBounds.y })
		},
		[editor, getTargetAt, scrolls]
	)

	useEffect(() => {
		if (!panel) return
		const onScroll = () => scrolls.update((n) => n + 1)
		// Scroll events don't bubble, so a capturing listener on the panel hears the list's.
		panel.addEventListener('scroll', onScroll, { capture: true, passive: true })
		return () => panel.removeEventListener('scroll', onScroll, { capture: true })
	}, [panel, scrolls])

	useEffect(() => {
		let dropOn: TLLibraryId | undefined
		const beforeEvent = (info: TLEventInfo) => {
			dropOn = isRelease(info) ? getTargetAt(info.point) : undefined
		}
		const afterEvent = (info: TLEventInfo) => {
			if (!dropOn || !isRelease(info)) return
			const libraryId = dropOn
			dropOn = undefined
			editor.bail()
			saveSelection(libraryId)
		}
		editor.on('before-event', beforeEvent)
		editor.on('event', afterEvent)
		return () => {
			editor.off('before-event', beforeEvent)
			editor.off('event', afterEvent)
		}
	}, [editor, getTargetAt, saveSelection])

	return target
}
