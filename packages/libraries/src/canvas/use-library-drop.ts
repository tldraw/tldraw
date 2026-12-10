import { useCallback, useEffect } from 'react'
import {
	useAtom,
	useEditor,
	useValue,
	type Editor,
	type StateNode,
	type TLEventInfo,
	type TLLibraryId,
	type TLPointerEventInfo,
	type VecLike,
} from 'tldraw'
import type { LibrarySource } from '../lib/LibrarySource'
import {
	contains,
	getAutoScrollSpeed,
	getLibraryDropTarget,
	type LibraryDropSection,
} from './library-drop-target'
import type { PrepareItemContent } from './save-shapes'
import { libraryCan } from './use-library-can'
import { useSaveSelectionToLibrary } from './use-save-selection-to-library'

const isRelease = (info: TLEventInfo): info is TLPointerEventInfo =>
	info.type === 'pointer' && info.name === 'pointer_up'

/**
 * Whether the editor is moving shapes that existed before the drag. A move that created its
 * shapes, dragged from the toolbar or out of the libraries panel, is excluded: cancelling it
 * deletes them, so there would be nothing left to save.
 */
function isMovingExistingShapes(editor: Editor) {
	if (!editor.isIn('select.translating')) return false
	const translating = editor.getStateDescendant<StateNode & { isCreating?: boolean }>(
		'select.translating'
	)
	return !translating?.isCreating
}

function getPointerClientPoint(editor: Editor) {
	const { x, y } = editor.inputs.getCurrentScreenPoint()
	const screenBounds = editor.getViewportScreenBounds()
	return { x: x + screenBounds.x, y: y + screenBounds.y }
}

/**
 * Lets shapes dragged on the canvas be dropped on a library's section in `panel` to save a copy
 * of them there. Returns the library the drag is over. Releasing over it cancels the move, as
 * Escape does, and saves the shapes as "Add to library" does. The canvas holds the pointer for
 * the whole drag, so the panel gets no pointer events and the pointer is checked against the
 * sections' rects instead.
 */
export function useLibraryDrop(
	source: LibrarySource,
	panel: HTMLElement | null,
	prepareItemContent?: PrepareItemContent
) {
	const editor = useEditor()
	const { saveSelection } = useSaveSelectionToLibrary(source, prepareItemContent)
	const target = useAtom<TLLibraryId | undefined>('library drop target', undefined)

	const getListAt = useCallback(
		(point: VecLike) => {
			if (!panel || !isMovingExistingShapes(editor)) return undefined
			// Reading rects forces layout, so read the list's and sections' only when the pointer is
			// over the panel.
			if (!contains(panel.getBoundingClientRect(), point)) return undefined
			return panel.querySelector<HTMLElement>('.tlui-libraries-sections') ?? undefined
		},
		[editor, panel]
	)

	const getTargetAt = useCallback(
		(point: VecLike, list: HTMLElement) => {
			const sections = Array.from(
				list.querySelectorAll<HTMLElement>('.tlui-libraries-section[data-library-id]'),
				(element): LibraryDropSection => {
					const libraryId = element.dataset.libraryId as TLLibraryId
					return {
						libraryId,
						rect: element.getBoundingClientRect(),
						accepts: libraryCan(editor, source, 'create-library-items', { items: [{ libraryId }] }),
					}
				}
			)
			return getLibraryDropTarget(point, list.getBoundingClientRect(), sections)
		},
		[editor, source]
	)

	// Checked every frame rather than on pointer moves: sections move under a still pointer when
	// the list scrolls or a thumbnail loads and changes a section's height.
	useEffect(() => {
		const onTick = (elapsed: number) => {
			const point = getPointerClientPoint(editor)
			const list = getListAt(point)
			if (!list) {
				target.set(undefined)
				return
			}
			const speed = getAutoScrollSpeed(list.getBoundingClientRect(), point)
			if (speed) list.scrollTop += Math.sign(speed) * Math.ceil((Math.abs(speed) * elapsed) / 1000)
			target.set(getTargetAt(point, list))
		}
		editor.on('tick', onTick)
		return () => {
			editor.off('tick', onTick)
		}
	}, [editor, getListAt, getTargetAt, target])

	useEffect(() => {
		const beforeEvent = (info: TLEventInfo) => {
			if (!isRelease(info)) return
			// The editor ignores a resting palm in pen mode, but only after emitting before-event.
			if (editor.getInstanceState().isPenMode && !info.isPen) return
			const list = getListAt(info.point)
			const libraryId = list && getTargetAt(info.point, list)
			if (!libraryId) return
			// Cancelling before the release reaches Translating means the move never completes:
			// letting it complete and undoing it after leaves behind what completing does outside
			// the store, such as callbacks and tool changes.
			editor.cancel()
			saveSelection(libraryId)
		}
		editor.on('before-event', beforeEvent)
		return () => {
			editor.off('before-event', beforeEvent)
		}
	}, [editor, getListAt, getTargetAt, saveSelection])

	return useValue(target)
}
