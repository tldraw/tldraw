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
	return writeCenterline(
		points.length,
		closed,
		(i) => points[i].point.x,
		(i) => points[i].point.y
	)
}

export function getStrokePath(points: VecLike[], options: StrokeOptions, closed = false) {
	ingest(points, options)
	return getCurrentCenterlinePath(closed)
}

// The fill and outline must both read the same smoothed points before the next ingest.
export function getCurrentCenterlinePath(closed: boolean) {
	return writeCenterline(
		pointCount,
		closed,
		(i) => pointX[i],
		(i) => pointY[i]
	)
}

function writeCenterline(
	len: number,
	closed: boolean,
	x: (i: number) => number,
	y: (i: number) => number
) {
	if (len < 2) {
		return ''
	}

	resetPath()

	const firstX = x(0)
	const firstY = y(0)
	const secondX = x(1)
	const secondY = y(1)
	if (len === 2) {
		const ax = toCenti(firstX)
		const ay = toCenti(firstY)
		writeStr('M')
		writeCPair(ax, ay)
		writeStr('l')
		writeCPair(toCenti(secondX) - ax, toCenti(secondY) - ay)
		return finishPath()
	}

	const m01x = Math.round((firstX + secondX) * 50)
	const m01y = Math.round((firstY + secondY) * 50)
	let prevX = x(2)
	let prevY = y(2)

	// Current position in integer hundredths
	let cx = Math.round((secondX + prevX) * 50)
	let cy = Math.round((secondY + prevY) * 50)

	const startX = closed ? m01x : toCenti(firstX)
	const startY = closed ? m01y : toCenti(firstY)
	writeStr('M')
	writeCPair(startX, startY)
	writeStr('q')
	writeCPair(toCenti(secondX) - startX, toCenti(secondY) - startY)
	writeCPair(cx - startX, cy - startY)
	if (closed || len > 3) writeStr('t')

	for (let i = 3; i < len; i++) {
		const nextX = x(i)
		const nextY = y(i)
		const mx = Math.round((prevX + nextX) * 50)
		const my = Math.round((prevY + nextY) * 50)
		writeCPair(mx - cx, my - cy)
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
		writeCPair(m01x - mLastX, m01y - mLastY)
		writeStr('Z')
	} else {
		// Complete the curve with a line segment to the last point.
		writeStr('l')
		writeCPair(toCenti(prevX) - cx, toCenti(prevY) - cy)
	}

	return finishPath()
}
