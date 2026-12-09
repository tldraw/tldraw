import { useComputed, useQuickReactor } from '@tldraw/state-react'
import { TLCamera } from '@tldraw/tlschema'
import { useCallback, useLayoutEffect, useRef } from 'react'
import { useEditor } from '../../hooks/useEditor'
import { toDomPrecision } from '../../primitives/utils'
import { featureFlags } from '../../utils/debug-flags'
import { getHtmlLayerTransform } from '../../utils/getHtmlLayerTransform'

// A multiple of 100 keeps the origin on device pixels at common browser zoom levels.
const SCROLL_ORIGIN = 2400

export function useCanvasPan() {
	const editor = useEditor()
	const scrollRef = useRef<HTMLDivElement>(null)
	const layerRef = useRef<HTMLDivElement>(null)
	const anchor = useRef<TLCamera | null>(null)
	const target = useRef({ x: SCROLL_ORIGIN, y: SCROLL_ORIGIN })
	const enabled = useComputed(
		'native scroll pan',
		() => featureFlags.nativeScrollPan.get() && !editor.getEditingShapeId(),
		[editor]
	)
	const moving = useComputed('camera moving', () => editor.getCameraState() === 'moving', [editor])

	// Focus can scroll the frame independently. A hidden frame also ignores scrollTo until revealed.
	const restoreScroll = useCallback(() => {
		const frame = scrollRef.current
		if (frame?.hasAttribute('data-native-pan')) frame.scrollTo(target.current.x, target.current.y)
	}, [])

	useLayoutEffect(() => {
		const frame = scrollRef.current
		if (!frame) return
		const observer = new ResizeObserver(restoreScroll)
		observer.observe(frame)
		return () => observer.disconnect()
	}, [restoreScroll])

	useQuickReactor(
		'position shapes layer',
		() => {
			const frame = scrollRef.current
			const layer = layerRef.current
			if (!frame || !layer) return

			const camera = editor.getCamera()
			const origin = anchor.current
			// Keep the scroll container between gestures. Recreating it on every idle transition
			// forces layout of the entire board, which can itself exceed the idle timeout.
			const scroll = enabled.get() && typeof frame.scrollTo === 'function'
			frame.toggleAttribute('data-native-pan', scroll)

			if (scroll && moving.get() && origin && origin.z === camera.z) {
				const scale = toDomPrecision(camera.z)
				const dx = (origin.x - camera.x) * scale
				const dy = (origin.y - camera.y) * scale
				if (Math.abs(dx) < SCROLL_ORIGIN && Math.abs(dy) < SCROLL_ORIGIN) {
					target.current = { x: SCROLL_ORIGIN + dx, y: SCROLL_ORIGIN + dy }
					frame.scrollTo(target.current.x, target.current.y)
					return
				}
			}

			// Rebase before the finite scroll range clamps. At rest restore subpixel positioning.
			anchor.current = camera
			layer.style.transform = getHtmlLayerTransform(editor)
			if (scroll) {
				target.current = { x: SCROLL_ORIGIN, y: SCROLL_ORIGIN }
				frame.scrollTo(SCROLL_ORIGIN, SCROLL_ORIGIN)
			}
		},
		[editor, enabled, moving]
	)

	return { scrollRef, layerRef, scrollOrigin: SCROLL_ORIGIN, onScroll: restoreScroll }
}
