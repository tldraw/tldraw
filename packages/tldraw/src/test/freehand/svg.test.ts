import { describe, expect, it } from 'vitest'
import {
	getStrokePoints,
	getStrokeVertices,
} from '../../lib/shapes/shared/freehand/getStrokePoints'
import { getStrokePath, getSvgPathFromStrokePoints } from '../../lib/shapes/shared/freehand/svg'
import { getInkPaths, svgInk } from '../../lib/shapes/shared/freehand/svgInk'
import { StrokePoint } from '../../lib/shapes/shared/freehand/types'
import { realPressureSettings } from './corpus/presets'
import { CORPUS } from './corpus/strokes'

function pt(x: number, y: number): StrokePoint {
	return { point: { x, y } } as StrokePoint
}

// The corpus never produces a two-point stroke, so the parity gate doesn't
// cover this branch; keep a direct check on its output.
describe('getSvgPathFromStrokePoints', () => {
	it('renders a two-point stroke as a single relative line', () => {
		const points = [pt(0, 0), pt(10.5, 20.25)]
		expect(getSvgPathFromStrokePoints(points)).toBe('M0,0 l10.5,20.25 ')
		expect(getSvgPathFromStrokePoints(points, true)).toBe('M0,0 l10.5,20.25 ')
	})

	it('renders nothing for fewer than two points', () => {
		expect(getSvgPathFromStrokePoints([])).toBe('')
		expect(getSvgPathFromStrokePoints([pt(5, 5)])).toBe('')
	})

	it('ends a single open curve without an empty smooth curve command', () => {
		expect(getSvgPathFromStrokePoints([pt(0, 0), pt(2, 4), pt(6, 0)])).toBe('M0,0 q2,4 4,2 l2,-2 ')
	})

	it('joins closed curves at the first midpoint and open curves at the endpoints', () => {
		const points = [pt(0, 0), pt(10, 20), pt(15, 5), pt(30, 20)]
		expect(getSvgPathFromStrokePoints(points)).toBe('M0,0 q10,20 12.5,12.5 t10,0 l7.5,7.5 ')
		expect(getSvgPathFromStrokePoints(points, true)).toBe(
			'M5,10 q5,10 7.5,2.5 t10,0 -7.5,-2.5 -10,0 Z'
		)
	})

	it('preserves signs and fractional digits across the coordinate lookup boundary', () => {
		expect(getSvgPathFromStrokePoints([pt(-0.05, -0), pt(99.94, -100.01)])).toBe(
			'M-.05,0 l99.99,-100.01 '
		)
		expect(getSvgPathFromStrokePoints([pt(-99.9, 100), pt(-200, 100.01)])).toBe(
			'M-99.9,100 l-100.1,.01 '
		)
	})

	it('keeps writing coordinates when the path outgrows the initial byte buffer', () => {
		const points = Array.from({ length: 20000 }, (_, i) => pt(i, -i))
		expect(getSvgPathFromStrokePoints(points)).toBe(
			'M0,0 q1,-1 1.5,-1.5 t' + '1,-1 '.repeat(points.length - 3) + 'l.5,-.5 '
		)
	})
})

describe('freehand output', () => {
	it('keeps the last sample when trimming the end removes every other point', () => {
		const points = [
			{ x: 0, y: 0 },
			{ x: 2, y: 0 },
			{ x: 1, y: 0, z: 0.7 },
		]
		expect(getStrokeVertices(points, { size: 3 })).toEqual([points[2]])
	})

	it('keeps pressure aligned when trimming the ends and skipping duplicate samples', () => {
		const points = [
			{ x: 0, y: 0, z: 0.1 },
			{ x: -0.1, y: 0.1, z: 0.8 },
			{ x: -8, y: 4, z: 0.3 },
			{ x: -8, y: 4, z: 0.3 },
			{ x: -18, y: 2, z: 0.6 },
			{ x: -18.1, y: 2, z: 0.7 },
		]
		expect(svgInk(points, { ...realPressureSettings(4.5), last: true })).toBe(
			'M1.97,3.94 t-2.05,.84 -10.02,1.18 -7.97,.33 a4.29,4.29 0 0 1 -.06,-8.58 t6.34,.22 8.08,-.82 1.74,-1.05 a4.4,4.4 0 0 1 3.94,7.88 Z'
		)
	})

	it.each(CORPUS)('matches the public stroke points for $id', ({ points, options }) => {
		const stroke = getStrokePoints(points, options)
		expect(getStrokeVertices(points, options)).toEqual(stroke.map((p) => p.point))
		expect(getStrokePath(points, options)).toBe(getSvgPathFromStrokePoints(stroke))
		expect(getInkPaths(points, options, true)).toEqual({
			fill: getSvgPathFromStrokePoints(stroke, true),
			outline: svgInk(points, options),
		})
	})
})
