import { setTimeout as wait } from 'node:timers/promises'
import type { Browser, CDPSession, Page } from '@playwright/test'
import type { Editor, TLShapeId } from 'tldraw'
import { HeavyBoardGenerator } from '../e2e/fixtures/heavy-board-generator'
import { frameStats, median, validate, type Workload } from './report'

declare const editor: Editor
const target = 'shape:bench'
export const viewport = { width: 1280, height: 720 }
export const steps = 90
// Pointer scenarios press on the target and drag it, or one of the selection's handles. Hovering
// moves the pointer without pressing. Selecting clicks a different shape at each step.
const handles = { drag: null, resize: 'bottom_right', rotate: 'bottom_right_rotate' } as const
const gesture = (scenario: string) =>
	scenario.replace('-many', '') as 'pan' | 'zoom' | 'hover' | 'select' | keyof typeof handles
const interactions = { drag: 'translating', resize: 'resizing', rotate: 'rotating' } as const
const usesPointer = (scenario: string) => Object.hasOwn(handles, gesture(scenario))

export async function setup(browser: Browser, url: string, w: Workload) {
	const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
	const errors: string[] = []
	page.on('pageerror', (e) => errors.push(e.message))
	page.on('crash', () => errors.push('Renderer crashed'))
	// tsx inserts this helper into functions serialized by Playwright, including the seeded generator.
	await page.addInitScript('window.__name = fn => fn')
	await page.goto(url + '/end-to-end')
	await page.locator('.tl-canvas').waitFor()
	await page.evaluate(() =>
		editor.user.updateUserPreferences({ animationSpeed: 0, isSnapMode: false })
	)
	await new HeavyBoardGenerator(page).setupStressTestBoard(w.size)
	const minimap = page.getByTestId('minimap.canvas')
	if ((await minimap.isVisible()) !== w.minimap)
		await page.getByTestId('minimap.toggle-button').click()
	await minimap.waitFor({ state: w.minimap ? 'visible' : 'hidden' })
	const drag = usesPointer(w.scenario)
	const board = await page.evaluateHandle(
		async ({ target, drag, many, size, handle, select }) => {
			if (editor.getCurrentPageShapeIds().size !== size) throw Error('Board size mismatch')
			editor.selectNone()
			if (drag) {
				// A solid topmost target gives every board the same starting hit point.
				editor.deleteShapes(['shape:0' as TLShapeId])
				editor.createShape({
					id: target as TLShapeId,
					type: 'geo',
					x: 1450,
					y: 1200,
					props: { w: 100, h: 100, fill: 'solid' },
				})
			}
			await document.fonts.ready
			const ids = drag ? [target as TLShapeId] : []
			if (many) for (let i = 1; i < 100; i++) ids.push(('shape:' + i) as TLShapeId)
			const originals = ids.map((id) => editor.getShape(id)!)
			const transform = (id: TLShapeId) => {
				const { x, y, rotation, props } = editor.getShape(id)!
				return JSON.stringify([x, y, rotation, props])
			}
			const before = new Map(ids.map((id) => [id, transform(id)]))
			return {
				reset() {
					editor.selectNone()
					if (originals.length) {
						editor.updateShapes(originals)
						editor.select(...ids)
					}
				},
				// The page point to press so the hit test lands on the handle rather than a neighbour.
				pressPoint() {
					if (!handle) return { x: 1500, y: 1250 }
					const util = editor.overlays.getOverlayUtil('selection_foreground') as any
					const overlay = util.getOverlays().find((o: any) => o.id === 'selection_fg:' + handle)
					if (!overlay) throw Error('Missing selection handle ' + handle)
					const point = { ...util.getGeometry(overlay).center }
					const bounds = editor.getSelectionPageBounds()!
					const out = handle.endsWith('_rotate') ? 1 : -1
					const dx = point.x - bounds.center.x
					const dy = point.y - bounds.center.y
					const len = Math.hypot(dx, dy) || 1
					for (let i = 0; i < 20; i++) {
						if (editor.overlays.getOverlayAtPoint(point)?.id === overlay.id) return point
						point.x += (out * dx) / len
						point.y += (out * dy) / len
					}
					throw Error('Could not reach selection handle ' + handle)
				},
				// Shapes on screen that a click at their centre selects, alternating between the ends of
				// the view so consecutive clicks are too far apart to count as a double click.
				clickPoints(count: number) {
					const view = editor.getViewportScreenBounds()
					const inset = 100
					const points: { x: number; y: number }[] = []
					for (const shape of editor.getCurrentPageShapesSorted()) {
						if (editor.isShapeHidden(shape) || shape.parentId !== editor.getCurrentPageId())
							continue
						const center = editor.getShapePageBounds(shape)!.center
						if (editor.getShapeAtPoint(center, { hitInside: true })?.id !== shape.id) continue
						const screen = editor.pageToScreen(center)
						if (
							screen.x < view.minX + inset ||
							screen.x > view.maxX - inset ||
							screen.y < view.minY + inset ||
							screen.y > view.maxY - inset
						)
							continue
						points.push({ x: screen.x, y: screen.y })
					}
					if (points.length < 10) throw Error('Too few shapes to click: ' + points.length)
					points.sort((a, b) => a.x - b.x)
					const order: { x: number; y: number }[] = []
					for (let i = 0; order.length < count; i++) {
						const j = Math.floor(i / 2) % Math.floor(points.length / 2)
						order.push(i % 2 ? points[points.length - 1 - j] : points[j])
					}
					return order
				},
				valid() {
					if (select)
						return (
							editor.getCurrentPageShapeIds().size === size &&
							editor.getSelectedShapeIds().length === 1 &&
							editor.getEditingShapeId() === null
						)
					return (
						editor.getCurrentPageShapeIds().size === size &&
						editor.getSelectedShapeIds().length === ids.length &&
						ids.every(
							(id) => editor.getSelectedShapeIds().includes(id) && transform(id) !== before.get(id)
						)
					)
				},
			}
		},
		{
			target,
			drag,
			many: w.scenario.endsWith('-many'),
			size: w.size,
			handle: drag ? handles[gesture(w.scenario) as keyof typeof handles] : null,
			select: w.scenario === 'select',
		}
	)
	const session = await page.context().newCDPSession(page)
	await session.send('Performance.enable')
	return {
		page,
		session,
		async run() {
			await page.bringToFront()
			await page.mouse.move(640, 360)
			const idle = await board.evaluate(async (board, zoom) => {
				board.reset()
				editor.setCamera({ x: 0, y: 0, z: zoom ? 0.25 : 1 })
				// The pointer rests at the centre of the viewport, over the target or handle.
				editor.centerOnPoint(board.pressPoint())
				await document.fonts.ready
				const times: number[] = []
				while (times.length < 30) {
					const time = await new Promise<number>((r) => requestAnimationFrame(r))
					if (!times.length || time > times[times.length - 1]) times.push(time)
				}
				return times.slice(6).map((t, i) => t - times[i + 5])
			}, w.scenario === 'zoom')
			const budgetMs = median(idle)
			const kind = gesture(w.scenario)
			const clicks =
				kind === 'select' ? await board.evaluate((board, n) => board.clickPoints(n), steps) : []
			const tracker = await page.evaluateHandle(startTracking, {
				target,
				scenario: w.scenario,
				name:
					kind === 'pan' || kind === 'zoom' || kind === 'hover' || kind === 'select'
						? null
						: interactions[kind],
			})
			const before = await counters(session)
			await interact(page, session, w, clicks)
			await page.evaluate(
				() =>
					new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
			)
			const after = await counters(session)
			const data = await tracker.evaluate((t) => t.stop())
			await tracker.dispose()
			const ok = await board.evaluate((board) => board.valid())
			if (!ok || (await minimap.isVisible()) !== w.minimap || errors.length)
				throw Error('Invalid board, selection or browser errors ' + errors.join(', '))
			const ms = (name: string) => (after[name] - before[name]) * 1000
			const sample = {
				...data,
				idle,
				metrics: {
					...frameStats(data.frames, budgetMs),
					budgetMs,
					cpuMs: ms('ThreadTime'),
					scriptMs: ms('ScriptDuration'),
					layoutMs: ms('LayoutDuration'),
					styleMs: ms('RecalcStyleDuration'),
					durationMs: ms('Timestamp'),
					...data.metrics,
					longFrames: data.longFrames.length,
					heapStartMiB: before.JSHeapUsedSize / 1048576,
					heapEndMiB: after.JSHeapUsedSize / 1048576,
				},
			}
			validate(sample)
			return sample
		},
	}
}

