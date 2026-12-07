import { Box, createShapeId, kickoutOccludedShapes, TLShapeId, Vec } from '@tldraw/editor'
import { vi } from 'vitest'
import { DragAndDropManager } from '../../lib/tools/SelectTool/DragAndDropManager'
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
				times.denseTopHit = measure(10, () => editor.getShapeAtPoint({ x: -450, y: 50 }))
				process.stdout.write(JSON.stringify({ size, ...times }) + '\n')
			} finally {
				editor.dispose()
			}
		}, 120_000)
	}
})

// Callers that need stacking order outside hit testing. Each timing runs in the state named
// by its suffix: `Warm` (nothing changed since the last read), `Moved` (an unrelated shape
// moved, as after any drag) or `Edited` (an unrelated shape was created or deleted).
describe.runIf(process.env.SPATIAL_BENCH)('stacking order performance', () => {
	beforeAll(() => {
		vi.useRealTimers()
	})
	afterAll(() => {
		vi.useFakeTimers()
	})

	const pages = [
		{ name: 'mixed', size: 100, frames: 1, perFrame: 20 },
		{ name: 'mixed', size: 1_000, frames: 5, perFrame: 49 },
		{ name: 'mixed', size: 4_000, frames: 20, perFrame: 49 },
		{ name: 'flat', size: 4_000, frames: 0, perFrame: 0 },
		{ name: 'frameHeavy', size: 4_000, frames: 300, perFrame: 2 },
	]

	for (const page of pages) {
		it(`${page.name} page with ${page.size} shapes`, () => {
			const editor = new TestEditor({ options: { maxShapesPerPage: Infinity } })
			try {
				const { size, frames, perFrame } = page
				const frameIds = Array.from({ length: frames }, (_, i) => createShapeId('f' + i))
				const shapes: any[] = frameIds.map((id, i) => ({
					id,
					type: 'frame',
					x: -3000 - (i % 20) * 500,
					y: Math.floor(i / 20) * 500,
					props: { w: 400, h: 400 },
				}))
				const childIds: TLShapeId[][] = frameIds.map(() => [])
				for (let f = 0; f < frames; f++) {
					for (let c = 0; c < perFrame; c++) {
						const id = createShapeId(`c${f}_${c}`)
						childIds[f].push(id)
						shapes.push({
							id,
							type: 'geo',
							parentId: frameIds[f],
							x: 10 + (c % 7) * 50,
							y: 10 + Math.floor(c / 7) * 50,
							props: { w: 40, h: 40, fill: 'solid' },
						})
					}
				}
				const pageIds: TLShapeId[] = []
				const cols = Math.ceil(Math.sqrt(size - shapes.length))
				for (let i = 0; shapes.length < size; i++) {
					const id = createShapeId('p' + i)
					pageIds.push(id)
					shapes.push({
						id,
						type: 'geo',
						x: (i % cols) * 120,
						y: Math.floor(i / cols) * 120,
						props: { w: 100, h: 100, fill: 'solid' },
					})
				}
				editor.createShapes(shapes)
				const allIds = shapes.map((s) => s.id as TLShapeId)
				const initialIds = new Set(allIds)

				const quiet = (fn: () => void) => editor.run(fn, { history: 'ignore' })
				const warm = () => {
					editor.getCurrentPageShapesSorted()
					editor.getShapeAtPoint({ x: 50, y: 50 })
				}
				const nudgeId = pageIds[pageIds.length - 1]
				const moved = (i: number) => {
					quiet(() =>
						editor.updateShape({ id: nudgeId, type: 'geo', rotation: (i % 2) * 0.01 + 0.001 })
					)
				}
				const extraId = createShapeId('extra')
				const edited = () => {
					quiet(() => {
						if (editor.getShape(extraId)) editor.deleteShape(extraId)
						else
							editor.createShape({
								id: extraId,
								type: 'geo',
								parentId: editor.getCurrentPageId(),
								x: 90_000,
								y: 90_000,
							})
					})
				}
				const states = { Warm: warm, Moved: moved, Edited: edited }

				const times: Record<string, number> = {}
				const checks: Record<string, unknown> = {}
				const bench = (
					name: string,
					run: () => unknown,
					setup: (i: number) => void,
					teardown?: () => void
				) => {
					const samples = []
					for (let round = 0; round < 30; round++) {
						setup(round)
						const start = performance.now()
						const result = run()
						if (round >= 5) samples.push((performance.now() - start) * 1000)
						checks[name] = String(result).length > 40 ? hash(String(result)) : result
						teardown?.()
					}
					samples.sort((a, b) => a - b)
					times[name] = Number(samples[Math.floor(samples.length / 2)].toFixed(1))
				}
				const each = (
					stateNames: (keyof typeof states)[],
					fn: (state: string, setup: (i: number) => void) => void
				) => {
					for (const state of stateNames) fn(state, states[state])
				}

				const { x: hitX, y: hitY } = editor.getShapePageBounds(pageIds[0])!.center
				const hitPoint = { x: hitX, y: hitY }
				for (const [label, ids] of [
					['1', pageIds.slice(0, 1)],
					['50', pageIds.slice(0, 50)],
					['All', allIds],
				] as const) {
					editor.select(...ids)
					each(['Warm', 'Moved'], (state, setup) => {
						bench(
							`selectedAtPoint${label}${state}`,
							() => editor.getSelectedShapeAtPoint(hitPoint)?.id,
							setup
						)
					})
				}
				bench(
					'selectedAtPointAllMissMoved',
					() => editor.getSelectedShapeAtPoint({ x: 50, y: -5_000 })?.id,
					moved
				)
				editor.selectNone()

				const dragging = new DragAndDropManager(editor)
				for (const [label, ids] of [
					['1', pageIds.slice(0, 1)],
					['100', pageIds.slice(0, 100)],
					['All', allIds],
				] as const) {
					each(['Warm', 'Moved'], (state, setup) => {
						bench(
							`dragStart${label}${state}`,
							() => {
								dragging.startDraggingShapes(
									ids.map((id) => editor.getShape(id)!),
									new Vec(50, 50),
									() => {}
								)
								return (
									dragging.shapesToActuallyMove.length + ':' + dragging.shapesToActuallyMove[0].id
								)
							},
							setup,
							() => dragging.clear()
						)
					})
				}
				dragging.dispose()

				for (const [label, ids] of [
					['1', pageIds.slice(0, 1)],
					['100', pageIds.slice(0, 100)],
					['All', allIds],
				] as const) {
					each(['Moved', 'Edited'], (state, setup) => {
						bench(
							`kickoutNothing${label}${state}`,
							() => kickoutOccludedShapes(editor, ids as TLShapeId[]),
							setup
						)
					})
				}

				for (const frameCount of [1, 10]) {
					if (frameCount > frames) continue
					const ids = childIds.slice(0, frameCount).flat()
					const original = ids.map((id) => {
						const { x, y, parentId, index } = editor.getShape(id)!
						return { id, type: 'geo' as const, x, y, parentId, index }
					})
					bench(
						`kickout${ids.length}`,
						() => {
							kickoutOccludedShapes(editor, ids)
							const onPage = editor.getSortedChildIdsForParent(editor.getCurrentPageId())
							return ids.map((id) => onPage.indexOf(id) - onPage.indexOf(ids[0])).join()
						},
						() => {
							quiet(() =>
								editor.updateShapes(
									ids.map((id, i) => ({
										id,
										type: 'geo',
										x: 20_000 + (i % 30) * 50,
										y: Math.floor(i / 30) * 50,
									}))
								)
							)
						},
						() => quiet(() => editor.updateShapes(original))
					)
				}

				const newIds = Array.from({ length: 200 }, (_, i) => createShapeId('new' + i))
				const removeNew = () => quiet(() => editor.deleteShapes(newIds))
				const parents = (ids: TLShapeId[]) => ids.map((id) => editor.getShape(id)!.parentId).join()
				const frameBounds = frames ? editor.getShapePageBounds(frameIds[0])! : undefined
				const inFrame = frameBounds ? { x: frameBounds.x + 370, y: frameBounds.y + 370 } : undefined
				const emptyAt = (i: number) => ({ x: 60_000 + i * 150, y: 0 })
				bench(
					'create1Empty',
					() => (
						quiet(() => editor.createShape({ id: newIds[0], type: 'geo', ...emptyAt(0) })),
						parents(newIds.slice(0, 1))
					),
					moved,
					removeNew
				)
				bench(
					'create1OverShape',
					() => (
						quiet(() => editor.createShape({ id: newIds[0], type: 'geo', ...hitPoint })),
						parents(newIds.slice(0, 1))
					),
					moved,
					removeNew
				)
				if (inFrame) {
					bench(
						'create1InFrame',
						() => (
							quiet(() => editor.createShape({ id: newIds[0], type: 'geo', ...inFrame })),
							parents(newIds.slice(0, 1))
						),
						moved,
						removeNew
					)
				}
				bench(
					'create200Batch',
					() => {
						quiet(() =>
							editor.createShapes(
								newIds.map((id, i) => ({
									id,
									type: 'geo',
									...(inFrame && i % 2 ? inFrame : emptyAt(i)),
								}))
							)
						)
						return parents(newIds)
					},
					moved,
					removeNew
				)
				bench(
					'create200OneByOne',
					() => {
						quiet(() => {
							newIds.forEach((id, i) =>
								editor.createShape({
									id,
									type: 'geo',
									...(inFrame && i % 2 ? inFrame : emptyAt(i)),
								})
							)
						})
						return parents(newIds)
					},
					moved,
					removeNew
				)

				// Whole gestures through the tools, so the numbers include everything else they do.
				// Hover and pointer down only hit shapes that are on screen.
				const screen = (x: number, y: number) => {
					editor.setCamera({ x: 300 - x, y: 500 - y, z: 1 }, { immediate: true })
					return editor.pageToScreen({ x, y })
				}
				const removeCreated = () => {
					editor.setCurrentTool('select')
					quiet(() =>
						editor.deleteShapes(
							[...editor.getCurrentPageShapeIds()].filter((id) => !initialIds.has(id))
						)
					)
					editor.selectNone()
					editor.clearHistory()
				}
				const dragged = editor.getShape(pageIds[0])!
				bench(
					'gestureDragShape',
					() => {
						const from = screen(50, 50)
						editor.pointerDown(from.x, from.y)
						for (let i = 1; i <= 10; i++) editor.pointerMove(from.x, from.y - i * 30)
						editor.pointerUp()
						return editor.getShape(dragged.id)!.y
					},
					moved,
					() => {
						quiet(() =>
							editor.updateShape({ id: dragged.id, type: 'geo', x: dragged.x, y: dragged.y })
						)
						removeCreated()
					}
				)
				if (frames) {
					const child = editor.getShape(childIds[0][0])!
					const childCenter = editor.getShapePageBounds(child)!.center
					bench(
						'gestureDragOutOfFrame',
						() => {
							const from = screen(childCenter.x, childCenter.y)
							editor.pointerDown(from.x, from.y)
							for (let i = 1; i <= 10; i++) editor.pointerMove(from.x, from.y - i * 40)
							editor.pointerUp()
							return editor.getShape(child.id)!.parentId
						},
						moved,
						() => {
							quiet(() => {
								editor.reparentShapes([child.id], child.parentId, child.index)
								editor.updateShape({ id: child.id, type: 'geo', x: child.x, y: child.y })
							})
							removeCreated()
						}
					)
				}
				for (const [label, at] of [
					['Empty', { x: 50, y: -5_000 }],
					['InFrame', inFrame],
				] as const) {
					if (!at) continue
					bench(
						`gestureDrawGeo${label}`,
						() => {
							editor.setCurrentTool('geo')
							const from = screen(at.x, at.y)
							editor.pointerDown(from.x, from.y)
							editor.pointerMove(from.x + 20, from.y + 20)
							editor.pointerUp()
							return editor.getOnlySelectedShape()?.parentId
						},
						moved,
						removeCreated
					)
					bench(
						`gestureDrawStroke${label}`,
						() => {
							editor.setCurrentTool('draw')
							const from = screen(at.x, at.y)
							editor.pointerDown(from.x, from.y)
							for (let i = 1; i <= 20; i++) editor.pointerMove(from.x + i, from.y + (i % 5))
							editor.pointerUp()
							return [...editor.getCurrentPageShapeIds()]
								.filter((id) => !initialIds.has(id))
								.map((id) => editor.getShape(id)!.parentId)
								.join()
						},
						moved,
						removeCreated
					)
				}

				process.stdout.write(JSON.stringify({ page: page.name, size, times, checks }) + '\n')
			} finally {
				editor.dispose()
			}
		}, 600_000)
	}
})

function hash(text: string) {
	let h = 0
	for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
	return h
}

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
