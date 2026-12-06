import { Editor, TLShapeId, WeakCache, computed, react } from '@tldraw/editor'
import { useSyncExternalStore } from 'react'

// Thousands of shapes can depend on the same value. With a reactor per shape,
// even an unchanged zoom traverses all those subscriptions on every pan.
function createSharedSelector<T>(name: string, read: (editor: Editor) => T) {
	function create(editor: Editor) {
		const value = computed(name, () => read(editor))
		const listeners = new Set<() => void>()
		let stop: () => void
		return {
			value,
			subscribe(notify: () => void) {
				if (!listeners.size) {
					stop = react(name, () => {
						try {
							value.get()
						} catch {
							// React reads the error during render if the shape is still mounted.
						}
						for (const listener of listeners) listener()
					})
				}
				listeners.add(notify)
				return () => {
					listeners.delete(notify)
					if (!listeners.size) stop()
				}
			},
		}
	}

	const cache = new WeakCache<Editor, ReturnType<typeof create>>()
	return function useSharedSelector(editor: Editor, select: (value: T) => boolean) {
		const { value, subscribe } = cache.get(editor, create)
		// A surrounding tracked render mustn't subscribe a second time.
		const snapshot = () => select(value.__unsafe__getWithoutCapture())
		return useSyncExternalStore(subscribe, snapshot, snapshot)
	}
}

export const useZoomMatches = createSharedSelector('shape zoom', (editor) =>
	editor.getEfficientZoomLevel()
)

const useSelectionMatches = createSharedSelector('single selection', (editor) =>
	editor.getOnlySelectedShapeId()
)

export function useIsOnlySelected(editor: Editor, id: TLShapeId) {
	return useSelectionMatches(editor, (selected) => selected === id)
}