async function counters(session: CDPSession) {
	const { metrics } = await session.send('Performance.getMetrics')
	return Object.fromEntries(metrics.map((m) => [m.name, m.value]))
}

async function interact(
	page: Page,
	session: CDPSession,
	w: Workload,
	clicks: { x: number; y: number }[]
) {
	if (w.scenario === 'select') {
		// One at a time: overlapping clicks would interleave presses and releases into drags.
		const start = Date.now()
		for (let i = 0; i < clicks.length; i++) {
			const due = start + ((i + 1) / clicks.length) * 1500 - Date.now()
			if (due > 0) await wait(due)
			await page.mouse.click(clicks[i].x, clicks[i].y)
		}
		return
	}
	const drag = usesPointer(w.scenario)
	const hover = w.scenario === 'hover'
	if (drag) await page.mouse.down()
	// Waiting for each wheel acknowledgement limits Chrome to roughly 30 inputs per second.
	await Promise.all(
		Array.from({ length: steps }, async (_, index) => {
			const i = index + 1
			const t = i / steps
			await wait(t * 1500)
			if (hover)
				// Several passes across the viewport, crossing many shapes without pressing.
				await page.mouse.move(
					640 + 560 * Math.sin(t * 6 * Math.PI),
					360 + 300 * Math.sin(t * 2 * Math.PI)
				)
			else if (drag)
				await page.mouse.move(
					640 + 180 * Math.sin(t * 2.5 * Math.PI),
					360 + 90 * Math.sin(t * 4 * Math.PI)
				)
			else {
				const zoom = w.scenario === 'zoom'
				await session.send('Input.dispatchMouseEvent', {
					type: 'mouseWheel',
					x: 640,
					y: 360,
					modifiers: zoom ? 2 : 0,
					deltaX: zoom ? 0 : 30 * Math.cos(t * 2 * Math.PI),
					deltaY: zoom ? (t < 0.5 ? -6 : 5) : 24 * Math.sin(t * 2 * Math.PI),
				})
			}
		})
	)
	if (drag) await page.mouse.up()
}

