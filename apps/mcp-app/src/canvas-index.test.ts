/**
 * The canvas index and LegacyCanvasExport against the real worker under wrangler dev,
 * plus the guarantee that matters more: saving and exec answer exactly as before.
 *
 * Each test opens its own sessions because the worker rate-limits 30 MCP requests a
 * minute per session.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { computeExecKey } from './shared/exec-key'
import {
	MINIMAL_FIXTURES,
	initSession,
	mcpPost,
	parseSSEResult,
	startWranglerDev,
	type WranglerDevHandle,
} from './wrangler-dev-harness'

const ADMIN_TOKEN = 'test-admin-token'

// wrangler dev keeps object storage in .wrangler/state between runs, so a fixed canvasId
// would find the previous run's copies.
const run = crypto.randomUUID().slice(0, 8)
const canvas = (name: string) => `${name}-${run}`

describe('canvas index and legacy canvas export', () => {
	const port = 9300 + (process.pid % 500)
	let server: WranglerDevHandle | null = null
	const base = () => server!.base
	let requestId = 10

	beforeAll(async () => {
		server = await startWranglerDev({
			port,
			vars: { MCP_ADMIN_TOKEN: ADMIN_TOKEN },
			fixtures: MINIMAL_FIXTURES,
		})
	}, 90_000)

	afterAll(() => server?.stop())

	async function callTool(sessionId: string, name: string, args: Record<string, unknown>) {
		const res = await mcpPost(
			base(),
			{
				jsonrpc: '2.0',
				id: requestId++,
				method: 'tools/call',
				params: { name, arguments: args },
			},
			sessionId
		)
		expect(res.status).toBe(200)
		return parseSSEResult(await res.text()).result
	}

	function shape(id: string, x = 0) {
		return { id: `shape:${id}`, type: 'geo', x, y: 0, props: { w: 10, h: 10 } }
	}

	async function save(
		sessionId: string,
		checkpointId: string,
		shapes: unknown[],
		canvasId?: string
	) {
		return callTool(sessionId, 'save_checkpoint', {
			checkpointId,
			shapesJson: JSON.stringify(shapes),
			...(canvasId ? { canvasId } : {}),
		})
	}

	async function legacyCanvas(canvasId: string): Promise<any[]> {
		const res = await fetch(`${base()}/admin/legacy-canvas?canvasId=${canvasId}`, {
			signal: AbortSignal.timeout(20_000),
		})
		expect(res.status).toBe(200)
		return res.json()
	}

	/** The index is written beside the save, so poll until it shows up. */
	async function waitForLegacyCanvas(canvasId: string, count: number): Promise<any[]> {
		const deadline = Date.now() + 10_000
		for (;;) {
			const found = await legacyCanvas(canvasId)
			if (found.length === count) return found
			if (Date.now() > deadline) {
				throw new Error(`expected ${count} copies of ${canvasId}, got ${found.length}`)
			}
			await new Promise((r) => setTimeout(r, 200))
		}
	}

	async function objectId(sessionId: string): Promise<string> {
		const res = await fetch(`${base()}/admin/do-id?session=${sessionId}`)
		return res.text()
	}

	function backfill(body: unknown, token = ADMIN_TOKEN) {
		return fetch(`${base()}/admin/canvas-index/backfill`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(20_000),
		})
	}

	test('save_checkpoint answers exactly as before', async () => {
		const sessionId = await initSession(base(), 'canvas-index')
		const result = await save(sessionId, 'cp-1', [shape('a')], canvas('savesame'))
		expect(result).toEqual({
			content: [{ type: 'text', text: 'Saved 1 shape(s), 0 asset(s).' }],
			structuredContent: {
				checkpointId: 'cp-1',
				sessionId: expect.any(String),
				shapesCount: 1,
				assetsCount: 0,
			},
		})
	}, 30_000)

	test('the tool list is unchanged', async () => {
		const sessionId = await initSession(base(), 'canvas-index')
		const res = await mcpPost(
			base(),
			{ jsonrpc: '2.0', id: requestId++, method: 'tools/list', params: {} },
			sessionId
		)
		const { tools } = parseSSEResult(await res.text()).result
		expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
			'_exec_callback',
			'_get_canvas_state',
			'exec',
			'read_checkpoint',
			'save_checkpoint',
			'search',
		])
		const exec = tools.find((t: { name: string }) => t.name === 'exec')
		expect(Object.keys(exec.inputSchema.properties).sort()).toEqual(['canvasId', 'code'])
		expect(exec.inputSchema.required).toEqual(['code'])
	}, 30_000)

	test('exec on an existing canvas still restores it and returns the widget result', async () => {
		const sessionId = await initSession(base(), 'canvas-index')
		const canvasId = canvas('execcanv')
		await save(sessionId, 'cp-exec', [shape('a'), shape('b', 50)], canvasId)

		// The widget's first call on an existing canvas: fetch its state.
		const state = await callTool(sessionId, '_get_canvas_state', { canvasId })
		expect(JSON.parse(state.content[0].text)).toEqual({
			checkpointId: 'cp-exec',
			shapes: [shape('a'), shape('b', 50)],
			assets: [],
			bindings: [],
		})

		// Then exec waits for the widget's callback, which it gets on the same session.
		const code = 'return 42'
		const exec = callTool(sessionId, 'exec', { code, canvasId })
		await new Promise((r) => setTimeout(r, 300))
		const callback = await callTool(sessionId, '_exec_callback', {
			channel: 'exec',
			execKey: await computeExecKey(code, canvasId),
			result: { success: true, result: 42, canvasId },
		})
		expect(JSON.parse(callback.content[0].text)).toEqual({ ok: true })
		expect(await exec).toEqual({
			content: [
				{
					type: 'text',
					text: `Code executed successfully on canvas. Return value:\n42\n\nCanvas ID: ${canvasId} — to edit this canvas again, pass this as the canvasId parameter.`,
				},
			],
			structuredContent: { canvasId },
		})
	}, 30_000)

	test('saving a canvas indexes it, and the export returns the latest checkpoint', async () => {
		const sessionId = await initSession(base(), 'canvas-index')
		const canvasId = canvas('idx00001')
		await save(sessionId, 'cp-1', [shape('a')], canvasId)
		const [first] = await waitForLegacyCanvas(canvasId, 1)
		expect(first).toEqual({
			sessionObjectId: await objectId(sessionId),
			checkpointId: 'cp-1',
			savedAt: expect.any(Number),
			shapes: [shape('a')],
			assets: [],
			bindings: [],
		})

		await save(sessionId, 'cp-2', [shape('a'), shape('b', 50)], canvasId)
		const found = await legacyCanvas(canvasId)
		expect(found).toHaveLength(1)
		expect(found[0].checkpointId).toBe('cp-2')
		expect(found[0].shapes).toEqual([shape('a'), shape('b', 50)])
	}, 30_000)

	test('the same canvasId in two sessions returns both copies, newest first', async () => {
		const canvasId = canvas('idx00002')
		const older = await initSession(base(), 'canvas-index')
		await save(older, 'cp-old', [shape('old')], canvasId)
		await waitForLegacyCanvas(canvasId, 1)
		const newer = await initSession(base(), 'canvas-index')
		await save(newer, 'cp-new', [shape('new')], canvasId)
		const found = await waitForLegacyCanvas(canvasId, 2)
		expect(found.map((c) => c.checkpointId)).toEqual(['cp-new', 'cp-old'])
		expect(found.map((c) => c.sessionObjectId)).toEqual([
			await objectId(newer),
			await objectId(older),
		])
	}, 30_000)

	test('a canvas nobody saved exports nothing', async () => {
		expect(await legacyCanvas(canvas('nosuchcv'))).toEqual([])
	}, 30_000)

	test('backfill indexes a session again without duplicating it', async () => {
		const sessionId = await initSession(base(), 'canvas-index')
		await save(sessionId, 'cp-1', [shape('a')], canvas('idx00003'))
		await save(sessionId, 'cp-2', [shape('b')], canvas('idx00004'))
		await waitForLegacyCanvas(canvas('idx00003'), 1)

		const id = await objectId(sessionId)
		const res = await backfill({ objectIds: [id] })
		expect(res.status).toBe(200)
		expect(await res.json()).toEqual({ results: [{ objectId: id, canvases: 2 }] })
		expect(await legacyCanvas(canvas('idx00003'))).toHaveLength(1)
		expect(await legacyCanvas(canvas('idx00004'))).toHaveLength(1)
	}, 30_000)

	test('backfill skips an object that was never a session', async () => {
		const id = await objectId(`never-a-session-${run}`)
		const res = await backfill({ objectIds: [id] })
		expect(await res.json()).toEqual({ results: [{ objectId: id, canvases: 0 }] })
	}, 30_000)

	test('backfill needs the admin token and a bounded list of ids', async () => {
		expect((await backfill({ objectIds: [] }, 'wrong')).status).toBe(401)
		expect((await backfill({ objectIds: 'nope' })).status).toBe(400)
		expect((await backfill({ objectIds: Array(101).fill('x') })).status).toBe(400)
		const res = await backfill({ objectIds: ['not-an-object-id'] })
		const body = (await res.json()) as { results: unknown[] }
		expect(body.results[0]).toEqual({
			objectId: 'not-an-object-id',
			error: expect.any(String),
		})
	}, 30_000)
})
