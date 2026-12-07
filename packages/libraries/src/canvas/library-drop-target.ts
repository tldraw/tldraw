import type { TLLibraryId, VecLike } from 'tldraw'

export interface ClientRect {
	left: number
	top: number
	right: number
	bottom: number
}

export interface LibraryDropSection {
	libraryId: TLLibraryId
	rect: ClientRect
	accepts: boolean
}

export function contains({ left, top, right, bottom }: ClientRect, { x, y }: VecLike) {
	return x >= left && x <= right && y >= top && y <= bottom
}

// The page menu's drag-to-reorder values: scrolling starts 16px inside the list's edge and speeds
// up over the next 48px, from 1 to 6px a frame at 60fps.
const AUTO_SCROLL_ZONE = 16
const AUTO_SCROLL_RAMP_DISTANCE = 48
const MIN_AUTO_SCROLL_SPEED = 60
const MAX_AUTO_SCROLL_SPEED = 360

/**
 * How fast to scroll the list, in pixels a second, so a drag held near its top or bottom edge can
 * reach the sections scrolled out of view. Negative scrolls up. Past the edge, over the panel's
 * header or footer, it keeps scrolling at up to full speed.
 */
export function getAutoScrollSpeed({ left, top, right, bottom }: ClientRect, { x, y }: VecLike) {
	if (x < left || x > right) return 0
	const overshootTop = AUTO_SCROLL_ZONE - (y - top)
	const overshootBottom = AUTO_SCROLL_ZONE - (bottom - y)
	const overshoot = Math.max(overshootTop, overshootBottom)
	if (overshoot <= 0) return 0
	const t = Math.min(1, overshoot / AUTO_SCROLL_RAMP_DISTANCE)
	const speed = MIN_AUTO_SCROLL_SPEED + (MAX_AUTO_SCROLL_SPEED - MIN_AUTO_SCROLL_SPEED) * t
	return overshootTop > overshootBottom ? -speed : speed
}

/**
 * The library whose section is under `point`, if that library takes new items. `listRect` is the
 * scrolling list the sections sit in: a section scrolled out of it is hidden, though its rect
 * still covers the point.
 */
export function getLibraryDropTarget(
	point: VecLike,
	listRect: ClientRect,
	sections: LibraryDropSection[]
): TLLibraryId | undefined {
	if (!contains(listRect, point)) return undefined
	const section = sections.find(({ rect }) => contains(rect, point))
	return section && section.accepts ? section.libraryId : undefined
}
