import {
	createContext,
	type ReactNode,
	type RefObject,
	useContext,
	useEffect,
	useMemo,
	useState,
} from 'react'

const NEAR_MARGIN = '400px'

interface NearView {
	/** Calls `onNear` once `element` comes near the view, then stops watching it. */
	watch(element: Element, onNear: () => void): () => void
	/** Calls `onChange` whenever `sentinel` leaves or comes back under the view's top edge. */
	watchPastTop(sentinel: Element, onChange: (pastTop: boolean) => void): () => void
}

// Undefined outside a provider; null inside one whose scroll container hasn't mounted yet.
const NearViewContext = createContext<NearView | null | undefined>(undefined)

function createNearView(root: Element): NearView & { dispose(): void } {
	const waiting = new Map<Element, () => void>()
	let observer: IntersectionObserver | undefined
	const getObserver = () => {
		observer ??= new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue
					const onNear = waiting.get(entry.target)
					if (!onNear) continue
					waiting.delete(entry.target)
					getObserver().unobserve(entry.target)
					onNear()
				}
			},
			{ root, rootMargin: NEAR_MARGIN }
		)
		return observer
	}
	const sentinels = new Map<Element, (pastTop: boolean) => void>()
	let topObserver: IntersectionObserver | undefined
	const getTopObserver = () => {
		topObserver ??= new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const onChange = sentinels.get(entry.target)
					if (!onChange) continue
					onChange(
						!entry.isIntersecting &&
							!!entry.rootBounds &&
							entry.boundingClientRect.bottom <= entry.rootBounds.top
					)
				}
			},
			{ root }
		)
		return topObserver
	}
	return {
		watch(element, onNear) {
			waiting.set(element, onNear)
			getObserver().observe(element)
			return () => {
				waiting.delete(element)
				getObserver().unobserve(element)
			}
		},
		watchPastTop(sentinel, onChange) {
			sentinels.set(sentinel, onChange)
			getTopObserver().observe(sentinel)
			return () => {
				sentinels.delete(sentinel)
				getTopObserver().unobserve(sentinel)
			}
		},
		dispose() {
			if (observer) observer.disconnect()
			if (topObserver) topObserver.disconnect()
			waiting.clear()
			sentinels.clear()
		},
	}
}

/**
 * Tells the sections inside `root`, a scroll container, when they come within {@link NEAR_MARGIN} of
 * its view and when they scroll past its top, with one `IntersectionObserver` each for all of them.
 */
export function NearViewProvider({
	root,
	children,
}: {
	root: Element | null
	children: ReactNode
}) {
	const nearView = useMemo(
		() => (root && typeof IntersectionObserver !== 'undefined' ? createNearView(root) : null),
		[root]
	)
	useEffect(() => {
		if (!nearView) return
		return () => nearView.dispose()
	}, [nearView])
	return <NearViewContext.Provider value={nearView}>{children}</NearViewContext.Provider>
}

/**
 * Whether `element` has come near its {@link NearViewProvider}'s view, and stays true once it has.
 * True at once outside a provider, or where `IntersectionObserver` isn't available.
 */
export function useHasBeenNearView(element: HTMLElement | null) {
	const nearView = useContext(NearViewContext)
	const watched = nearView !== undefined && typeof IntersectionObserver !== 'undefined'
	const [near, setNear] = useState(!watched)
	useEffect(() => {
		if (near || !element || !nearView) return
		return nearView.watch(element, () => setNear(true))
	}, [element, near, nearView])
	return near
}

/**
 * Marks `section` with `data-stuck` while `sentinel` has scrolled past the top of its
 * {@link NearViewProvider}'s view. Does nothing outside a provider.
 */
export function useStuckMarker(section: HTMLElement | null, sentinel: RefObject<Element | null>) {
	const nearView = useContext(NearViewContext)
	useEffect(() => {
		if (!section || !sentinel.current || !nearView) return
		return nearView.watchPastTop(sentinel.current, (pastTop) =>
			section.toggleAttribute('data-stuck', pastTop)
		)
	}, [section, sentinel, nearView])
}
