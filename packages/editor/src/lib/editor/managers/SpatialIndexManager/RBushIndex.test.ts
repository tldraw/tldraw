import { createShapeId } from '@tldraw/tlschema'
import { describe, expect, it } from 'vitest'
import { RBushIndex } from './RBushIndex'

function element(i: number, x = i * 10) {
	return { id: createShapeId(String(i)), minX: x, minY: 0, maxX: x + 10, maxY: 10 }
}

const page = { minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 }

describe('RBushIndex', () => {
	it('returns independent whole-page results as membership changes', () => {
		const index = new RBushIndex()
		const [a, b, c] = [element(0), element(1), element(2)]
		index.bulkLoad([a, b])
		const original = index.search(page)
		index.search(page).clear()
		expect(index.search(page)).toEqual(new Set([a.id, b.id]))

		index.applyBatch(new Set([a.id]), [c])
		expect(index.search(page)).toEqual(new Set([b.id, c.id]))
		expect(original).toEqual(new Set([a.id, b.id]))

		index.applyBatch(new Set(), [a])
		expect(index.search(page)).toEqual(new Set([a.id, b.id, c.id]))
		index.clear()
		expect(index.search(page)).toEqual(new Set())
	})

	it('matches inclusive intersections after mixed large and small edits', () => {
		const index = new RBushIndex()
		const shapes = Array.from({ length: 64 }, (_, i) => element(i))
		index.bulkLoad(shapes)
		const removed = shapes.slice(0, 16)
		const moved = shapes.slice(16, 48).map((_, i) => element(i + 16, -i * 10))
		index.applyBatch(new Set(removed.map((s) => s.id)), [...moved, element(64)])
		index.applyBatch(new Set([shapes[48].id]), [element(64, 0)])

		const remaining = [...moved, ...shapes.slice(49), element(64, 0)]
		for (let x = -320; x <= 660; x += 5) {
			const expected = remaining.filter((s) => s.minX <= x && x <= s.maxX)
			expect(index.search({ minX: x, maxX: x, minY: 10, maxY: 10 })).toEqual(
				new Set(expected.map((s) => s.id))
			)
		}
	})
})
