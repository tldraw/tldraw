import { computed, isUninitialized } from '@tldraw/state'
import { useComputed, useQuickReactor } from '@tldraw/state-react'
import { TLShapeId } from '@tldraw/tlschema'
import { createContext, useCallback, useContext, useMemo, useRef } from 'react'
import { tlenv } from '../globals/environment'
import { Box } from '../primitives/Box'
import { featureFlags } from '../utils/debug-flags'
import { setStyleProperty } from '../utils/dom'
import { useEditor } from './useEditor'

const OVERSCAN_PX = 100

interface ShapeContainerEntry {
	container: HTMLDivElement
	bgContainer: HTMLDivElement | null
	isCulled: boolean
}

interface ShapeCullingContextValue {
	register(id: TLShapeId, container: HTMLDivElement, bgContainer: HTMLDivElement | null): void
	unregister(id: TLShapeId): void
}

const ShapeCullingContext = createContext<ShapeCullingContextValue | null>(null)

/** @internal */
export interface ShapeCullingProviderProps {
	children: React.ReactNode
	canvasRef: { readonly current: HTMLDivElement | null }
}

/**
 * Provides centralized culling management for shape containers.
 * This allows a single reactor to update all shape display states
 * instead of each shape having its own subscription.
 *
 * @internal
 */
export function ShapeCullingProvider({ children, canvasRef }: ShapeCullingProviderProps) {
	const editor = useEditor()
	const containersRef = useRef(new Map<TLShapeId, ShapeContainerEntry>())

	// Toggling display at every viewport edge crossing forces Chromium to rebuild layers.
	// Keep the DOM stable between crossings of a larger boundary, without changing hit testing.
	const bufferedIds = useMemo(() => {
		const buffer = computed<Box | null>('canvas buffer', (prev) => {
			if (
				!featureFlags.nativeScrollPan.get() ||
				editor.getCameraState() === 'idle' ||
				editor.getEditingShapeId()
			)
				return null
			const viewport = editor.getViewportPageBounds()
			const margin = OVERSCAN_PX / editor.getZoomLevel()
			if (
				!isUninitialized(prev) &&
				prev &&
				prev.contains(viewport) &&
				// Rebuild when zooming in would retain too many offscreen shapes.
				prev.w <= viewport.w + 4 * margin &&
				prev.h <= viewport.h + 4 * margin
			) {
				return prev
			}
			return viewport.clone().expandBy(margin)
		})
		return computed('buffered shape ids', () => {
			const bounds = buffer.get()
			return bounds && editor.getShapeIdsInsideBounds(bounds)
		})
	}, [editor])

	const shouldCull = useComputed(
		'canvas culling',
		() => {
			const buffered = bufferedIds.get()
			const culled = editor.getCulledShapes()
			return (id: TLShapeId) => culled.has(id) && !buffered?.has(id)
		},
		[editor, bufferedIds]
	)

	const register = useCallback(
		(id: TLShapeId, container: HTMLDivElement, bgContainer: HTMLDivElement | null) => {
			const isCulled = shouldCull.get()(id)
			const display = isCulled ? 'none' : 'block'
			setStyleProperty(container, 'display', display)
			setStyleProperty(bgContainer, 'display', display)

			containersRef.current.set(id, {
				container,
				bgContainer,
				isCulled,
			})
		},
		[shouldCull]
	)

	const unregister = useCallback((id: TLShapeId) => {
		containersRef.current.delete(id)
	}, [])

	useQuickReactor(
		'update shape culling',
		() => {
			const isCulled = shouldCull.get()
			let changed = false
			for (const [id, entry] of containersRef.current) {
				const next = isCulled(id)
				if (next === entry.isCulled) continue
				const display = next ? 'none' : 'block'
				setStyleProperty(entry.container, 'display', display)
				setStyleProperty(entry.bgContainer, 'display', display)
				entry.isCulled = next
				changed = true
			}

			// Safari needs a reflow after changing which shapes are displayed.
			if (changed && tlenv.isSafari && canvasRef.current) {
				const _height = canvasRef.current.offsetHeight
			}
		},
		[shouldCull, canvasRef]
	)

	const value = useMemo(() => ({ register, unregister }), [register, unregister])

	return <ShapeCullingContext.Provider value={value}>{children}</ShapeCullingContext.Provider>
}

/**
 * Hook to access the shape culling context for container registration.
 *
 * @internal
 */
export function useShapeCulling(): ShapeCullingContextValue {
	const context = useContext(ShapeCullingContext)
	if (!context) {
		throw new Error('useShapeCulling must be used within ShapeCullingProvider')
	}
	return context
}
