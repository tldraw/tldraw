import { react } from '@tldraw/state'
import { useEffect } from 'react'
import { useContainer } from './useContainer'
import { useEditor } from './useEditor'

export function useZoomCss() {
	const editor = useEditor()
	const container = useContainer()

	useEffect(() => {
		let initialized = false
		return react('useZoomCss', () => {
			// Changing this inherited property on the first wheel event can restyle
			// the entire canvas before the browser presents the first zoom frame.
			if (editor.getShouldDeferZoomUpdates() && initialized) return
			container.style.setProperty('--tl-zoom', editor.getEfficientZoomLevel().toString())
			initialized = true
		})
	}, [editor, container])
}
