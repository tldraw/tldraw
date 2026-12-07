import { Box, createShapeId } from '@tldraw/editor'
import { vi } from 'vitest'
import { TestEditor } from '../TestEditor'

// Run with SPATIAL_BENCH=1 pnpm test run src/test/perf/spatialIndex.perf.test.ts
// in packages/tldraw. Report medians in microseconds per operation.
describe.runIf(process.env.SPATIAL_BENCH)('spatial index performance', () => {
	beforeAll(() => {
		vi.useRealTimers()
	})
	afterAll(() => {
		vi.useFakeTimers()
	})

	for (const size of [100, 1_000, 10_000]) {
		it(`queries and edits ${size} shapes`, () => {
			const editor = new TestEditor({ options: { maxShapesPerPage: Infinity } })
			try {
				const cols = Math.ceil(Math.sqrt(size))
				const shapes = Array.from({ length: size }, (_, i) => ({
					id: createShapeId(String(i)),
					type: 'geo' as const,
					x: (i % cols) * 120,
					y: Math.floor(i / cols) * 120,
					props: { w: 100, h: 100, fill: 'solid' as const },
				}))
				editor.createShapes(shapes)
				const page = new Box(-100, -100, cols * 120 + 200, cols * 120 + 200)
				expect(editor.getShapeIdsInsideBounds(page).size).toBe(size)

				const times: Record<string, number> = {}
				const point = (i: number) => ({ x: shapes[i % size].x + 40, y: shapes[i % size].y + 40 })
				times.point = measure(100, (i) => editor.getShapeAtPoint(point(i)))
				times.hover = measure(100, (i) =>
					editor.getShapeAtPoint(point(i % 8), { renderingOnly: true })
				)
				times.miss = measure(100, (i) => editor.getShapeAtPoint({ x: -100, y: i }))
				times.allAtPoint = measure(100, (i) => editor.getShapesAtPoint(point(i)))
				times.viewport = measure(100, (i) =>
					editor.getShapeIdsInsideBounds(new Box(i % 120, 0, 1280, 720))
				)
				times.wholePage = measure(10, () => editor.getShapeIdsInsideBounds(page))

				times.moveThenBounds = measure(1, (i) => {
					editor.updateShape({ id: shapes[0].id, type: 'geo', x: i % 2 })
					editor.getShapeIdsInsideBounds(new Box(0, 0, 10, 10))
				})
				for (const count of [1, 100, 1_000, 10_000]) {
					if (count > size) continue
					const moving = shapes.slice(0, count)
					times[`move${count}ThenHit`] = measure(1, (i) => {
						editor.updateShapes(
							moving.map(({ id, type, x }) => ({ id, type, x: x + (i % 2 ? 1 : 2) }))
						)
						editor.getShapeAtPoint({ x: -100, y: 0 })
					})
				}
				editor.updateShapes(
					shapes.slice(size / 2).map(({ id, type }) => ({ id, type, x: -500, y: 0 }))
				)
				const densePoint = { x: -450, y: 50 }
				times.denseTopHit = measure(10, () => editor.getShapeAtPoint(densePoint))
				editor.select(shapes[size - 1].id)
				times.denseOneSelected = measure(10, () => editor.getSelectedShapeAtPoint(densePoint))
				editor.selectAll()
				times.denseAllSelected = measure(10, () => editor.getSelectedShapeAtPoint(densePoint))
				times.sparseAllSelected = measure(1, () => editor.getSelectedShapeAtPoint(point(0)))
				process.stdout.write(JSON.stringify({ size, ...times }) + '\n')
			} finally {
				editor.dispose()
			}
		}, 120_000)
	}
})

function measure(batch: number, run: (i: number) => void) {
	let i = 0
	const samples = []
	for (let round = 0; round < 27; round++) {
		const start = performance.now()
		for (let j = 0; j < batch; j++) run(i++)
		if (round >= 6) samples.push(((performance.now() - start) * 1000) / batch)
	}
	samples.sort((a, b) => a - b)
	return Number(samples[Math.floor(samples.length / 2)].toFixed(2))
}