function startTracking({
	target,
	scenario,
	name,
}: {
	target: string
	scenario: string
	name: string | null
}) {
	performance.mark('bench-start')
	const drag = name !== null
	// Hovering and selecting have no editor performance event: each change of hovered or selected
	// shape counts as one.
	const hover = scenario === 'hover'
	const select = scenario === 'select'
	const events: unknown[] = []
	const unsubscribe =
		hover || select
			? () => {}
			: drag
				? editor.performance.on('interaction-end', (e) => {
						if (e.name === name) events.push(e)
					})
				: editor.performance.on('camera-end', (e) => {
						if (e.type === (scenario === 'zoom' ? 'zooming' : 'panning')) events.push(e)
					})
	const frames: number[] = [],
		longFrames: number[] = []
	const observer = new PerformanceObserver((list) =>
		longFrames.push(...list.getEntries().map((e) => e.duration))
	)
	observer.observe({ type: 'long-animation-frame' })
	let inputs = 0,
		updates = 0,
		last = 0,
		raf = 0
	const count = () => {
		inputs++
	}
	const input = select ? 'pointerdown' : drag || hover ? 'pointermove' : 'wheel'
	window.addEventListener(input, count, true)
	const state = () => {
		if (scenario === 'zoom') return { x: editor.getZoomLevel(), y: 0 }
		if (hover) return { x: 0, y: 0, hovered: editor.getHoveredShapeId() }
		if (select) return { x: 0, y: 0, selected: editor.getSelectedShapeIds().join() }
		if (!drag) return editor.getCamera()
		const { x, y, rotation, props } = editor.getShape(target as TLShapeId)!
		return { x, y, rotation, props }
	}
	const changed = (a: ReturnType<typeof state>, b: ReturnType<typeof state>) =>
		a.x !== b.x || a.y !== b.y || JSON.stringify(a) !== JSON.stringify(b)
	let previous = state()
	const visible = () => editor.getCurrentPageShapeIds().size - editor.getNotVisibleShapes().size
	let minVisible = visible(),
		maxVisible = minVisible
	const tick = (time: number) => {
		if (time <= last) {
			raf = requestAnimationFrame(tick)
			return
		}
		if (last) frames.push(time - last)
		last = time
		const current = state()
		if (changed(current, previous)) {
			updates++
			if (hover || select) events.push(current)
			previous = current
		}
		const n = visible()
		minVisible = Math.min(minVisible, n)
		maxVisible = Math.max(maxVisible, n)
		raf = requestAnimationFrame(tick)
	}
	raf = requestAnimationFrame(tick)
	return {
		async stop() {
			performance.measure('canvas interaction', 'bench-start')
			cancelAnimationFrame(raf)
			window.removeEventListener(input, count, true)
			longFrames.push(...observer.takeRecords().map((e) => e.duration))
			observer.disconnect()
			// Camera sessions end after a 50 ms debounce. Keep that idle time outside the sample.
			await new Promise((r) => setTimeout(r, 100))
			for (let i = 0; !events.length && i < 20; i++) await new Promise((r) => setTimeout(r, 50))
			unsubscribe()
			return { frames, longFrames, events, metrics: { inputs, updates, minVisible, maxVisible } }
		},
	}
}
