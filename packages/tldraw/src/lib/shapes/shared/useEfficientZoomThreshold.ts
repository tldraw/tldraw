import { useEditor } from '@tldraw/editor'
import { useZoomMatches } from './useSharedShapeState'

/** Returns true when zoomed out far enough that shapes should render in a simplified "solid" style. */
export function useEfficientZoomThreshold(threshold = 0.25, zoomOverride?: number) {
	return useZoomMatches(useEditor(), (zoom) => (zoomOverride ?? zoom) < threshold)
}
