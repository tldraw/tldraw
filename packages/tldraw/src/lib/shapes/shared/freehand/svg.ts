import { VecLike } from '@tldraw/editor'
import { ingest, pointCount, pointX, pointY } from './core'
import { finishPath, resetPath, toCenti, writeCPair, writeStr } from './fmt'
import { StrokeOptions, StrokePoint } from './types'

/**
 * Turn an array of stroke points into a path of quadratic curves.
 *
 * The path uses relative commands with coordinates rounded to hundredths of a pixel, which
 * renders identically to the absolute 4-decimal form but is much smaller and faster to build.
 *
 * @param points - The stroke points returned from perfect-freehand
 * @param closed - Whether the shape is closed
 *
 * @public
 */
export function getSvgPathFromStrokePoints(points: StrokePoint[], closed = false): string {
	return writeCenterline(points, closed)
}

export function getStrokePath(points: VecLike[], options: StrokeOptions, closed = false) {
	ingest(points, options)
	return getCurrentCenterlinePath(closed)
}

// The fill and outline must both read the same smoothed points before the next ingest.
export function getCurrentCenterlinePath(closed: boolean) {
	return writeCenterline(null, closed)
}

function writeCenterline(points: StrokePoint[] | null, closed: boolean) {
	const len = points ? points.length : pointCount
	if (len < 2) {
		return ''
	}

	resetPath()

	const x = (i: number) => (points ? points[i].point.x : pointX[i])
	const y = (i: number) => (points ? points[i].point.y : pointY[i])
	const firstX = x(0)
	const firstY = y(0)
	const secondX = x(1)
	const secondY = y(1)
	const loop = closed && len > 2
	const startX = loop ? Math.round((firstX + secondX) * 50) : toCenti(firstX)
	const startY = loop ? Math.round((firstY + secondY) * 50) : toCenti(firstY)
	writeStr('M')
	writeCPair(startX, startY)
	writeStr(len === 2 ? 'l' : 'q')
	writeCPair(toCenti(secondX) - startX, toCenti(secondY) - startY)
	if (len === 2) return finishPath()

	let cx = startX
	let cy = startY
	let prevX = secondX
	let prevY = secondY
	for (let i = 2; i < len; i++) {
		const nextX = x(i)
		const nextY = y(i)
		const mx = Math.round((prevX + nextX) * 50)
		const my = Math.round((prevY + nextY) * 50)
		writeCPair(mx - cx, my - cy)
		if (i === 2 && (closed || len > 3)) writeStr('t')
		cx = mx
		cy = my
		prevX = nextX
		prevY = nextY
	}

	if (closed) {
		// Draw a curve from the last-first midpoint back to the first-second midpoint
		const mLastX = Math.round((prevX + firstX) * 50)
		const mLastY = Math.round((prevY + firstY) * 50)
		writeCPair(mLastX - cx, mLastY - cy)
		writeCPair(startX - mLastX, startY - mLastY)
		writeStr('Z')
	} else {
		// Complete the curve with a line segment to the last point.
		writeStr('l')
		writeCPair(toCenti(prevX) - cx, toCenti(prevY) - cy)
	}

	return finishPath()
}
