import { TLShapeId } from '@tldraw/tlschema'
import { createContext, useCallback, useContext, useMemo, useRef } from 'react'
import { setStyleProperty } from '../utils/dom'

interface ShapeContainerEntry {
	container: HTMLDivElement
	bgContainer: HTMLDivElement | null
}

interface ShapeCullingContextValue {
	register(
		id: TLShapeId,
		container: HTMLDivElement,
		bgContainer: HTMLDivElement | null,
		isCulled: boolean
	): void
	unregister(id: TLShapeId): void
	updateCulling(shown: Set<TLShapeId>, retained?: Set<TLShapeId>): boolean
}

const ShapeCullingContext = createContext<ShapeCullingContextValue | null>(null)

/** @internal */
export interface ShapeCullingProviderProps {
	children: React.ReactNode
}

/**
 * Provides centralized culling management for shape containers.
 * This allows a single reactor to update all shape display states
 * instead of each shape having its own subscription.
 *
 * @internal
 */
export function ShapeCullingProvider({ children }: ShapeCullingProviderProps) {
	const containersRef = useRef(new Map<TLShapeId, ShapeContainerEntry>())
	const shownRef = useRef(new Set<TLShapeId>())

	const register = useCallback(
		(
			id: TLShapeId,
			container: HTMLDivElement,
			bgContainer: HTMLDivElement | null,
			isCulled: boolean
		) => {
			const display = isCulled ? 'none' : 'block'
			setStyleProperty(container, 'display', display)
			setStyleProperty(bgContainer, 'display', display)

			containersRef.current.set(id, { container, bgContainer })
			if (isCulled) shownRef.current.delete(id)
			else shownRef.current.add(id)
		},
		[]
	)

	const unregister = useCallback((id: TLShapeId) => {
		containersRef.current.delete(id)
		shownRef.current.delete(id)
	}, [])

	const updateCulling = useCallback((next: Set<TLShapeId>, retained?: Set<TLShapeId>) => {
		let changed = false
		// Track mounted containers separately. A hidden shape may have no DOM
		// node, and a newly mounted one can already have the right display.
		const shown = shownRef.current
		for (const id of shown) {
			if (next.has(id) || retained?.has(id)) continue
			const entry = containersRef.current.get(id)!
			setStyleProperty(entry.container, 'display', 'none')
			setStyleProperty(entry.bgContainer, 'display', 'none')
			shown.delete(id)
			changed = true
		}
		for (const id of next) {
			if (shown.has(id)) continue
			const entry = containersRef.current.get(id)
			if (!entry) continue
			setStyleProperty(entry.container, 'display', 'block')
			setStyleProperty(entry.bgContainer, 'display', 'block')
			shown.add(id)
			changed = true
		}
		return changed
	}, [])

	const value = useMemo(
		() => ({
			register,
			unregister,
			updateCulling,
		}),
		[register, unregister, updateCulling]
	)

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
