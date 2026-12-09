import { areAnglesCompatible, getPointInArcT, pointInPolygon } from './utils'

describe('getPointInArcT', () => {
	it('should return 0 for the start of the arc', () => {
		const mAB = Math.PI / 2 // 90 degrees
		const A = 0 // Start angle
		const B = Math.PI / 2 // End angle
		const P = 0 // Point angle, same as start
		expect(getPointInArcT(mAB, A, B, P)).toBe(0)
	})

	it('should return 1 for the end of the arc', () => {
		const mAB = Math.PI / 2 // 90 degrees
		const A = 0 // Start angle
		const B = Math.PI / 2 // End angle
		const P = Math.PI / 2 // Point angle, same as end
		expect(getPointInArcT(mAB, A, B, P)).toBe(1)
	})

	it('should return 0.5 for the midpoint of the arc', () => {
		const mAB = Math.PI // 180 degrees
		const A = 0 // Start angle
		const B = Math.PI // End angle
		const P = Math.PI / 2 // Point angle, midpoint
		expect(getPointInArcT(mAB, A, B, P)).toBe(0.5)
	})

	it('should handle negative arcs correctly', () => {
		const mAB = -Math.PI / 2 // -90 degrees, counter-clockwise
		const A = Math.PI / 2 // Start angle
		const B = 0 // End angle
		const P = Math.PI / 4 // Point angle, quarter way
		expect(getPointInArcT(mAB, A, B, P)).toBe(0.5)
	})

	it('should return correct t value for arcs larger than PI', () => {
		const mAB = Math.PI * 1.5 // 270 degrees
		const A = 0 // Start angle
		const B = -Math.PI / 2 // End angle, going counter-clockwise
		const P = -Math.PI / 4 // Point angle, halfway
		expect(getPointInArcT(mAB, A, B, P)).toBe(7 / 6)
	})

	it('clamps to the start for a negative measure and a positive point angle', () => {
		const mAB = -2.8 // Arc measure
		const A = 0 // Start angle
		const B = 2.2 // End angle
		const P = 1.1 // Point angle, should be near the end
		expect(getPointInArcT(mAB, A, B, P)).toBe(0)
	})

	it('returns the end for a zero arc measure', () => {
		const mAB = 0 // Arc measure
		const A = 0 // Start angle
		const B = 2.2 // End angle
		const P = 1.1 // Point angle, should be near the end
		expect(getPointInArcT(mAB, A, B, P)).toBe(1)
	})
})

describe('areAnglesCompatible', () => {
	it('treats angles a multiple of PI/2 apart as compatible regardless of sign', () => {
		expect(areAnglesCompatible(-Math.PI / 4, Math.PI / 4)).toBe(true)
		expect(areAnglesCompatible(Math.PI / 2 - 1e-9, 0)).toBe(true)
		expect(areAnglesCompatible(Math.PI, -Math.PI / 2)).toBe(true)
		expect(areAnglesCompatible(0, Math.PI / 3)).toBe(false)
	})
})

describe('pointInPolygon', () => {
	const triangle = [
		{ x: 0, y: 0 },
		{ x: 0, y: 10 },
		{ x: 10, y: 10 },
	]

	it('counts the closing edge in either winding direction', () => {
		for (const points of [triangle, [...triangle].reverse()]) {
			expect(pointInPolygon({ x: 2, y: 5 }, points)).toBe(true)
			expect(pointInPolygon({ x: 8, y: 5 }, points)).toBe(false)
			for (const vertex of points) expect(pointInPolygon(vertex, points)).toBe(true)
		}
	})

	it('uses nonzero winding for a polygon traced twice', () => {
		expect(pointInPolygon({ x: 2, y: 5 }, [...triangle, ...triangle])).toBe(true)
	})

	it('handles empty and single-point outlines', () => {
		expect(pointInPolygon(triangle[0], [])).toBe(false)
		expect(pointInPolygon(triangle[0], [triangle[0]])).toBe(true)
		expect(pointInPolygon(triangle[1], [triangle[0]])).toBe(false)
	})
})
