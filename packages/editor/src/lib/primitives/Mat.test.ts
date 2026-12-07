import { Box } from './Box'
import { getTransformedBounds, Mat } from './Mat'

describe('Mat', () => {
	it('constructs identity and custom matrices with the specified coefficients', () => {
		expect(Mat.Identity()).toMatchObject({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
		expect(new Mat(1, 2, 3, 4, 5, 6)).toMatchObject({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 })
	})

	it('scales the translation when multiplying a scale by a translation', () => {
		expect(Mat.Scale(2, 3).multiply(Mat.Translate(5, 7))).toMatchObject({
			a: 2,
			b: 0,
			c: 0,
			d: 3,
			e: 10,
			f: 21,
		})
	})

	it('applies the rightmost transform first when composing matrices', () => {
		const matrix = Mat.Compose(Mat.Translate(5, 7), Mat.Scale(2, 3))
		expect(matrix.applyToPoint({ x: 4, y: 6 })).toMatchObject({ x: 13, y: 25 })
		const reversed = Mat.Compose(Mat.Scale(2, 3), Mat.Translate(5, 7))
		expect(reversed.applyToPoint({ x: 4, y: 6 })).toMatchObject({ x: 18, y: 39 })
	})

	it('Inverts a matrix', () => {
		const m1 = new Mat(1, 2, 3, 4, 5, 6)
		expect(m1.invert()).toMatchObject({
			a: -2,
			b: 1,
			c: 1.5,
			d: -0.5,
			e: 1,
			f: -2,
		})
	})
})

describe('getTransformedBounds', () => {
	it('fits the rotated vertices of a triangle tightly', () => {
		const transform = Mat.Translate(35, -17).rotate(Math.PI / 4)
		const points = [
			{ x: 0, y: 0 },
			{ x: 40, y: 0 },
			{ x: 0, y: 20 },
		]

		expect(getTransformedBounds(transform, points)).toEqual(
			Box.FromPoints(transform.applyToPoints(points))
		)
	})

	it('keeps empty bounds at the origin even when the shape has a translation', () => {
		expect(getTransformedBounds(Mat.Translate(35, -17), [])).toEqual(new Box())
	})
})
