import { createShapeId } from '@tldraw/tlschema'
import { describe, expect, it } from 'vitest'
import { RBushIndex } from './RBushIndex'

function element(i: number, x = i * 10) {
	return { id: createShapeId(String(i)), minX: x, minY: 0, maxX: x + 10, maxY: 10 }
}

describe('RBushIndex', () => {
	it('matches inclusive intersections after mixed large and small edits', () => {
		const index = new RBushIndex()
		const shapes = Array.from({ length: 64 }, (_, i) => element(i))
		index.applyBatch([], shapes)
		const removed = shapes.slice(0, 16)
		const moved = shapes.slice(16, 48).map((_, i) => element(i + 16, -i * 10))
		index.applyBatch(
			removed.map((s) => s.id),
			[...moved, element(64)]
		)
		index.applyBatch([shapes[48].id], [element(64, 0)])

		const remaining = [...moved, ...shapes.slice(49), element(64, 0)]
		for (let x = -320; x <= 660; x += 5) {
			const expected = remaining.filter((s) => s.minX <= x && x <= s.maxX)
			expect(index.search({ minX: x, maxX: x, minY: 10, maxY: 10 })).toEqual(
				new Set(expected.map((s) => s.id))
			)
		}
	})
})
