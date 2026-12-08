import {
	PageSelector,
	TabRenderReadRequest,
	TabRenderRequest,
	TabRenderScreenshotRequest,
	ThumbnailShapeMeasurement,
	findMcpPage,
	toShapeMeasurements,
} from '@tldraw/dotcom-shared'
import { RoomSnapshot } from '@tldraw/sync-core'
import { isPage } from '@tldraw/tlschema'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MCP_SEARCH_PER_USER_RATE_LIMIT } from '../../config'
import { TabRenderOutcome } from '../../tabRenderBroker'
import { Environment } from '../../types'
import { getAdminEmail, hasReadAccessToFile } from '../../utils/tla/getAuth'
import {
	CLUSTER_INFO_MAX_IDS,
	COMMENT_QUEUED_NOTE,
	encodeCommentThreadCursor,
	McpBoardUser,
	parseBoardInfoInput,
	parseClusterInfoInput,
	parseClusterScreenshotInput,
	encodePageInfoCursor,
	parsePageInfoInput,
	getSnapshotOutline,
	readSnapshotPage,
} from './boardTools'
import { createBoardForUser } from './createBoard'
import { getPublishedFileInfo, getPublishedRoomSnapshot } from './getPublishedFile'
import { getSharedFileInfo, getSharedFileRoomSnapshot } from './getSharedFile'
import { listWorkspacesForUser } from './listWorkspaces'
import { authenticateMcpRequest } from './mcpAuth'
import { addImageForUser, createImageUpload } from './mcpImages'
import {
	getMcpAgentClient,
	normalizeMcpClient,
	resetRateLimitFallbackForTests,
	mcpServer,
} from './mcpServer'
import { readMentionableUsers, readPageCommentRows, writeCommentForUser } from './pageComments'
import { renameBoardForUser } from './renameBoard'
import {
	blobValuesOf,
	datapointsNamed,
	failureBlobsOf,
	makeFakeFileDurableObjectNamespace,
	makeFakeRoomsBucket,
	makeFakeThumbnailsBucket,
	blobsWithPrefix,
	makeScreenshotTestEnv,
	makeSnapshot,
} from './screenshotTestHelpers'
import { searchAccessibleBoards } from './searchBoards'

vi.mock('./getPublishedFile', () => ({
	getPublishedFileInfo: vi.fn(),
	getPublishedRoomSnapshot: vi.fn(),
}))

// Keep the real isFileAnonymouslyViewable so the route's share gate is exercised for real; only the
// DB/R2 lookups are mocked.
vi.mock('./getSharedFile', async (importOriginal) => ({
	...(await importOriginal<typeof import('./getSharedFile')>()),
	getSharedFileInfo: vi.fn(),
	getSharedFileRoomSnapshot: vi.fn(),
}))

// The board access check is a Postgres read. Mocked here so these tests stay about what the tools do
// with the answer; the check's own logic and the auth layer's are covered in getAuth and mcpAuth.
vi.mock('../../utils/tla/getAuth', () => ({
	hasReadAccessToFile: vi.fn(),
	getAdminEmail: vi.fn(async () => null),
}))

// The check hands back the row it read, so the resolution re-applies the gate to it rather than
// dialling Postgres for the same row again. The granted row is derived from the id asked about, so it
// stays consistent with the board under test the way the real one would.
function grantReadAccess(name = 'My Board') {
	vi.mocked(hasReadAccessToFile).mockImplementation(async (_env, _userId, fileId) => ({
		ok: true,
		file: { id: fileId, name, shared: true, isDeleted: false },
	}))
}

function mockSharedBoard(snapshot = makeSnapshot(PAGES)) {
	grantReadAccess()
	vi.mocked(getSharedFileInfo).mockResolvedValue({ id: 'abc', shared: true, isDeleted: false })
	vi.mocked(getSharedFileRoomSnapshot).mockResolvedValue(snapshot)
}

function denyReadAccess() {
	vi.mocked(hasReadAccessToFile).mockResolvedValue({ ok: false })
}

// Same for authentication: every case below runs as an already-authorized caller, and the token and
// flag handling that produces that verdict is covered in mcpAuth.test.ts. The user id is read back
// off the request so a test can act as more than one caller — which the per-user rate limit needs.
vi.mock('./mcpAuth', () => ({ authenticateMcpRequest: vi.fn() }))

vi.mock('./searchBoards', () => ({ searchAccessibleBoards: vi.fn() }))

// The database half is covered in createBoard.test.ts; these tests are about the dispatch around it.
vi.mock('./createBoard', () => ({ createBoardForUser: vi.fn() }))
vi.mock('./listWorkspaces', () => ({ listWorkspacesForUser: vi.fn() }))
vi.mock('./renameBoard', () => ({ renameBoardForUser: vi.fn() }))
// Postgres and the file's Durable Object are covered in pageComments.test.ts and
// mcpCommentWrite.test.ts; these tests are about the dispatch around them.
vi.mock('./pageComments', () => ({
	readPageCommentRows: vi.fn(),
	writeCommentForUser: vi.fn(),
	readMentionableUsers: vi.fn(async () => []),
}))

// The upload route, the fetch and the room write are covered in mcpImages.test.ts and
// mcpImage.test.ts; these tests are about the dispatch around them.
vi.mock('./mcpImages', () => ({ addImageForUser: vi.fn(), createImageUpload: vi.fn() }))

beforeEach(() => {
	vi.mocked(authenticateMcpRequest).mockImplementation(async (request: any) => ({
		ok: true,
		userId: request.headers.get('x-test-user') ?? 'user_default',
		clientId: request.headers.get('x-test-client') ?? null,
	}))
	// Not the caller's file unless a test says otherwise, which leaves published boards as the default
	// way a board resolves — the same starting point these tests had before the access check existed.
	denyReadAccess()
})

afterEach(() => {
	vi.useRealTimers()
	vi.clearAllMocks()
	resetRateLimitFallbackForTests()
})

const PAGES = [
	{ id: 'page:a', name: 'Cover', index: 'a1', shapes: 2 },
	{ id: 'page:b', name: 'Ideas', index: 'a2', shapes: 1 },
	{ id: 'page:c', name: 'Blank', index: 'a3', shapes: 0 },
]

// The MCP tests assert the render URL against a render origin that is deliberately not the client's
// real origin, so pin a distinct one here rather than using the shared default. THUMBNAILS holds
// render-token records.
// The clustering tools measure the page in a render before they can group anything, so the fake
// browser plays the render page's part and posts a measure result.
let requestId = 0

function makeEnv({
	tab = openTab(),
	boardUsers = [],
	...overrides
}: Partial<Record<string, unknown>> & { tab?: FakeTab; boardUsers?: McpBoardUser[] } = {}) {
	return makeScreenshotTestEnv({
		MCP_SCREENSHOT_RENDER_ORIGIN: 'https://render.example',
		THUMBNAILS: makeFakeThumbnailsBucket(),
		ROOMS: makeFakeRoomsBucket(),
		TLDR_DOC: makeFakeFileDurableObjectNamespace(tab, {
			getMcpBoardUsers: async () => ({ status: 'ok', users: boardUsers, anonymousViewers: 0 }),
			readMcpBoardOutline: readOutlineInRoom,
		}),
		...overrides,
	})
}

type FakeTab = { closed?: boolean } & ReturnType<
	typeof vi.fn<(userId: string, request: TabRenderRequest) => Promise<TabRenderOutcome>>
>

const PNG = 'iVBORw0KGgoTAB'

// A tab with the board open, which is what every tool that needs an editor runs against now.
function openTab(shapes: Record<string, ThumbnailShapeMeasurement> = {}): FakeTab {
	return vi.fn(async (_userId: string, request: TabRenderRequest): Promise<TabRenderOutcome> => {
		switch (request.mode) {
			case 'read':
				return readInTab(request, shapes)
			case 'screenshot':
				return { status: 'captured', base64: PNG }
			case 'apply_ops':
				return {
					status: 'applied',
					pageId: 'page:a',
					pageName: 'Cover',
					result: { batchId: 'batch', applied: request.ops.length, errors: [] },
				}
			case 'user_state':
				return {
					status: 'user_state',
					pageId: 'page:a',
					pageName: 'Cover',
					selectedShapeIds: ['shape:picked'],
					viewport: { x: 0, y: 0, w: 1000, h: 800 },
				}
		}
	})
}

// What the room's storage holds is the same snapshot mock the tab reads.
async function readOutlineInRoom({ page }: { page: PageSelector | null }) {
	const snapshot = await getSharedFileRoomSnapshot({} as Environment, 'abc', { access: 'render' })
	if (!snapshot) return { ok: false, reason: 'board_empty' }
	return { ok: true, outline: getSnapshotOutline(snapshot, page) }
}

// What the tab would read, worked out from the board the test mocked: the same snapshot mock the
// persisted read uses stands in for the tab's store.
async function readInTab(
	request: TabRenderReadRequest,
	shapes: Record<string, ThumbnailShapeMeasurement>
): Promise<TabRenderOutcome> {
	const snapshot = (await getSharedFileRoomSnapshot({} as Environment, 'abc', {
		access: 'render',
	})) as RoomSnapshot
	const lookup = findMcpPage(snapshot.documents.map((d) => d.state).filter(isPage), request.page)
	if (!lookup.ok) {
		return { status: 'page_not_found', reason: lookup.reason, pageCount: lookup.pageCount }
	}
	const read = readSnapshotPage(
		snapshot,
		request.page,
		toShapeMeasurements(shapes),
		request.clusterIds
	)
	if (!read.ok) throw new Error('expected the page to read')
	return { status: 'page_read', read: read.read }
}

function tabAnswering(outcome: TabRenderOutcome): FakeTab {
	const tab: FakeTab = vi.fn(async () => outcome)
	tab.closed = outcome.status === 'no_tab'
	return tab
}

// `userId` is who the mocked auth layer will report for this request — the key the per-user rate
// limits and the board access check both work from.
function makeRpcRequest(
	method: string,
	params?: unknown,
	{
		userAgent,
		userId = 'user_default',
		clientId,
		headers = {},
	}: {
		userAgent?: string
		userId?: string
		clientId?: string
		headers?: Record<string, string>
	} = {}
) {
	return new Request('https://sync.tldraw.xyz/app/mcp', {
		method: 'POST',
		headers: {
			'cf-connecting-ip': `203.0.113.${++requestId}`,
			'x-test-user': userId,
			...(clientId ? { 'x-test-client': clientId } : {}),
			...(userAgent ? { 'user-agent': userAgent } : {}),
			...headers,
		},
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
	}) as any
}

function makeToolCall(name: string, args: object, userId = 'user_default') {
	return makeRpcRequest('tools/call', { name, arguments: args }, { userId })
}

const MODERN_VERSION = '2026-07-28'
const LEGACY_VERSION = '2025-11-25'

// A 2026-07-28 request: version on every request, method and tool name mirrored into headers.
// `headers` overrides let a test break one of those mirrors on purpose.
function makeModernRpcRequest(
	method: string,
	params?: object,
	{
		version = MODERN_VERSION,
		headers = {},
	}: { version?: string; headers?: Record<string, string> } = {}
) {
	const name = (params as { name?: string } | undefined)?.name
	return new Request('https://sync.tldraw.xyz/app/mcp', {
		method: 'POST',
		headers: {
			'cf-connecting-ip': `203.0.113.${++requestId}`,
			'mcp-protocol-version': version,
			'mcp-method': method,
			...(name ? { 'mcp-name': name } : {}),
			...headers,
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: 1,
			method,
			params: {
				...params,
				_meta: { 'io.modelcontextprotocol/protocolVersion': version },
			},
		}),
	}) as any
}

async function rpcResult(response: Response) {
	return ((await response.json()) as any).result
}

async function rpcError(response: Response) {
	return ((await response.json()) as any).error
}

// `userId` is who the mocked auth layer will report for this request — the key the per-user rate
// limits and the board access check both work from. Defaulted, so only tests that care about
// caller identity have to name one.
async function callTool(name: string, args: object, env = makeEnv(), userId = 'user_default') {
	return rpcResult(await mcpServer(makeToolCall(name, args, userId), env))
}

// Kept as an alias so the pre-merge assertions that read a result off a raw response still read
// naturally alongside main's rpcResult/rpcError pair.
const resultOf = rpcResult

function mockPublishedBoard(snapshot = makeSnapshot(PAGES)) {
	// clearAllMocks (afterEach) resets call history but not mockResolvedValue, so a shared-file
	// result set by an earlier test would leak in and make this published board resolve as a
	// shared file (then hit env.ROOMS). Explicitly clear it: a published board has no shared row.
	vi.mocked(getSharedFileInfo).mockResolvedValue(null)
	vi.mocked(getPublishedFileInfo).mockResolvedValue({
		id: 'file-1',
		published: true,
		lastPublished: 1751234567890,
	})
	vi.mocked(getPublishedRoomSnapshot).mockResolvedValue(snapshot)
}

// Cluster ids are content-derived hashes and every fixture board shares one snapshot, so an id
// fetched once names the same cluster on every board. Fetched by a helper user where the test is
// about budgets, so the lookup spends nobody's budget but the helper's.
async function firstClusterId(env: Environment, userId: string, boardId: string, page?: unknown) {
	const pageResult = await callTool('get_page_info', { boardId, page }, env, userId)
	return JSON.parse(pageResult.content[0].text).clusters[0].id as string
}

describe('tool inputs', () => {
	it('reads a get_page_info cursor, and refuses one it cannot use', () => {
		const page = { kind: 'id', id: 'page:b' } as const
		const cursor = encodePageInfoCursor(40, page)
		expect(parsePageInfoInput({ boardId: 'abc', page: 'page:b', cursor }).cursor).toBe(40)
		expect(() => parsePageInfoInput({ boardId: 'abc', page: 'page:c', cursor })).toThrow(
			'cursor is from a different page'
		)
		for (const bad of ['not base64!', btoa('x:y'), btoa('12'), 12]) {
			expect(() => parsePageInfoInput({ boardId: 'abc', cursor: bad })).toThrow(
				'cursor is not valid'
			)
		}
	})

	it('parses board and page selectors', () => {
		expect(parseBoardInfoInput({ boardId: 'abc' })).toEqual({ boardId: 'abc' })
		expect(parsePageInfoInput({ boardId: 'abc' })).toEqual({
			boardId: 'abc',
			page: { kind: 'ordinal', ordinal: 0 },
			cursor: null,
		})
		expect(parsePageInfoInput({ boardId: 'abc', page: 'page:b' })).toEqual({
			boardId: 'abc',
			page: { kind: 'id', id: 'page:b' },
			cursor: null,
		})
		expect(() => parsePageInfoInput({ boardId: 'abc', page: -1 })).toThrow('page must be')
		expect(() => parsePageInfoInput({ boardId: 'abc', page: 1.5 })).toThrow('page must be')
		expect(() => parseBoardInfoInput({})).toThrow('boardId is required')
		expect(() => parseBoardInfoInput({ boardId: 'https://tldraw.com/p/abc' })).toThrow('not a URL')
	})

	it('parses cluster arguments, accepting one id or several', () => {
		expect(
			parseClusterInfoInput({ boardId: 'abc', page: 1, clusterIds: ['cluster:one', 'cluster:two'] })
		).toMatchObject({ boardId: 'abc', clusterIds: ['cluster:one', 'cluster:two'] })
		expect(parseClusterInfoInput({ boardId: 'abc', clusterIds: 'cluster:one' })).toMatchObject({
			clusterIds: ['cluster:one'],
		})
		// The argument the tool took before it took several, still sent by clients holding the old list.
		expect(parseClusterInfoInput({ boardId: 'abc', clusterId: 'cluster:one' })).toMatchObject({
			clusterIds: ['cluster:one'],
		})
		// A repeated id is answered once, in the place it was first asked for.
		expect(
			parseClusterInfoInput({ boardId: 'abc', clusterIds: ['cluster:b', 'cluster:a', 'cluster:b'] })
				.clusterIds
		).toEqual(['cluster:b', 'cluster:a'])
		expect(() => parseClusterInfoInput({ boardId: 'abc' })).toThrow('clusterIds is required')
		expect(
			parseClusterScreenshotInput({
				boardId: 'abc',
				clusterIds: ['cluster:one', 'cluster:two'],
				theme: 'dark',
			})
		).toMatchObject({ boardId: 'abc', clusterIds: ['cluster:one', 'cluster:two'], theme: 'dark' })
		// A bare string is accepted, because asking for one cluster is the common case.
		expect(
			parseClusterScreenshotInput({ boardId: 'abc', clusterIds: 'cluster:one' })
		).toMatchObject({ clusterIds: ['cluster:one'], theme: 'light' })
		expect(() => parseClusterScreenshotInput({ boardId: 'abc', clusterIds: [] })).toThrow(
			'clusterIds is required'
		)
	})

	// Naming the argument the caller sent: "clusterId is required" sent models looking for an argument
	// they had never passed.
	it('refuses a cluster id list with a bad entry, naming clusterIds', () => {
		for (const clusterIds of [[42], [''], ['cluster:a', null]]) {
			expect(() => parseClusterInfoInput({ boardId: 'abc', clusterIds })).toThrow(
				'clusterIds must each be a cluster id from get_page_info'
			)
			expect(() => parseClusterScreenshotInput({ boardId: 'abc', clusterIds })).toThrow(
				'clusterIds must each be a cluster id from get_page_info'
			)
		}
	})

	it('refuses more cluster ids than could fit in one get_cluster_info call', () => {
		const ids = (count: number) => Array.from({ length: count }, (_, i) => `cluster:${i}`)
		expect(
			parseClusterInfoInput({ boardId: 'abc', clusterIds: ids(CLUSTER_INFO_MAX_IDS) }).clusterIds
		).toHaveLength(CLUSTER_INFO_MAX_IDS)
		expect(() =>
			parseClusterInfoInput({ boardId: 'abc', clusterIds: ids(CLUSTER_INFO_MAX_IDS + 1) })
		).toThrow(`at most ${CLUSTER_INFO_MAX_IDS} ids in one call. Split them across several calls.`)
	})

	// A cursor passed on with other clusterIds would point into clusters the caller never saw the start
	// of, and one that can't be read would otherwise restart silently.
	it('reads back a get_cluster_info cursor only for the clusterIds it came from', () => {
		const cursor = btoa(`1:7:${encodeURIComponent('cluster:a,cluster:b')}`)
		expect(
			parseClusterInfoInput({ boardId: 'abc', clusterIds: ['cluster:a', 'cluster:b'], cursor })
				.cursor
		).toEqual({ cluster: 1, shape: 7 })
		expect(() =>
			parseClusterInfoInput({ boardId: 'abc', clusterIds: ['cluster:a'], cursor })
		).toThrow('cursor is from a different set of clusterIds')
		for (const bad of ['not base64!', btoa('1:x:cluster:a'), btoa('1:2'), 42]) {
			expect(() =>
				parseClusterInfoInput({ boardId: 'abc', clusterIds: ['cluster:a'], cursor: bad })
			).toThrow('cursor is not valid')
		}
	})

	// An unrecognized theme is rejected rather than silently rendered as light, so a caller that
	// asks for something the tool doesn't support hears about it instead of getting a plausible
	// image back with its argument quietly dropped.
	it('rejects an unrecognized theme', () => {
		expect(() =>
			parseClusterScreenshotInput({ boardId: 'a', clusterIds: 'c', theme: 'blue' })
		).toThrow('theme must be')
		expect(parseClusterScreenshotInput({ boardId: 'a', clusterIds: 'c', theme: null }).theme).toBe(
			'light'
		)
	})
})

describe('MCP server', () => {
	it('lists the replacement tools without the old page screenshot tool', async () => {
		const result = await resultOf(
			await mcpServer(makeRpcRequest('tools/list', undefined, { userId: 'user_1' }), makeEnv())
		)
		expect(result.tools.map((tool: any) => tool.name)).toEqual([
			'search_boards',
			'list_workspaces',
			'create_board',
			'rename_board',
			'get_board_info',
			'create_page',
			'rename_page',
			'delete_page',
			'move_page',
			'get_page_info',
			'get_cluster_info',
			'get_cluster_screenshot',
			'apply_ops',
			'get_user_state',
			'get_board_users',
			'read_page_comments',
			'write_comment',
			'send_feedback',
			'create_image_upload',
			'add_image',
		])
	})
})

// The premise of the whole change: there is no anonymous tier on this endpoint. The 401/403 logic
// itself is tested a layer down in mcpAuth.test.ts — what is tested here is the *wiring*, which
// nothing else covered. Move the two auth lines below the `initialize` early return and every other
// test in this file still passes while initialize, server/discover and tools/list quietly go
// anonymous again.
describe('authentication', () => {
	const REFUSAL = { error: 'unauthorized' }

	function refuseAuth(reason = 'no_token') {
		vi.mocked(authenticateMcpRequest).mockResolvedValue({
			ok: false,
			reason: reason as any,
			response: Response.json(REFUSAL, {
				status: 401,
				headers: { 'WWW-Authenticate': 'Bearer resource_metadata="https://example/meta"' },
			}),
		})
	}

	// `initialize` included, which is the one that looks like it could be exempt: MCP's authorization
	// flow *expects* the unauthenticated opening call to answer 401 with a pointer to the metadata,
	// because that is how a client discovers it has to sign the user in at all.
	it.each([
		['initialize', () => makeRpcRequest('initialize')],
		['server/discover', () => makeRpcRequest('server/discover')],
		['tools/list', () => makeRpcRequest('tools/list')],
		['tools/call', () => makeToolCall('get_board_info', { boardId: 'abc' })],
	])('returns the refusal verbatim for %s', async (_method, makeRequest) => {
		refuseAuth()
		mockPublishedBoard()
		const env = makeEnv()

		const response = await mcpServer(makeRequest(), env)

		expect(response.status).toBe(401)
		expect(await response.json()).toEqual(REFUSAL)
		// Passed through rather than rebuilt, so the pointer a client needs to start signing in survives.
		expect(response.headers.get('WWW-Authenticate')).toContain('resource_metadata=')
	})

	// Refused before anything is read: nothing that would tell an unauthenticated caller whether a
	// board exists.
	it('does no board lookup', async () => {
		refuseAuth()
		mockPublishedBoard()
		const env = makeEnv()

		const args = { boardId: 'abc', clusterIds: ['cluster:example'] }
		const response = await mcpServer(makeToolCall('get_cluster_screenshot', args), env)
		expect(response.status).toBe(401)

		expect(getPublishedFileInfo).not.toHaveBeenCalled()
		expect(getSharedFileInfo).not.toHaveBeenCalled()
		expect(hasReadAccessToFile).not.toHaveBeenCalled()

		vi.mocked(authenticateMcpRequest).mockResolvedValue({
			ok: true,
			userId: 'user_control',
			clientId: null,
		})
		await mcpServer(makeToolCall('get_cluster_screenshot', args), env)
		expect(hasReadAccessToFile).toHaveBeenCalled()
	})

	// The per-call event is written by the tools/call dispatcher, which a refused request never
	// reaches, so the refusal needs its own.
	it('records the refusal with its reason', async () => {
		refuseAuth('invalid_token')
		const env = makeEnv()

		await mcpServer(makeRpcRequest('tools/list'), env)

		expect(blobValuesOf(env, 'mcp_server_auth_refusal', 'reason')).toEqual(['invalid_token'])
		expect(blobValuesOf(env, 'mcp_server_auth_refusal', 'route')).toEqual(['mcp'])
		expect(datapointsNamed(env, TOOL_CALL_EVENT)).toEqual([])
	})
})

describe('request shape', () => {
	it('returns 405 for GET', async () => {
		const response = await mcpServer(
			new Request('https://sync.tldraw.xyz/app/mcp', { method: 'GET' }) as any,
			makeEnv()
		)
		expect(response.status).toBe(405)
	})
})

// The MCP events extension, webhook delivery only. The board's durable object holds a subscription
// and is faked here; mcpEventSubscriptions.test.ts and mcpEventDelivery.test.ts cover what it runs.
describe('events', () => {
	const SECRET = `whsec_${btoa('x'.repeat(32))}`
	const EXPIRES_AT = Date.UTC(2026, 11, 8, 12)

	function subscribeParams(overrides: Record<string, unknown> = {}) {
		return {
			name: 'comment.mention',
			arguments: { boardId: 'board_1', label: 'design crits' },
			delivery: { mode: 'webhook', url: 'https://hooks.example.com/a', secret: SECRET },
			...overrides,
		}
	}

	function makeEventsEnv(room: Record<string, unknown> = {}) {
		const subscribeMcpEvents = vi.fn(async (_input: any) => ({
			ok: true,
			expiresAt: EXPIRES_AT,
			deliveryStatus: null,
		}))
		const unsubscribeMcpEvents = vi.fn(async (_input: any) => true)
		const env = makeEnv({
			TLDR_DOC: makeFakeFileDurableObjectNamespace(undefined, {
				subscribeMcpEvents,
				unsubscribeMcpEvents,
				...room,
			}),
		})
		return { env, subscribeMcpEvents, unsubscribeMcpEvents }
	}

	it('advertises the extension to a modern client', async () => {
		const result = await rpcResult(
			await mcpServer(makeModernRpcRequest('server/discover'), makeEnv())
		)
		expect(result.capabilities.extensions).toEqual({ 'io.modelcontextprotocol/events': {} })
	})

	it('lists one event, delivered by webhook', async () => {
		const result = await rpcResult(await mcpServer(makeModernRpcRequest('events/list'), makeEnv()))
		expect(result.resultType).toBe('complete')
		expect(result.events).toMatchObject([
			{
				name: 'comment.mention',
				delivery: ['webhook'],
				inputSchema: { required: ['boardId', 'label'] },
			},
		])
	})

	it('is not there for a legacy client, whose protocol has no extensions', async () => {
		const error = await rpcError(await mcpServer(makeRpcRequest('events/list'), makeEnv()))
		expect(error.code).toBe(-32601)
	})

	it('subscribes on the board’s object, as the caller and its app', async () => {
		const { env, subscribeMcpEvents } = makeEventsEnv()
		const request = makeModernRpcRequest('events/subscribe', subscribeParams({ ttlMs: 600_000 }), {
			headers: { 'x-test-user': 'user_max', 'x-test-client': 'https://chatgpt.com/oauth/client' },
		})

		const result = await rpcResult(await mcpServer(request, env))

		const [input] = subscribeMcpEvents.mock.calls[0]
		expect(input).toEqual({
			fileId: 'board_1',
			userId: 'user_max',
			id: expect.stringMatching(/^sub_[0-9a-f]{32}$/),
			url: 'https://hooks.example.com/a',
			secret: SECRET,
			label: 'design crits',
			agentName: 'ChatGPT',
			agentClient: 'openai',
			ttlMs: 600_000,
		})
		expect(result).toMatchObject({
			resultType: 'complete',
			id: input.id,
			refreshBefore: new Date(EXPIRES_AT).toISOString(),
			cursor: null,
			truncated: false,
		})
		expect(result.deliveryStatus).toBeUndefined()
	})

	it('reports how deliveries were going when a refresh finds the subscription', async () => {
		const { env } = makeEventsEnv({
			subscribeMcpEvents: async () => ({
				ok: true,
				expiresAt: EXPIRES_AT,
				deliveryStatus: { lastDeliveryAt: null, lastError: 'http_5xx', failedSince: EXPIRES_AT },
			}),
		})
		const result = await rpcResult(
			await mcpServer(makeModernRpcRequest('events/subscribe', subscribeParams()), env)
		)
		expect(result.deliveryStatus).toEqual({
			active: true,
			lastDeliveryAt: null,
			lastError: 'http_5xx',
			failedSince: new Date(EXPIRES_AT).toISOString(),
		})
	})

	it.each([
		[
			'a url that is not https',
			{ delivery: { url: 'http://hooks.example.com/a', secret: SECRET } },
		],
		['a url inside a network', { delivery: { url: 'https://localhost/a', secret: SECRET } }],
		[
			'a hand-picked secret',
			{ delivery: { url: 'https://hooks.example.com/a', secret: 'hunter2' } },
		],
		['no label', { arguments: { boardId: 'board_1' } }],
		['a label too long for the menu', { arguments: { boardId: 'board_1', label: 'x'.repeat(41) } }],
		['an argument it does not define', { arguments: { boardId: 'b', label: 'l', page: 1 } }],
		['a ttl that is not a duration', { ttlMs: 'forever' }],
	])('refuses %s before reaching the board', async (_name, overrides) => {
		const { env, subscribeMcpEvents } = makeEventsEnv()
		const error = await rpcError(
			await mcpServer(makeModernRpcRequest('events/subscribe', subscribeParams(overrides)), env)
		)
		expect(error.code).toBe(-32602)
		expect(subscribeMcpEvents).not.toHaveBeenCalled()
	})

	it('names an unknown event and an unsupported delivery mode', async () => {
		const { env } = makeEventsEnv()
		const unknown = await rpcError(
			await mcpServer(
				makeModernRpcRequest('events/subscribe', subscribeParams({ name: 'board.changed' })),
				env
			)
		)
		expect(unknown).toMatchObject({ code: -32023, data: { kind: 'event' } })

		const poll = await rpcError(
			await mcpServer(makeModernRpcRequest('events/poll', { name: 'comment.mention' }), env)
		)
		expect(poll).toMatchObject({ code: -32026, data: { feature: 'deliveryMode', value: 'poll' } })
	})

	it.each([
		[{ ok: false, reason: 'forbidden' }, { code: -32024 }],
		[
			{ ok: false, reason: 'too_many_subscriptions', max: 10 },
			{ code: -32025, data: { limit: 'subscriptions', max: 10 } },
		],
		[
			{ ok: false, reason: 'endpoint_error', error: 'challenge_failed' },
			{ code: -32027, data: { reason: 'challenge_failed' } },
		],
	])('turns the board’s refusal %j into the extension’s error', async (refusal, expected) => {
		const { env } = makeEventsEnv({ subscribeMcpEvents: async () => refusal })
		const error = await rpcError(
			await mcpServer(makeModernRpcRequest('events/subscribe', subscribeParams()), env)
		)
		expect(error).toMatchObject(expected)
	})

	it('requires Mcp-Name to match the event', async () => {
		const { env, subscribeMcpEvents } = makeEventsEnv()
		const response = await mcpServer(
			makeModernRpcRequest('events/subscribe', subscribeParams(), {
				headers: { 'mcp-name': 'something.else' },
			}),
			env
		)
		expect(response.status).toBe(400)
		expect((await rpcError(response)).code).toBe(-32020)
		expect(subscribeMcpEvents).not.toHaveBeenCalled()
	})

	it('unsubscribes by the same key, with no secret', async () => {
		const { env, subscribeMcpEvents, unsubscribeMcpEvents } = makeEventsEnv()
		await mcpServer(makeModernRpcRequest('events/subscribe', subscribeParams()), env)
		const { delivery, ...rest } = subscribeParams()
		const response = await mcpServer(
			makeModernRpcRequest('events/unsubscribe', { ...rest, delivery: { url: delivery.url } }),
			env
		)
		expect(await rpcResult(response)).toMatchObject({ resultType: 'complete' })
		expect(unsubscribeMcpEvents.mock.calls[0][0]).toEqual({
			id: subscribeMcpEvents.mock.calls[0][0].id,
		})
	})

	it('says so when there is no such subscription', async () => {
		const { env } = makeEventsEnv({ unsubscribeMcpEvents: async () => false })
		const error = await rpcError(
			await mcpServer(makeModernRpcRequest('events/unsubscribe', subscribeParams()), env)
		)
		expect(error).toMatchObject({ code: -32023, data: { kind: 'subscription' } })
	})
})

// Both eras share one endpoint: 2026-07-28 (version per request) and 2025-11-25 (`initialize`).
describe('protocol versions', () => {
	it('reports what it speaks, so a client can pick a version', async () => {
		const result = await rpcResult(
			await mcpServer(makeModernRpcRequest('server/discover'), makeEnv())
		)
		expect(result).toMatchObject({
			resultType: 'complete',
			supportedVersions: [MODERN_VERSION, LEGACY_VERSION],
			capabilities: { tools: {} },
			cacheScope: 'public',
			_meta: {
				'io.modelcontextprotocol/serverInfo': { name: 'tldraw-boards' },
			},
		})
	})

	it('answers server/discover even when the request names a version it does not speak', async () => {
		// Refusing here would leave the client no way to find a version we have in common.
		const response = await mcpServer(
			makeModernRpcRequest('server/discover', undefined, { version: '2024-11-05' }),
			makeEnv()
		)
		expect(response.status).toBe(200)
		expect((await rpcResult(response)).supportedVersions).toEqual([MODERN_VERSION, LEGACY_VERSION])
	})

	it('rejects a version it does not speak, naming the ones it does', async () => {
		const response = await mcpServer(
			makeModernRpcRequest('tools/list', undefined, { version: '2024-11-05' }),
			makeEnv()
		)
		expect(response.status).toBe(400)
		expect(await rpcError(response)).toMatchObject({
			code: -32022,
			data: { supported: [MODERN_VERSION, LEGACY_VERSION], requested: '2024-11-05' },
		})
	})

	it('offers 2025-11-25 to a client that asks to initialize at 2024-11-05', async () => {
		// Naming a version we do support is how the handshake declines one.
		const result = await rpcResult(
			await mcpServer(makeRpcRequest('initialize', { protocolVersion: '2024-11-05' }), makeEnv())
		)
		expect(result.protocolVersion).toBe(LEGACY_VERSION)
	})

	it('serves a request with no version header as legacy', async () => {
		// Clients are meant to send the header and plenty don't, so it's served rather than rejected.
		const response = await mcpServer(makeRpcRequest('ping'), makeEnv())
		expect(response.status).toBe(200)
		expect(await rpcResult(response)).toEqual({})
	})

	it('envelopes modern results and leaves legacy ones alone', async () => {
		const modern = await rpcResult(await mcpServer(makeModernRpcRequest('tools/list'), makeEnv()))
		expect(modern).toMatchObject({
			resultType: 'complete',
			cacheScope: 'public',
			_meta: { 'io.modelcontextprotocol/serverInfo': { version: '3.11.0' } },
		})
		expect(modern.ttlMs).toBeGreaterThan(0)

		const legacy = await rpcResult(await mcpServer(makeRpcRequest('tools/list'), makeEnv()))
		expect(legacy.resultType).toBeUndefined()
		expect(legacy.ttlMs).toBeUndefined()
		expect(legacy._meta).toBeUndefined()
		// Same tools either way — only the envelope differs.
		expect(legacy.tools).toEqual(modern.tools)
	})

	it('drops ping for modern callers, which no longer have it', async () => {
		const response = await mcpServer(makeModernRpcRequest('ping'), makeEnv())
		expect(response.status).toBe(404)
		expect((await rpcError(response)).code).toBe(-32601)
	})

	it('runs a tool under the modern envelope', async () => {
		mockPublishedBoard()
		const env = makeEnv()
		const result = await rpcResult(
			await mcpServer(
				makeModernRpcRequest('tools/call', {
					name: 'get_board_info',
					arguments: { boardId: 'abc' },
				}),
				env
			)
		)
		expect(result.resultType).toBe('complete')
		expect(JSON.parse(result.content[0].text).pageCount).toBe(3)
		expect(blobValuesOf(env, 'mcp_server_tool_call', 'tool')).toEqual(['get_board_info'])
	})
})

// The routing headers duplicate body fields, so a disagreement between them has to be rejected.
describe('modern request headers', () => {
	it('rejects a method header that disagrees with the body', async () => {
		const response = await mcpServer(
			makeModernRpcRequest('tools/list', undefined, { headers: { 'mcp-method': 'tools/call' } }),
			makeEnv()
		)
		expect(response.status).toBe(400)
		expect(await rpcError(response)).toMatchObject({ code: -32020 })
	})

	it('rejects a tool call whose name header disagrees with the body', async () => {
		const response = await mcpServer(
			makeModernRpcRequest(
				'tools/call',
				{ name: 'get_board_info', arguments: { boardId: 'abc' } },
				{ headers: { 'mcp-name': 'get_cluster_screenshot' } }
			),
			makeEnv()
		)
		expect(response.status).toBe(400)
		expect(await rpcError(response)).toMatchObject({ code: -32020 })
	})

	it('rejects a modern request missing a required header', async () => {
		const request = makeModernRpcRequest('tools/list')
		request.headers.delete('mcp-method')
		const response = await mcpServer(request, makeEnv())
		expect(response.status).toBe(400)
		expect(await rpcError(response)).toMatchObject({ code: -32020 })
	})

	it('decodes a base64-wrapped name header before comparing it', async () => {
		// Tool names are only *recommended* to be header-safe, so a conforming client may wrap one.
		mockPublishedBoard()
		const encoded = `=?base64?${btoa('get_board_info')}?=`
		const result = await rpcResult(
			await mcpServer(
				makeModernRpcRequest(
					'tools/call',
					{ name: 'get_board_info', arguments: { boardId: 'abc' } },
					{ headers: { 'mcp-name': encoded } }
				),
				makeEnv()
			)
		)
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text).pageCount).toBe(3)
	})
})

describe('search_boards', () => {
	const ROW = {
		id: 'board-1',
		name: 'Roadmap',
		// A board the caller made: arrival and creation are the same moment.
		matched: 0,
		arrivedAt: 1_700_000_000_000,
		createdAt: 1_700_000_000_000,
		updatedAt: 1_700_000_500_000,
		workspaceName: 'My workspace',
		source: 'owned' as const,
	}

	it('returns matching boards for the calling account', async () => {
		vi.mocked(searchAccessibleBoards).mockResolvedValue([ROW])
		const result = await callTool('search_boards', { query: 'road' }, makeEnv(), 'user_abc')
		expect(searchAccessibleBoards).toHaveBeenCalledWith(expect.anything(), 'user_abc', {
			terms: ['road'],
			cursor: null,
		})
		expect(JSON.parse(result.content[0].text)).toMatchObject({
			boardCount: 1,
			boards: [
				{
					boardId: 'board-1',
					name: 'Roadmap',
					source: 'owned',
					createdAt: '2023-11-14T22:13:20.000Z',
				},
			],
		})
	})

	// The cursor a caller hands back must reach the query, or every page is page one.
	it('passes a decoded cursor through to the query', async () => {
		vi.mocked(searchAccessibleBoards).mockResolvedValue([])
		await callTool('search_boards', { cursor: btoa('0:1700000000000:board-9:') })
		expect(searchAccessibleBoards).toHaveBeenCalledWith(expect.anything(), expect.any(String), {
			terms: [],
			cursor: { matched: 0, arrivedAt: 1_700_000_000_000, id: 'board-9' },
		})
	})

	it('refuses a malformed cursor with a message that says what to do', async () => {
		const result = await callTool('search_boards', { cursor: 'not-a-cursor' })
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('cursor is not valid')

		expect(result.content[0].text).toContain(
			'Omit it to start from the first page, or pass the nextCursor'
		)
	})

	// initialize is read before any tool call, so instructions promising name search are acted on
	// before the tool definition can correct them — the same failure one step earlier.
	it('tells the handshake that name search is unavailable when it is', async () => {
		const off = await rpcResult(
			await mcpServer(
				makeRpcRequest('initialize'),
				makeEnv({ MCP_SEARCH_NAME_MATCHING_ENABLED: 'false' })
			)
		)
		expect(off.instructions).toContain('not available on this deployment')
		expect(off.instructions).not.toContain('find a board by name')

		const on = await rpcResult(await mcpServer(makeRpcRequest('initialize'), makeEnv()))
		expect(on.instructions).toContain('find a board by name')

		for (const instructions of [off.instructions, on.instructions]) {
			expect(instructions).toContain('read_page_comments')
			expect(instructions).toContain('write_comment')
		}
	})

	// Production runs with name matching off while the unindexed ILIKE scan is being watched. The
	// terms have to be refused rather than dropped: a model that asked for "roadmap" and got this
	// account's twenty most recent boards would read them as twenty matches.
	it('refuses a name query when name matching is disabled', async () => {
		vi.mocked(searchAccessibleBoards).mockResolvedValue([])
		const env = makeEnv({ MCP_SEARCH_NAME_MATCHING_ENABLED: 'false' })
		const result = await callTool('search_boards', { query: 'roadmap' }, env)
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('not available on this deployment')
		expect(searchAccessibleBoards).not.toHaveBeenCalled()
	})

	it('still lists boards when name matching is disabled', async () => {
		vi.mocked(searchAccessibleBoards).mockResolvedValue([ROW])
		const env = makeEnv({ MCP_SEARCH_NAME_MATCHING_ENABLED: 'false' })
		const result = await callTool('search_boards', {}, env)
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text).boardCount).toBe(1)
	})

	// A query the caller must not send has no business in the schema — offer it and a model will use
	// it, then be refused.
	it('advertises no query argument when name matching is disabled', async () => {
		const off = await rpcResult(
			await mcpServer(
				makeRpcRequest('tools/list'),
				makeEnv({ MCP_SEARCH_NAME_MATCHING_ENABLED: 'false' })
			)
		)
		const search = off.tools.find((tool: any) => tool.name === 'search_boards')
		expect(Object.keys(search.inputSchema.properties)).toEqual(['cursor'])
		expect(search.description).toContain('not available on this deployment')

		const on = await rpcResult(await mcpServer(makeRpcRequest('tools/list'), makeEnv()))
		const searchOn = on.tools.find((tool: any) => tool.name === 'search_boards')
		expect(Object.keys(searchOn.inputSchema.properties)).toEqual(['query', 'cursor'])
	})

	// Matching nothing is a normal answer. Flagged as an error, a model retries it.
	it('answers an empty search without isError', async () => {
		vi.mocked(searchAccessibleBoards).mockResolvedValue([])
		const result = await callTool('search_boards', { query: 'nothing' })
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text).boardCount).toBe(0)
	})

	// The wire-legal call a model makes by following the tool's own description literally: MCP's
	// `arguments` is optional, and this tool has `required: []`, so a real client can
	// send `params: {name: "search_boards"}` with no `arguments` key at all. Built with
	// makeRpcRequest, not makeToolCall/callTool, because those always supply an `arguments` key —
	// which is exactly why this case was missed before.
	it('answers a tools/call with no arguments key at all, rather than erroring', async () => {
		vi.mocked(searchAccessibleBoards).mockResolvedValue([ROW])
		const request = makeRpcRequest('tools/call', { name: 'search_boards' }, { userId: 'user_abc' })
		const result = await rpcResult(await mcpServer(request, makeEnv()))
		expect(result.isError).toBeUndefined()
		expect(searchAccessibleBoards).toHaveBeenCalledWith(expect.anything(), 'user_abc', {
			terms: [],
			cursor: null,
		})
	})

	// The failure classifier reads render failures; this tool starts none, and a pool timeout would
	// otherwise be recorded as a browser timeout.
	it('reports a database failure as a lookup error', async () => {
		vi.mocked(searchAccessibleBoards).mockRejectedValue(new Error('connection refused'))
		const result = await callTool('search_boards', {})
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toBe(
			'Could not search boards: the board database could not be reached.'
		)
	})
})

describe('list_workspaces', () => {
	it('lists workspaces with recognized roles, personal first', async () => {
		vi.mocked(listWorkspacesForUser).mockResolvedValue([
			{ id: 'group_b', name: 'Beta', role: 'member' },
			{ id: 'user_abc', name: 'My workspace', role: 'owner' },
			{ id: 'group_a', name: 'Alpha', role: 'viewer' },
		])
		const env = makeEnv()
		const result = await callTool('list_workspaces', {}, env, 'user_abc')

		expect(listWorkspacesForUser).toHaveBeenCalledWith(env, 'user_abc')
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text)).toEqual({
			// A role the roles table does not know grants nothing, so its workspace is left out.
			workspaceCount: 2,
			workspaces: [
				{
					id: 'user_abc',
					name: 'My workspace',
					personal: true,
					role: 'owner',
				},
				{ id: 'group_b', name: 'Beta', personal: false, role: 'member' },
			],
		})
	})

	// Clients call a no-argument tool without an `arguments` key at all.
	it('accepts a call with no arguments key', async () => {
		vi.mocked(listWorkspacesForUser).mockResolvedValue([])
		const request = makeRpcRequest(
			'tools/call',
			{ name: 'list_workspaces' },
			{ userId: 'user_abc' }
		)
		const result = await rpcResult(await mcpServer(request, makeEnv()))
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text)).toEqual({ workspaceCount: 0, workspaces: [] })
	})

	it('answers a database failure as a tool error', async () => {
		vi.mocked(listWorkspacesForUser).mockRejectedValue(new Error('pool timeout'))
		const result = await callTool('list_workspaces', {})
		expect(result.isError).toBe(true)

		expect(listWorkspacesForUser).toHaveBeenCalledWith(expect.anything(), 'user_default')
		expect(result.content[0].text).toBe(
			'Could not list workspaces: the board database could not be reached.'
		)
	})
})

describe('create_board', () => {
	const PERSONAL = { id: 'user_abc', name: 'My workspace', personal: true }

	it('creates a board and links to it on the client origin', async () => {
		vi.mocked(createBoardForUser).mockResolvedValue({
			ok: true,
			boardId: 'board_new',
			workspace: PERSONAL,
		})
		const env = makeEnv()
		const result = await callTool('create_board', { name: ' Roadmap ' }, env, 'user_abc')

		expect(createBoardForUser).toHaveBeenCalledWith(
			env,
			'user_abc',
			{ name: 'Roadmap', workspace: null },
			undefined
		)
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text)).toEqual({
			boardId: 'board_new',
			name: 'Roadmap',
			url: 'https://render.example/f/board_new',
			nextStep: expect.stringContaining('https://render.example/f/board_new'),
			workspace: PERSONAL,
		})
	})

	it('passes a workspace refusal through with its own telemetry reason', async () => {
		vi.mocked(createBoardForUser).mockResolvedValue({
			ok: false,
			reason: 'workspace_not_found',
			result: { content: [{ type: 'text', text: 'No workspace matches' }], isError: true },
		})
		const env = makeEnv()
		const result = await callTool('create_board', { name: 'Roadmap', workspace: 'Nope' }, env)
		expect(result).toEqual({
			content: [{ type: 'text', text: 'No workspace matches' }],
			isError: true,
		})
		expect(blobValuesOf(env, 'mcp_server_tool_call', 'reason')).toEqual(['workspace_not_found'])
	})

	it('rejects a call with no name before touching the database', async () => {
		const result = await callTool('create_board', {})
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('name is required')
		expect(createBoardForUser).not.toHaveBeenCalled()
	})

	// Must reach the caller as MCP rather than a 500, without Postgres detail.
	it('reports a failed write as a tool error', async () => {
		vi.mocked(createBoardForUser).mockRejectedValue(new Error('connection refused'))
		const result = await callTool('create_board', { name: 'Roadmap' })
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toBe('Could not create the board: the board could not be saved.')
	})
})

describe('rename_board', () => {
	it('renames the board and links to it on the client origin', async () => {
		vi.mocked(renameBoardForUser).mockResolvedValue({ ok: true, previousName: 'Old' })
		const env = makeEnv()
		const result = await callTool(
			'rename_board',
			{ boardId: 'board_abc', name: ' Roadmap ' },
			env,
			'user_abc'
		)

		expect(renameBoardForUser).toHaveBeenCalledWith(
			env,
			'user_abc',
			{ boardId: 'board_abc', name: 'Roadmap' },
			undefined
		)
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text)).toEqual({
			boardId: 'board_abc',
			name: 'Roadmap',
			previousName: 'Old',
			url: 'https://render.example/f/board_abc',
		})
	})

	it('passes a refusal through with its own telemetry reason', async () => {
		vi.mocked(renameBoardForUser).mockResolvedValue({
			ok: false,
			reason: 'rename_forbidden',
			result: { content: [{ type: 'text', text: 'Not yours to rename' }], isError: true },
		})
		const env = makeEnv()
		const result = await callTool('rename_board', { boardId: 'board_abc', name: 'Roadmap' }, env)
		expect(result).toEqual({
			content: [{ type: 'text', text: 'Not yours to rename' }],
			isError: true,
		})
		expect(blobValuesOf(env, 'mcp_server_tool_call', 'reason')).toEqual(['rename_forbidden'])
	})

	it('rejects a call with no name or board id before touching the database', async () => {
		const noName = await callTool('rename_board', { boardId: 'board_abc' })
		expect(noName.isError).toBe(true)
		expect(noName.content[0].text).toContain('name is required')
		const noBoard = await callTool('rename_board', { name: 'Roadmap' })
		expect(noBoard.isError).toBe(true)
		expect(noBoard.content[0].text).toContain('boardId is required')
		expect(renameBoardForUser).not.toHaveBeenCalled()
	})

	it('reports a failed write as a tool error', async () => {
		vi.mocked(renameBoardForUser).mockRejectedValue(new Error('connection refused'))
		const result = await callTool('rename_board', { boardId: 'board_abc', name: 'Roadmap' })
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toBe(
			'Could not rename the board: the new name could not be saved.'
		)
	})
})

describe('read_page_comments', () => {
	function grantSharedFile() {
		grantReadAccess()
		vi.mocked(getSharedFileInfo).mockResolvedValue({ id: 'f1', shared: true, isDeleted: false })
		vi.mocked(getSharedFileRoomSnapshot).mockResolvedValue(makeSnapshot(PAGES))
	}

	it('reads the threads on the requested page of the file, marking the caller’s comments', async () => {
		grantSharedFile()
		vi.mocked(readPageCommentRows).mockResolvedValue({
			threads: [
				{
					id: 'comment-thread:t',
					anchor: { type: 'shape', shapeId: 'shape:page:b-0', x: 1, y: 0, isPrecise: false },
					resolvedAt: null,
					createdAt: 1,
				},
			],
			comments: [
				{
					id: 'comment:c',
					threadId: 'comment-thread:t',
					authorId: 'user_me',
					authorName: 'Me',
					body: {
						type: 'doc',
						content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }],
					},
					createdAt: Date.UTC(2026, 0, 1),
					meta: {},
				},
			],
			hasMore: false,
		})
		const env = makeEnv({ ROOMS: makeFakeRoomsBucket() })

		const result = await callTool('read_page_comments', { boardId: 'f1', page: 1 }, env, 'user_me')

		expect(readPageCommentRows).toHaveBeenCalledWith(env, 'f1', 'page:b', {
			includeResolved: false,
			after: null,
		})
		expect(JSON.parse(result.content[0].text)).toEqual({
			pageId: 'page:b',
			pageName: 'Ideas',
			threadCount: 1,
			threads: [
				{
					threadId: 'comment-thread:t',
					resolved: false,
					anchor: { type: 'shape', shapeId: 'shape:page:b-0', shapeType: 'geo' },
					comments: [
						{
							commentId: 'comment:c',
							authorName: 'Me',
							authorId: 'user_me',
							isCurrentUser: true,
							meta: {},
							createdAt: '2026-01-01T00:00:00.000Z',
							text: 'Hi',
						},
					],
				},
			],
		})
	})

	it('reads on from a cursor, and refuses one from another page', async () => {
		grantSharedFile()
		vi.mocked(readPageCommentRows).mockResolvedValue({ threads: [], comments: [], hasMore: false })
		const env = makeEnv({ ROOMS: makeFakeRoomsBucket() })
		const cursor = encodeCommentThreadCursor({
			pageId: 'page:b',
			createdAt: 7,
			threadId: 'comment-thread:t',
		})

		await callTool('read_page_comments', { boardId: 'f1', page: 1, cursor }, env)
		expect(readPageCommentRows).toHaveBeenCalledWith(env, 'f1', 'page:b', {
			includeResolved: false,
			after: { pageId: 'page:b', createdAt: 7, threadId: 'comment-thread:t' },
		})

		vi.mocked(readPageCommentRows).mockClear()
		const wrongPage = await callTool('read_page_comments', { boardId: 'f1', page: 0, cursor }, env)
		expect(wrongPage.isError).toBe(true)
		expect(wrongPage.content[0].text).toContain('different page')
		expect(readPageCommentRows).not.toHaveBeenCalled()
	})

	it('refuses a published board, which has no comments', async () => {
		mockPublishedBoard()
		const env = makeEnv()
		const result = await callTool('read_page_comments', { boardId: 'pub' }, env)
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('published')
		expect(readPageCommentRows).not.toHaveBeenCalled()
		expect(blobValuesOf(env, 'mcp_server_tool_call', 'reason')).toEqual(['comments_unavailable'])
	})

	it('reports a failed read as a tool error', async () => {
		grantSharedFile()
		vi.mocked(readPageCommentRows).mockRejectedValue(new Error('connection refused'))
		const result = await callTool(
			'read_page_comments',
			{ boardId: 'f1' },
			makeEnv({ ROOMS: makeFakeRoomsBucket() })
		)
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toBe(
			'Could not read comments: the board database could not be reached.'
		)
	})
})

describe('write_comment', () => {
	const WRITTEN = {
		ok: true as const,
		threadId: 'comment-thread:t',
		commentId: 'comment:c',
		pageId: 'page:a',
		newThread: true,
		queued: false,
	}

	it('takes the name the agent gives, but the app from its OAuth client', async () => {
		vi.mocked(writeCommentForUser).mockResolvedValue(WRITTEN)
		const env = makeEnv()
		const request = makeRpcRequest(
			'tools/call',
			{
				name: 'write_comment',
				arguments: { boardId: 'board_abc', text: 'Hi', threadId: 't', agentName: 'ChatGPT' },
			},
			{ userId: 'user_abc', clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata' }
		)
		await mcpServer(request, env)

		// A Claude calling itself ChatGPT is still drawn with Claude's logo.
		expect(vi.mocked(writeCommentForUser).mock.calls[0][2]).toMatchObject({
			agentName: 'ChatGPT',
			agentClient: 'claude',
		})
	})

	it('names an unnamed agent after its OAuth client', async () => {
		vi.mocked(writeCommentForUser).mockResolvedValue(WRITTEN)
		const request = makeRpcRequest(
			'tools/call',
			{ name: 'write_comment', arguments: { boardId: 'board_abc', text: 'Hi', threadId: 't' } },
			{ userId: 'user_abc', clientId: 'https://chatgpt.com/oauth/client.json' }
		)
		await mcpServer(request, makeEnv())
		expect(vi.mocked(writeCommentForUser).mock.calls[0][2]).toMatchObject({
			agentName: 'ChatGPT',
			agentClient: 'openai',
		})
	})

	it('posts as the caller and links to the thread on the client origin', async () => {
		vi.mocked(writeCommentForUser).mockResolvedValue(WRITTEN)
		const env = makeEnv()
		const result = await callTool(
			'write_comment',
			{ boardId: 'board_abc', text: ' Too narrow? ', shapeId: 'box' },
			env,
			'user_abc'
		)

		expect(writeCommentForUser).toHaveBeenCalledWith(env, 'user_abc', {
			boardId: 'board_abc',
			text: 'Too narrow?',
			// Not named in the call, and neither the OAuth client nor the User-Agent is one we know.
			agentName: 'Agent',
			agentClient: null,
			target: { kind: 'shape', shapeId: 'shape:box' },
		})
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text)).toEqual({
			boardId: 'board_abc',
			threadId: 'comment-thread:t',
			commentId: 'comment:c',
			pageId: 'page:a',
			newThread: true,
			url: 'https://render.example/f/board_abc?comment=comment-thread%3At',
		})
	})

	// read_page_comments reads Postgres, so an agent that misses its comment there would post it again.
	it('tells the agent not to retry a comment that has not reached Postgres yet', async () => {
		vi.mocked(writeCommentForUser).mockResolvedValue({ ...WRITTEN, queued: true })
		const result = await callTool('write_comment', {
			boardId: 'board_abc',
			text: 'Hi',
			threadId: 't',
		})
		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text)).toMatchObject({
			commentId: 'comment:c',
			queued: true,
			note: COMMENT_QUEUED_NOTE,
		})
	})

	it('records what was written, and whether it reached Postgres', async () => {
		vi.mocked(writeCommentForUser).mockResolvedValue({ ...WRITTEN, queued: true })
		const env = makeEnv()
		await callTool(
			'write_comment',
			{ boardId: 'board_abc', text: 'Hi @[Ada](user_ada) and @[Bo](user_bo)', shapeId: 'box' },
			env
		)
		expect(
			datapointsNamed(env, 'mcp_comment_write').map((point) => ({
				blobs: point.blobs.slice(-3),
				doubles: point.doubles,
			}))
		).toEqual([{ blobs: ['target:shape', 'stored:queued', 'client:none'], doubles: [2] }])
	})

	it('records no comment write for a refused one', async () => {
		vi.mocked(writeCommentForUser).mockResolvedValue({
			ok: false,
			reason: 'thread_resolved',
			result: { content: [{ type: 'text', text: 'Resolved' }], isError: true },
		})
		const env = makeEnv()
		await callTool('write_comment', { boardId: 'board_abc', text: 'Hi', threadId: 't' }, env)
		expect(datapointsNamed(env, 'mcp_comment_write')).toEqual([])
	})

	it('passes a permission refusal through with its own telemetry reason', async () => {
		vi.mocked(writeCommentForUser).mockResolvedValue({
			ok: false,
			reason: 'comment_forbidden',
			result: { content: [{ type: 'text', text: 'View-only' }], isError: true },
		})
		const env = makeEnv()
		const result = await callTool(
			'write_comment',
			{ boardId: 'board_abc', text: 'Hi', threadId: 't' },
			env
		)
		expect(result).toEqual({ content: [{ type: 'text', text: 'View-only' }], isError: true })
		expect(blobValuesOf(env, 'mcp_server_tool_call', 'reason')).toEqual(['comment_forbidden'])
	})

	it('rejects a call with no text or no target before touching the board', async () => {
		const noText = await callTool('write_comment', { boardId: 'board_abc', threadId: 't' })
		expect(noText.isError).toBe(true)
		expect(noText.content[0].text).toContain('text is required')
		const noTarget = await callTool('write_comment', { boardId: 'board_abc', text: 'Hi' })
		expect(noTarget.isError).toBe(true)
		expect(noTarget.content[0].text).toContain('Say where the comment goes')
		expect(writeCommentForUser).not.toHaveBeenCalled()
	})

	it('reports a failed write as a tool error', async () => {
		vi.mocked(writeCommentForUser).mockRejectedValue(new Error('object reset'))
		const result = await callTool('write_comment', {
			boardId: 'board_abc',
			text: 'Hi',
			x: 1,
			y: 2,
			page: 'page:a',
		})
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toBe(
			'Could not post the comment: the comment could not be saved.'
		)
	})
})

describe('image tools', () => {
	it('returns the upload ticket with how to use it', async () => {
		vi.mocked(createImageUpload).mockResolvedValue({
			ok: true,
			ticket: {
				uploadId: 'abc-shot-png',
				uploadUrl: 'https://app.example/api/app/mcp/uploads/abc-shot-png?token=t',
				method: 'PUT',
				headers: { 'Content-Type': 'image/png' },
				maxBytes: 10,
				expiresAt: '2026-01-01T00:10:00.000Z',
			},
		})
		const result = await callTool(
			'create_image_upload',
			{ boardId: 'board_abc', mimeType: 'image/png', name: 'shot.png' },
			makeEnv(),
			'user_abc'
		)
		expect(vi.mocked(createImageUpload).mock.calls[0].slice(2)).toEqual([
			'user_abc',
			{ boardId: 'board_abc', mimeType: 'image/png', name: 'shot.png' },
		])
		const ticket = JSON.parse(result.content[0].text)
		expect(ticket).toMatchObject({ uploadId: 'abc-shot-png', method: 'PUT' })
		expect(ticket.note).toContain('curl -T')
	})

	it('returns where the image landed, with a link to the board', async () => {
		vi.mocked(addImageForUser).mockResolvedValue({
			ok: true,
			shapeId: 'shape:x',
			pageId: 'page:a',
			pageName: 'Cover',
			x: 10,
			y: 20,
			w: 800,
			h: 600,
		})
		const result = await callTool(
			'add_image',
			{ boardId: 'board_abc', uploadId: 'abc-shot-png', x: 10, y: 20 },
			makeEnv(),
			'user_abc'
		)
		expect(vi.mocked(addImageForUser).mock.calls[0].slice(1)).toEqual([
			'user_abc',
			{
				boardId: 'board_abc',
				source: { kind: 'upload', uploadId: 'abc-shot-png' },
				pageId: null,
				position: { x: 10, y: 20 },
				w: null,
				altText: null,
			},
		])
		expect(JSON.parse(result.content[0].text)).toEqual({
			shapeId: 'shape:x',
			pageId: 'page:a',
			pageName: 'Cover',
			x: 10,
			y: 20,
			w: 800,
			h: 600,
			url: 'https://render.example/f/board_abc',
		})
	})

	it('tells the model what went wrong when the image is refused', async () => {
		vi.mocked(addImageForUser).mockResolvedValue({
			ok: false,
			reason: 'upload_not_found',
			uploadId: 'nope',
		})
		const result = await callTool('add_image', { boardId: 'b', uploadId: 'nope' }, makeEnv())
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('No uploaded image for uploadId "nope"')
	})
})

describe('page tools', () => {
	function pageEnv(writeMcpPageEdit: (...args: any[]) => Promise<unknown>) {
		return makeEnv({
			TLDR_DOC: makeFakeFileDurableObjectNamespace(openTab(), { writeMcpPageEdit }),
		})
	}
	const written = {
		ok: true,
		page: { id: 'page:new', name: 'Ideas' },
		pages: [
			{ index: 0, id: 'page:a', name: 'Page 1' },
			{ index: 1, id: 'page:new', name: 'Ideas' },
		],
	}

	it('passes each tool’s edit to the board and returns the pages afterwards', async () => {
		const cases: Array<[string, Record<string, unknown>, unknown]> = [
			['create_page', { name: 'Ideas' }, { kind: 'create', name: 'Ideas', position: null }],
			['create_page', { position: 0 }, { kind: 'create', name: null, position: 0 }],
			[
				'rename_page',
				{ page: 'page:a', name: ' Intro ' },
				{ kind: 'rename', page: { kind: 'id', id: 'page:a' }, name: 'Intro' },
			],
			['delete_page', { page: 1 }, { kind: 'delete', page: { kind: 'ordinal', ordinal: 1 } }],
			[
				'move_page',
				{ page: 'page:a', position: 1 },
				{ kind: 'move', page: { kind: 'id', id: 'page:a' }, position: 1 },
			],
		]
		for (const [tool, args, edit] of cases) {
			const write = vi.fn(async () => written)
			const result = await callTool(
				tool,
				{ boardId: 'board_abc', ...args },
				pageEnv(write),
				'user_abc'
			)
			expect(write).toHaveBeenCalledWith({ fileId: 'board_abc', userId: 'user_abc', edit })
			expect(JSON.parse(result.content[0].text)).toEqual({
				page: written.page,
				pages: written.pages,
			})
		}
	})

	it('refuses an edit with no page before reaching the board', async () => {
		const write = vi.fn(async () => written)
		for (const [tool, args] of [
			['delete_page', {}],
			['rename_page', { name: 'X' }],
			['move_page', { position: 0 }],
		] as const) {
			const result = await callTool(tool, { boardId: 'b', ...args }, pageEnv(write))
			expect(result.isError).toBe(true)
			expect(result.content[0].text).toContain('page is required')
		}
		const blank = await callTool(
			'rename_page',
			{ boardId: 'b', page: 0, name: '  ' },
			pageEnv(write)
		)
		expect(blank.content[0].text).toContain('name must be a non-empty string')
		const negative = await callTool(
			'move_page',
			{ boardId: 'b', page: 0, position: -1 },
			pageEnv(write)
		)
		expect(negative.content[0].text).toContain('position must be a non-negative integer')
		expect(write).not.toHaveBeenCalled()
	})

	it('tells the model why the board refused the edit', async () => {
		const refusals: Array<[unknown, string]> = [
			[{ ok: false, reason: 'last_page' }, 'must keep at least one page'],
			[{ ok: false, reason: 'pages_forbidden' }, 'view-only link'],
			[
				{ ok: false, reason: 'page_not_found', page: { kind: 'id', id: 'page:x' }, pageCount: 2 },
				'No page with id "page:x"',
			],
			[
				{ ok: false, reason: 'position_out_of_range', maxPosition: 1 },
				'highest position this can take is 1',
			],
		]
		for (const [refusal, message] of refusals) {
			const result = await callTool(
				'delete_page',
				{ boardId: 'b', page: 0 },
				pageEnv(async () => refusal)
			)
			expect(result.isError).toBe(true)
			expect(result.content[0].text).toContain(message)
		}
	})
})

describe('send_feedback', () => {
	const WEBHOOK = 'https://discord.example/api/webhooks/1/token'

	function stubDiscord(response = new Response(null, { status: 204 })) {
		const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => response)
		vi.stubGlobal('fetch', fetchMock)
		return fetchMock
	}

	function postedPayload(fetchMock: ReturnType<typeof stubDiscord>) {
		return JSON.parse(fetchMock.mock.calls[0][1].body as string)
	}

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('posts the report to Discord with what the server knows about the agent', async () => {
		const fetchMock = stubDiscord()
		const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK, WORKER_NAME: 'staging' })
		const result = await rpcResult(
			await mcpServer(
				makeRpcRequest(
					'tools/call',
					{
						name: 'send_feedback',
						arguments: {
							message: ' get_page_info said the tab was closed, but it was open. ',
							agent: 'Claude Code, Claude Opus 5.5',
						},
					},
					{
						userId: 'user_1234wxyz',
						userAgent: 'claude-code/2.1.0',
						clientId: 'https://claude.ai/oauth/claude-code-client-metadata',
					}
				),
				env
			)
		)

		expect(result.isError).toBeUndefined()
		expect(JSON.parse(result.content[0].text)).toEqual({ sent: true, type: 'bug' })
		expect(fetchMock).toHaveBeenCalledTimes(1)
		expect(fetchMock.mock.calls[0][0]).toBe(WEBHOOK)
		expect(postedPayload(fetchMock)).toEqual({
			username: 'MCP feedback (staging)',
			allowed_mentions: { parse: [] },
			embeds: [
				{
					title: 'MCP feedback',
					color: 0xe5484d,
					description: 'get_page_info said the tab was closed, but it was open.',
					fields: [
						{ name: 'Type', value: '🐛 Bug', inline: true },
						{ name: 'Source', value: 'dotcom MCP server', inline: true },
						{ name: 'Agent', value: 'Claude Code, Claude Opus 5.5', inline: true },
						{ name: 'Client', value: 'claude', inline: true },
						{ name: 'User', value: '`user_1234wxyz`' },
						{ name: 'isAdmin', value: 'false', inline: true },
						{
							name: 'Client id',
							value: '`https://claude.ai/oauth/claude-code-client-metadata`',
						},
						{ name: 'User-Agent', value: '`claude-code/2.1.0`' },
					],
				},
			],
		})
		expect(blobValuesOf(env, 'mcp_server_tool_call', 'outcome')).toEqual(['ok'])
	})

	it('needs only a message, and leaves out what the caller did not say', async () => {
		const fetchMock = stubDiscord()
		const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK })
		const result = await callTool(
			'send_feedback',
			{ type: 'feature_request', message: 'Let me search inside boards' },
			env
		)
		expect(JSON.parse(result.content[0].text)).toEqual({ sent: true, type: 'feature_request' })
		const embed = postedPayload(fetchMock).embeds[0]
		expect(embed.title).toBe('MCP feedback')
		expect(embed.color).toBe(0x3e63dd)
		expect(embed.fields.map((field: any) => [field.name, field.value])).toEqual([
			['Type', '💡 Feature request'],
			['Source', 'dotcom MCP server'],
			['Agent', 'Not given'],
			['Client', 'Unrecognised'],
			['User', '`user_default`'],
			['isAdmin', 'false'],
			['Client id', 'None'],
			['User-Agent', 'None'],
		])
	})

	it('marks an admin and names their email', async () => {
		const fetchMock = stubDiscord()
		vi.mocked(getAdminEmail).mockResolvedValueOnce('admin@tldraw.com')
		const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK })
		await callTool('send_feedback', { message: 'Broken' }, env, 'user_admin')
		expect(getAdminEmail).toHaveBeenCalledWith(env, 'user_admin')
		const fields = postedPayload(fetchMock).embeds[0].fields
		expect(fields.map((field: any) => [field.name, field.value]).slice(4, 7)).toEqual([
			['User', '`user_admin`'],
			['isAdmin', 'true'],
			['Email', '`admin@tldraw.com`'],
		])
	})

	it('still sends the report when the admin lookup fails', async () => {
		const fetchMock = stubDiscord()
		const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
		vi.mocked(getAdminEmail).mockRejectedValueOnce(new Error('Clerk is down'))
		const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK })
		const result = await callTool('send_feedback', { message: 'Broken' }, env)
		reported.mockRestore()
		expect(JSON.parse(result.content[0].text)).toEqual({ sent: true, type: 'bug' })
		const fields = postedPayload(fetchMock).embeds[0].fields
		expect(fields.find((field: any) => field.name === 'isAdmin').value).toBe('unknown')
		expect(fields.some((field: any) => field.name === 'Email')).toBe(false)
	})

	it('sends the report without waiting more than 2s on a slow admin lookup', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
		try {
			const fetchMock = stubDiscord()
			vi.mocked(getAdminEmail).mockReturnValueOnce(new Promise(() => {}))
			const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK })
			const pending = callTool('send_feedback', { message: 'Broken' }, env)
			await vi.advanceTimersByTimeAsync(1_999)
			expect(fetchMock).not.toHaveBeenCalled()
			await vi.advanceTimersByTimeAsync(1)
			const result = await pending
			expect(JSON.parse(result.content[0].text)).toEqual({ sent: true, type: 'bug' })
			const fields = postedPayload(fetchMock).embeds[0].fields
			expect(fields.find((field: any) => field.name === 'isAdmin').value).toBe('unknown')
		} finally {
			reported.mockRestore()
			vi.useRealTimers()
		}
	})

	it('tells a call proxied by the Codex app from a direct one by its User-Agent', async () => {
		const sources = []
		for (const userAgent of ['tldraw-codex-plugin', 'codex-cli/0.50.0']) {
			const fetchMock = stubDiscord()
			const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK })
			await mcpServer(
				makeRpcRequest(
					'tools/call',
					{ name: 'send_feedback', arguments: { message: 'Broken' } },
					{ userAgent }
				),
				env
			)
			const fields = postedPayload(fetchMock).embeds[0].fields
			sources.push(fields.find((field: any) => field.name === 'Source').value)
		}
		expect(sources).toEqual(['Codex app', 'dotcom MCP server'])
	})

	it('rejects bad input before posting anything', async () => {
		const fetchMock = stubDiscord()
		const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK })
		const cases = [
			[{}, 'message is required'],
			[{ message: 'x', type: 'rant' }, 'type must be one of'],
			[{ message: 'x', agent: 'y'.repeat(201) }, 'agent must be at most 200 characters'],
			[{ message: 'x'.repeat(3501) }, 'at most 3500 characters'],
		] as const
		for (const [args, error] of cases) {
			const result = await callTool('send_feedback', args, env)
			expect(result.isError).toBe(true)
			expect(result.content[0].text).toContain(error)
		}
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('says so when no webhook is configured on a deployment', async () => {
		const fetchMock = stubDiscord()
		const limit = vi.fn(async () => ({ success: true }))
		const env = makeEnv({ MCP_SERVER_FEEDBACK_RATE_LIMITER: { limit } })
		const result = await callTool('send_feedback', { message: 'Broken' }, env)
		// Checked before the rate limit, so a call that can't be sent doesn't spend the budget.
		expect(limit).not.toHaveBeenCalled()
		expect(result).toEqual({
			content: [
				{ type: 'text', text: 'Feedback is not set up on this deployment, so it was not sent.' },
			],
			isError: true,
		})
		expect(fetchMock).not.toHaveBeenCalled()
		expect(blobValuesOf(env, 'mcp_server_tool_call', 'reason')).toEqual(['feedback_not_configured'])
	})

	it('logs the report instead of posting it in local dev', async () => {
		const fetchMock = stubDiscord()
		const log = vi.spyOn(console, 'log').mockImplementation(() => {})
		const result = await callTool(
			'send_feedback',
			{ message: 'Broken' },
			makeEnv({ IS_LOCAL: '1' })
		)
		expect(JSON.parse(result.content[0].text)).toEqual({ sent: true, type: 'bug' })
		expect(fetchMock).not.toHaveBeenCalled()
		expect(log).toHaveBeenCalledWith('MCP feedback:', expect.stringContaining('Broken'))
		log.mockRestore()
	})

	it('reports a Discord failure without its details', async () => {
		stubDiscord(new Response(`webhook token invalid ${'x'.repeat(1000)}`, { status: 401 }))
		const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
		const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK })
		const result = await callTool('send_feedback', { message: 'Broken' }, env)
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toBe(
			'Could not send the feedback: the feedback could not be delivered.'
		)
		expect(blobValuesOf(env, 'mcp_server_tool_call', 'reason')).toEqual(['feedback_send_error'])

		// Without a ctx there is no Sentry, so the report goes to console.error with the same context.
		const [, context, error] = reported.mock.calls[0]
		reported.mockRestore()
		expect((error as Error).message).toBe('Discord webhook failed (401)')
		expect(context).toMatchObject({ type: 'bug', discord_status: 401 })
		expect((context as any).discord_detail).toHaveLength(500)
		expect((context as any).discord_detail).toMatch(/^webhook token invalid x+$/)
	})

	it('gives up on a Discord webhook that does not answer', async () => {
		const fetchMock = vi.fn(
			(_url: string, init: RequestInit) =>
				new Promise<Response>((_resolve, reject) => {
					init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
				})
		)
		vi.stubGlobal('fetch', fetchMock)
		// Fake timers don't drive AbortSignal.timeout, so the test fires the timeout itself.
		const timeout = new AbortController()
		const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
		try {
			const env = makeEnv({ DISCORD_MCP_FEEDBACK_WEBHOOK_URL: WEBHOOK })
			const pending = callTool('send_feedback', { message: 'Broken' }, env)
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
			expect(timeoutSpy).toHaveBeenCalledWith(5_000)
			timeout.abort(new DOMException('The operation timed out.', 'TimeoutError'))
			const result = await pending
			expect(result.isError).toBe(true)
			expect(result.content[0].text).toBe(
				'Could not send the feedback: the feedback could not be delivered.'
			)
			expect(blobValuesOf(env, 'mcp_server_tool_call', 'reason')).toEqual(['feedback_send_error'])
		} finally {
			timeoutSpy.mockRestore()
		}
	})
})

describe('get_board_info', () => {
	it('returns the board name, page count, and stable page ids as well as indexes', async () => {
		mockPublishedBoard()
		const result = await callTool('get_board_info', { boardId: 'abc' }, undefined, 'user_1')

		expect(JSON.parse(result.content[0].text)).toEqual({
			name: 'My Board',
			pageCount: 3,
			pages: [
				{ index: 0, id: 'page:a', name: 'Cover', hasContent: true },
				{ index: 1, id: 'page:b', name: 'Ideas', hasContent: true },
				{ index: 2, id: 'page:c', name: 'Blank', hasContent: false },
			],
		})
	})

	it('resolves a shared file id without trying it as a published board', async () => {
		grantReadAccess()
		vi.mocked(getSharedFileInfo).mockResolvedValue({ id: 'f1', shared: true, isDeleted: false })
		vi.mocked(getSharedFileRoomSnapshot).mockResolvedValue(makeSnapshot(PAGES))
		const env = makeEnv({ ROOMS: makeFakeRoomsBucket() })

		const result = await callTool('get_board_info', { boardId: 'f1' }, env, 'user_2')

		expect(JSON.parse(result.content[0].text).pageCount).toBe(3)
		expect(getPublishedFileInfo).not.toHaveBeenCalled()
	})

	it('lists the people a comment on the file can mention, marking the caller', async () => {
		grantReadAccess()
		vi.mocked(getSharedFileInfo).mockResolvedValue({ id: 'f1', shared: true, isDeleted: false })
		vi.mocked(getSharedFileRoomSnapshot).mockResolvedValue(makeSnapshot(PAGES))
		vi.mocked(readMentionableUsers).mockResolvedValueOnce([
			{ id: 'user_2', name: 'Me' },
			{ id: 'user_ada', name: 'Ada' },
		])

		const result = await callTool(
			'get_board_info',
			{ boardId: 'f1' },
			makeEnv({ ROOMS: makeFakeRoomsBucket() }),
			'user_2'
		)

		expect(JSON.parse(result.content[0].text).people).toEqual([
			{ id: 'user_2', name: 'Me', isCurrentUser: true },
			{ id: 'user_ada', name: 'Ada', isCurrentUser: false },
		])
		expect(readMentionableUsers).toHaveBeenCalledWith(expect.anything(), 'f1', 'user_2')
	})

	// The roster is extra to the board's info: the first tool an agent calls must still answer.
	it('lists nobody rather than failing when the roster read fails', async () => {
		grantReadAccess()
		vi.mocked(getSharedFileInfo).mockResolvedValue({ id: 'f1', shared: true, isDeleted: false })
		vi.mocked(getSharedFileRoomSnapshot).mockResolvedValue(makeSnapshot(PAGES))
		vi.mocked(readMentionableUsers).mockRejectedValueOnce(new Error('pool timeout'))

		const result = await callTool(
			'get_board_info',
			{ boardId: 'f1' },
			makeEnv({ ROOMS: makeFakeRoomsBucket() }),
			'user_2'
		)

		expect(result.isError).toBeFalsy()
		const info = JSON.parse(result.content[0].text)
		expect(info.people ?? null).toBeNull()
		expect(info.pages.length).toBeGreaterThan(0)
	})

	// The persisted snapshot is seconds behind the room, so an agent reading straight after a page
	// edit would miss it.
	it('reads a file board from its room, not the persisted snapshot', async () => {
		grantReadAccess()
		const readMcpBoardOutline = vi.fn(async ({ page }: { page: PageSelector | null }) => ({
			ok: true,
			outline: getSnapshotOutline(makeSnapshot(PAGES), page),
		}))
		const env = makeEnv({
			TLDR_DOC: makeFakeFileDurableObjectNamespace(openTab(), { readMcpBoardOutline }),
		})

		const result = await callTool('get_board_info', { boardId: 'f1' }, env, 'user_2')

		expect(JSON.parse(result.content[0].text).pageCount).toBe(3)
		expect(readMcpBoardOutline).toHaveBeenCalledWith({ fileId: 'f1', userId: 'user_2', page: null })
		expect(getSharedFileRoomSnapshot).not.toHaveBeenCalled()
	})

	// The snapshot's `document` name is a mirror the room writes only when the file row is updated, so
	// reading it reported a board as unnamed until its row was first renamed, shared, published or
	// moved.
	describe('board name', () => {
		async function boardInfoName(fileName: string, documentName: string) {
			grantReadAccess(fileName)
			vi.mocked(getSharedFileInfo).mockResolvedValue({ id: 'f1', shared: true, isDeleted: false })
			vi.mocked(getSharedFileRoomSnapshot).mockResolvedValue(makeSnapshot(PAGES, documentName))
			const env = makeEnv({ ROOMS: makeFakeRoomsBucket() })
			const result = await callTool('get_board_info', { boardId: 'f1' }, env)
			return JSON.parse(result.content[0].text).name
		}

		it.each(['Q4 planning scratch', 'Wed 5:38 PM'])(
			'reports the stored board name %s before the first rename',
			async (name) => {
				expect(await boardInfoName(name, '')).toBe(name)
			}
		)
		// The mirror catches up only once the room persists; the row is right as soon as it commits.
		it('reports a rename from the file row, not the mirror', async () => {
			expect(await boardInfoName('Renamed', 'Old name')).toBe('Renamed')
		})

		// The same value search_boards reports for the same row, so the two tools cannot disagree.
		it('reports a blank name the way search_boards does', async () => {
			expect(await boardInfoName('  ', 'Stale mirror')).toBe('')
		})

		// Served as the published copy: viewers and the link preview see the name it was published
		// under.
		it('reads a published board’s name from its published snapshot', async () => {
			mockPublishedBoard(makeSnapshot(PAGES, 'Published title'))
			const result = await callTool('get_board_info', { boardId: 'abc' })
			expect(JSON.parse(result.content[0].text).name).toBe('Published title')
		})
	})

	it('errors when no board resolves for this caller', async () => {
		vi.mocked(getSharedFileInfo).mockResolvedValue(null)
		vi.mocked(getPublishedFileInfo).mockResolvedValue(null)

		const result = await callTool('get_board_info', { boardId: 'missing' }, undefined, 'user_3')
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('No board was found with this id')
	})

	// A board that resolves but whose snapshot read fails is not an empty board. Saying "no saved
	// content" would tell the caller the board is fine and simply blank, and would leave the real
	// failure with no trace. The caller hears that the read failed — but in bounded words: pg errors
	// carry the database host, port, and username, none of which is the caller's business.
	it('surfaces a failed snapshot read without leaking the underlying error', async () => {
		mockPublishedBoard()
		// `Once` so the rejection can't leak into later tests (clearAllMocks resets call history, not
		// implementations).
		vi.mocked(getPublishedRoomSnapshot).mockRejectedValueOnce(
			new Error('connect ECONNREFUSED 10.0.0.5:5432')
		)

		const result = await callTool('get_board_info', { boardId: 'abc' }, undefined, 'user_4')
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toBe(
			"Could not read board info: the board's saved content could not be read."
		)
		expect(result.content[0].text).not.toContain('no saved content')
	})

	// The two failure tests above both go through BoardSnapshotReadError, which `recordAs` passes
	// through unchanged — so nothing else here pins the other half of the narrowing. This tool starts
	// no render, and the classifier defaults anything it does not recognise to a render failure.
	it('reports a raw board lookup failure as a database error, not a render one', async () => {
		vi.mocked(hasReadAccessToFile).mockRejectedValueOnce(
			new Error('connect ECONNREFUSED 10.0.0.5:5432')
		)

		const result = await callTool('get_board_info', { boardId: 'abc' }, undefined, 'user_5')
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toBe(
			'Could not read board info: the board database could not be reached.'
		)
	})

	it('errors for a shared file with no saved content', async () => {
		grantReadAccess()
		vi.mocked(getSharedFileRoomSnapshot).mockResolvedValueOnce(undefined as never)

		const result = await callTool('get_board_info', { boardId: 'e' }, makeEnv(), 'user_9')

		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('no saved content')
		// An empty file the caller can see is still their board: it must not fall through to the
		// published lookup and get misreported as not found.
		expect(result.content[0].text).not.toContain('No board was found')
		expect(getPublishedFileInfo).not.toHaveBeenCalled()
	})

	// The room checks access again itself, and a board un-shared in between is not told apart from one
	// that never existed.
	it('reports a board the room refuses as not found', async () => {
		grantReadAccess()
		vi.mocked(getPublishedFileInfo).mockResolvedValue(null)
		const env = makeEnv({
			TLDR_DOC: makeFakeFileDurableObjectNamespace(openTab(), {
				readMcpBoardOutline: async () => ({ ok: false, reason: 'not_found' }),
			}),
		})

		const result = await callTool('get_board_info', { boardId: 'f' }, env, 'user_5')
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('No board was found with this id')
	})
})

describe('page and cluster info', () => {
	it('lists one cluster per top-level shape', async () => {
		mockSharedBoard()
		const result = await callTool(
			'get_page_info',
			{ boardId: 'abc', page: 'page:a' },
			undefined,
			'user_6'
		)
		const info = JSON.parse(result.content[0].text)

		expect(info.name).toBe('Cover')
		expect(info.clusters).toHaveLength(2)
		// The fixture's shapes carry no text, so there are no keywords, and each is labelled by what it
		// holds. Its geo records name no geo, so they read as plain geo shapes. Nothing is measured, so
		// neither has a position.
		expect(info.clusters).toEqual([
			{
				id: expect.stringMatching(/^cluster:/),
				numberOfShapes: 1,
				label: '1 geo shape',
				keywords: [],
				bounds: null,
			},
			{
				id: expect.stringMatching(/^cluster:/),
				numberOfShapes: 1,
				label: '1 geo shape',
				keywords: [],
				bounds: null,
			},
		])
	})

	it('returns the shapes in a cluster', async () => {
		mockSharedBoard()
		const env = makeEnv()
		const clusterId = await firstClusterId(env, 'user_7', 'abc')
		const result = await callTool('get_cluster_info', { boardId: 'abc', clusterId }, env, 'user_7')
		const info = JSON.parse(result.content[0].text)

		expect(info).toMatchObject({
			clusters: [{ clusterId, numberOfShapes: 1, shapes: [{ id: 'shape:page:a-0' }] }],
		})
	})

	// One agent took 44 calls to read a flowchart, one per cluster, under a limit of about ten a
	// minute. Several ids are one call, and still one measure.
	it('returns several clusters in the order asked, from one measure', async () => {
		mockSharedBoard()
		// Listed in a different env, so this one has nothing cached and has to measure.
		const listed = await callTool('get_page_info', { boardId: 'abc' }, makeEnv(), 'user_7b')
		const [first, second] = JSON.parse(listed.content[0].text).clusters.map((c: any) => c.id)
		const tab = openTab()
		const env = makeEnv({ tab })

		const result = await callTool(
			'get_cluster_info',
			{ boardId: 'abc', clusterIds: [second, first] },
			env,
			'user_7b'
		)

		expect(JSON.parse(result.content[0].text)).toMatchObject({
			clusters: [
				{ clusterId: second, shapes: [{ id: 'shape:page:a-1' }] },
				{ clusterId: first, shapes: [{ id: 'shape:page:a-0' }] },
			],
		})

		expect(tab).toHaveBeenCalledOnce()
		expect(tab).toHaveBeenCalledWith(
			'user_7b',
			expect.objectContaining({ mode: 'read', clusterIds: [second, first] })
		)
	})

	it('refuses the whole call when any cluster id is unknown, naming the missing ones', async () => {
		mockSharedBoard()
		const env = makeEnv()
		const clusterId = await firstClusterId(env, 'user_7c', 'abc')

		const result = await callTool(
			'get_cluster_info',
			{ boardId: 'abc', clusterIds: [clusterId, 'cluster:nope'] },
			env,
			'user_7c'
		)

		expect(result).toMatchObject({
			isError: true,
			content: [
				{
					text: 'No cluster on page 0 with id "cluster:nope". Call get_page_info to list this page\'s clusters.',
				},
			],
		})
		expect(failureBlobsOf(env)).toEqual(['failure:none', 'failure:cluster_not_found'])
	})

	// A shape's rich text is a deeply nested ProseMirror document, and a geo shape's label is not on
	// the record under any key at all — so the editor's getText answer replaces it on the way out.
	it('replaces rich text with the plain text the editor reported', async () => {
		mockSharedBoard()
		const env = makeEnv({
			tab: openTab({
				'shape:page:a-0': { x: 0, y: 0, w: 10, h: 10, text: 'Checkout total' },
				'shape:page:a-1': { x: 5000, y: 0, w: 10, h: 10 },
			}),
		})

		const clusterId = await firstClusterId(env, 'user_8', 'abc')
		const result = await callTool('get_cluster_info', { boardId: 'abc', clusterId }, env, 'user_8')
		const shape = JSON.parse(result.content[0].text).clusters[0].shapes[0]

		expect(shape.props.text).toBe('Checkout total')
		expect(shape.props.richText).toBeUndefined()
		expect(shape.id).toBe('shape:page:a-0')
		expect(shape.typeName).toBeUndefined()
		expect(shape.plainText).toBeUndefined()
	})
})

describe('the open tab', () => {
	const CLUSTER_ID = 'cluster:any'

	async function screenshot(env: Environment, boardId = 'abc') {
		const pageInfo = await callTool('get_page_info', { boardId }, env, 'user_tab')
		const clusters = JSON.parse(pageInfo.content[0].text).clusters
		return callTool(
			'get_cluster_screenshot',
			{ boardId, clusterIds: [clusters[0].id] },
			env,
			'user_tab'
		)
	}

	beforeEach(() => {
		mockSharedBoard()
	})

	it('reads a page in the tab of the user who asked', async () => {
		const tab = openTab({ 'shape:page:a-0': { x: 0, y: 0, w: 10, h: 10, text: 'From the tab' } })

		const result = await callTool('get_page_info', { boardId: 'abc' }, makeEnv({ tab }), 'user_tab')

		expect(tab).toHaveBeenCalledWith('user_tab', {
			mode: 'read',
			page: { kind: 'ordinal', ordinal: 0 },
			clusterIds: [],
		})
		expect(JSON.parse(result.content[0].text).clusters.map((c: any) => c.label)).toContain(
			'From the tab'
		)
	})

	it('captures a cluster, framing only its shapes, and answers with the image', async () => {
		const tab = openTab()

		const result = await screenshot(makeEnv({ tab }))

		// This tab measured no boxes, so there is no aspect ratio to match: the size falls back to the
		// thumbnail's ratio at the full 2560px.
		expect(tab).toHaveBeenLastCalledWith('user_tab', {
			mode: 'screenshot',
			pageId: 'page:a',
			shapeIds: ['shape:page:a-0'],
			theme: 'light',
			width: 2560,
			height: 1344,
		})
		expect(result.content).toEqual([
			{ type: 'text', text: 'Cover' },
			{ type: 'image', data: PNG, mimeType: 'image/png' },
		])
	})

	it('captures several clusters into one image, asking for the union of their shapes', async () => {
		const tab = openTab()
		const env = makeEnv({ tab })
		const pageInfo = await callTool('get_page_info', { boardId: 'abc' }, env, 'user_tab')
		const clusterIds = JSON.parse(pageInfo.content[0].text)
			.clusters.slice(0, 2)
			.map((cluster: any) => cluster.id)

		const result = await callTool(
			'get_cluster_screenshot',
			{ boardId: 'abc', clusterIds },
			env,
			'user_tab'
		)

		const request = tab.mock.lastCall![1] as TabRenderScreenshotRequest
		expect([...request.shapeIds!].sort()).toEqual(['shape:page:a-0', 'shape:page:a-1'])
		expect(tab.mock.calls.filter(([, job]) => job.mode === 'screenshot')).toHaveLength(1)
		expect(result.content.filter((block: any) => block.type === 'image')).toEqual([
			{ type: 'image', data: PNG, mimeType: 'image/png' },
		])
	})

	describe('sizing to the clusters', () => {
		// One wide cluster and one far-off square, so neither merges into the other.
		const measuredTab = () =>
			openTab({
				'shape:page:a-0': { x: 0, y: 0, w: 400, h: 100 },
				'shape:page:a-1': { x: 10_000, y: 10_000, w: 80, h: 80 },
			})

		async function clusterIdWithWidth(env: Environment, w: number) {
			const pageInfo = await callTool('get_page_info', { boardId: 'abc' }, env, 'user_tab')
			return JSON.parse(pageInfo.content[0].text).clusters.find(
				(cluster: any) => cluster.bounds?.w === w
			).id as string
		}

		it('asks for a smaller size when the agent does', async () => {
			const tab = measuredTab()
			const env = makeEnv({ tab })
			const clusterId = await clusterIdWithWidth(env, 400)

			await callTool(
				'get_cluster_screenshot',
				{ boardId: 'abc', clusterIds: [clusterId], size: 800 },
				env,
				'user_tab'
			)

			expect(tab.mock.lastCall![1]).toMatchObject({ width: 800, height: 200 })
		})

		it('frames several clusters on the box around all of them', async () => {
			const tab = measuredTab()
			const env = makeEnv({ tab })
			const pageInfo = await callTool('get_page_info', { boardId: 'abc' }, env, 'user_tab')
			const clusterIds = JSON.parse(pageInfo.content[0].text).clusters.map((c: any) => c.id)
			expect(clusterIds).toHaveLength(2)

			await callTool('get_cluster_screenshot', { boardId: 'abc', clusterIds }, env, 'user_tab')

			// The union runs from (0, 0) to (10080, 10080): a square.
			expect(tab.mock.lastCall![1]).toMatchObject({ width: 2560, height: 2560 })
		})
	})

	it('tells the agent to have the user open the board when no tab has it', async () => {
		const env = makeEnv({ tab: tabAnswering({ status: 'no_tab' }) })

		for (const result of [
			await callTool('get_page_info', { boardId: 'abc' }, env, 'user_tab'),
			await callTool(
				'get_cluster_info',
				{ boardId: 'abc', clusterIds: [CLUSTER_ID] },
				env,
				'user_tab'
			),
			await callTool(
				'get_cluster_screenshot',
				{ boardId: 'abc', clusterIds: [CLUSTER_ID] },
				env,
				'user_tab'
			),
		]) {
			expect(result.isError).toBe(true)
			expect(result.content[0].text).toContain('not open in a browser tab')
			expect(result.content[0].text).toContain('/f/abc')
		}
		expect(failureBlobsOf(env)).toContain('failure:tab_not_open')
	})

	it('still answers get_board_info with no tab, since it needs no editor', async () => {
		const tab = tabAnswering({ status: 'no_tab' })

		const result = await callTool(
			'get_board_info',
			{ boardId: 'abc' },
			makeEnv({ tab }),
			'user_tab'
		)

		expect(result.isError).toBeUndefined()
		expect(tab).not.toHaveBeenCalled()
	})

	it.each<[TabRenderOutcome, string]>([
		[{ status: 'ack_timeout' }, 'tab_ack_timeout'],
		[{ status: 'room_timeout' }, 'tab_room_timeout'],
		[{ status: 'work_timeout' }, 'tab_work_timeout'],
		[{ status: 'declined', reason: 'busy' }, 'tab_busy'],
		[{ status: 'declined', reason: 'page_not_current' }, 'tab_page_not_current'],
		// A reply of the wrong kind for the job.
		[{ status: 'page_not_found', reason: 'no_pages', pageCount: 0 }, 'tab_failed'],
	])('answers %j with a tool error, recorded as %s', async (outcome, reason) => {
		const open = openTab()
		const tab = vi.fn(async (userId: string, request: TabRenderRequest) =>
			request.mode === 'read' ? open(userId, request) : outcome
		) as FakeTab
		const env = makeEnv({ tab })

		const result = await screenshot(env)

		expect(result.isError).toBe(true)
		expect(failureBlobsOf(env)).toContain(`failure:${reason}`)
	})

	// A published board is a frozen copy; the room behind it holds a different, live document. Choosing
	// the refusal is a row lookup, so the published snapshot isn't read for it.
	it('does not ask a tab about a published board, and says why', async () => {
		denyReadAccess()
		mockPublishedBoard()
		const tab = openTab()

		const result = await callTool('get_page_info', { boardId: 'abc' }, makeEnv({ tab }), 'user_tab')

		expect(tab).not.toHaveBeenCalled()
		expect(getPublishedRoomSnapshot).not.toHaveBeenCalled()
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('published board')
	})

	it('answers with a tool error when the room cannot be reached', async () => {
		const env = makeEnv()
		const objects = env.TLDR_DOC as any
		const get = objects.get
		objects.get = (id: unknown) => ({
			...get(id),
			requestTabRender: async () => {
				throw new Error('room unavailable')
			},
		})

		const result = await callTool('get_page_info', { boardId: 'abc' }, env, 'user_tab')

		expect(result.isError).toBe(true)
		expect(failureBlobsOf(env)).toEqual(['failure:tab_error'])
	})

	it('records how each attempt went, with no board or user identity', async () => {
		const env = makeEnv({ tab: tabAnswering({ status: 'declined', reason: 'page_missing' }) })

		await callTool('get_page_info', { boardId: 'board_private_marker' }, env, 'user_private_marker')

		expect(datapointsNamed(env, 'mcp_tab_render').map((d: any) => d.blobs.slice(2))).toEqual([
			['mode:read', 'outcome:declined', 'reason:page_missing', 'tool:get_page_info', 'client:none'],
		])

		const serialized = JSON.stringify(datapointsNamed(env, 'mcp_tab_render'))
		expect(serialized).not.toContain('board_private_marker')
		expect(serialized).not.toContain('user_private_marker')
	})

	it('records where the time went, and keeps it out of the tool result', async () => {
		const stats = { tabs: 2, roomMs: 40, ackMs: 120 }
		const env = makeEnv({
			tab: tabAnswering({ status: 'declined', reason: 'page_missing', stats } as any),
		})

		const result = await callTool('get_page_info', { boardId: 'abc' }, env, 'user_tab')

		expect(datapointsNamed(env, 'mcp_tab_render').map((d: any) => d.doubles.slice(1))).toEqual([
			[40, 120, 2],
		])
		for (const key of Object.keys(stats)) expect(JSON.stringify(result)).not.toContain(key)
	})
})

describe('apply_ops', () => {
	const OPS = [{ op: 'add', kind: 'box', text: 'Hello', at: { x: 0, y: 0 } }]

	beforeEach(() => {
		grantReadAccess()
	})

	it('applies a batch in the tab as the verified user and reports what landed', async () => {
		const tab = openTab()

		const result = await callTool(
			'apply_ops',
			{ boardId: 'abc', ops: OPS, runId: 'run-1', batchKey: 'key-1' },
			makeEnv({ tab }),
			'user_tab'
		)

		expect(tab).toHaveBeenCalledWith('user_tab', {
			mode: 'apply_ops',
			ops: OPS,
			attribution: { userId: 'user_tab', runId: 'run-1', batchKey: 'key-1' },
		})
		expect(JSON.parse(result.content[0].text)).toEqual({
			pageId: 'page:a',
			pageName: 'Cover',
			batchId: 'batch',
			applied: 1,
			errors: [],
		})
	})

	// The tab keeps {created} refs to the batch itself when no run is named.
	it('names no run when the agent gives none, and passes the page along for the tab to check', async () => {
		const tab = openTab()
		const env = makeEnv({ tab })

		await callTool('apply_ops', { boardId: 'abc', ops: OPS, page: 1 }, env, 'user_tab')
		await callTool('apply_ops', { boardId: 'abc', ops: OPS, page: null }, env, 'user_tab')

		expect(tab.mock.calls.map(([, request]) => request)).toEqual([
			{
				mode: 'apply_ops',
				ops: OPS,
				page: { kind: 'ordinal', ordinal: 1 },
				attribution: { userId: 'user_tab' },
			},
			// A model that fills in every field sends null, which means the page the user is on.
			{ mode: 'apply_ops', ops: OPS, attribution: { userId: 'user_tab' } },
		])
	})

	// create_board followed by apply_ops is the obvious flow, and a new board has no snapshot to read.
	it('works on a board with nothing persisted yet', async () => {
		vi.mocked(getSharedFileRoomSnapshot).mockRejectedValue(new Error('should not be read'))

		const tab = openTab()
		const result = await callTool(
			'apply_ops',
			{ boardId: 'abc', ops: OPS },
			makeEnv({ tab }),
			'user_tab'
		)

		expect(result.isError).toBeUndefined()

		expect(tab).toHaveBeenCalledWith(
			'user_tab',
			expect.objectContaining({ mode: 'apply_ops', ops: OPS })
		)
		expect(JSON.parse(result.content[0].text)).toMatchObject({ applied: 1, errors: [] })
		expect(getSharedFileRoomSnapshot).not.toHaveBeenCalled()
	})

	// A retry on a write that did land would apply it twice, so the agent has to hear the difference
	// between "nothing happened" and "we don't know".
	it.each<[TabRenderOutcome, string, boolean]>([
		[{ status: 'no_tab' }, 'tab_not_open', false],
		[{ status: 'tab_suspended' }, 'tab_suspended', false],
		[{ status: 'reload_needed' }, 'tab_reload_needed', false],
		[{ status: 'ack_timeout' }, 'tab_ack_timeout', false],
		[{ status: 'declined', reason: 'read_only' }, 'tab_read_only', false],
		[{ status: 'declined', reason: 'tab_hidden' }, 'tab_tab_hidden', false],
		[{ status: 'declined', reason: 'apply_failed' }, 'tab_apply_failed', true],
		[{ status: 'declined', reason: 'unconfirmed' }, 'tab_unconfirmed', true],
		[{ status: 'declined', reason: 'already_applied' }, 'tab_already_applied', false],
		[{ status: 'declined', reason: 'batch_unresolved' }, 'tab_batch_unresolved', false],
		[{ status: 'declined', reason: 'batch_key_reused' }, 'tab_batch_key_reused', false],
		[{ status: 'work_timeout' }, 'tab_work_timeout', true],
	])('answers %j as %s', async (outcome, reason, mayHaveApplied) => {
		const env = makeEnv({ tab: tabAnswering(outcome) })

		const result = await callTool('apply_ops', { boardId: 'abc', ops: OPS }, env, 'user_tab')

		expect(result.isError).toBe(true)
		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'reason')).toEqual([reason])
		expect(result.content[0].text.includes('may or may not have applied')).toBe(mayHaveApplied)
	})

	it('reports the page from the tab, not from a field in its result', async () => {
		const tab = tabAnswering({
			status: 'applied',
			pageId: 'page:a',
			pageName: 'Cover',
			result: { applied: 1, pageId: 'page:forged', pageName: 'Forged' },
		})

		const result = await callTool(
			'apply_ops',
			{ boardId: 'abc', ops: OPS },
			makeEnv({ tab }),
			'user_tab'
		)

		expect(JSON.parse(result.content[0].text)).toMatchObject({
			pageId: 'page:a',
			pageName: 'Cover',
		})
	})

	// The object can reset after a tab claimed the batch, so "nothing happened" could be false.
	it('warns that a batch may have applied when the object fails partway', async () => {
		const tab: FakeTab = vi.fn(async () => {
			throw new Error('object reset')
		})

		const result = await callTool(
			'apply_ops',
			{ boardId: 'abc', ops: OPS },
			makeEnv({ tab }),
			'user_tab'
		)

		expect(result.content[0].text).toContain('may or may not have applied')
	})

	it('hands back what the tab said was wrong with a batch', async () => {
		const env = makeEnv({
			tab: tabAnswering({
				status: 'declined',
				reason: 'invalid_ops',
				detail: '✖ Invalid op "add"',
			}),
		})

		const result = await callTool('apply_ops', { boardId: 'abc', ops: OPS }, env, 'user_tab')

		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('nothing was applied')
		expect(result.content[0].text).toContain('Invalid op "add"')
	})

	it('hides inaccessible boards behind a not-found message', async () => {
		denyReadAccess()
		vi.mocked(getPublishedFileInfo).mockResolvedValue(null)
		const tab = openTab()

		const result = await callTool(
			'apply_ops',
			{ boardId: 'abc', ops: OPS },
			makeEnv({ tab }),
			'user_tab'
		)

		expect(result.content[0].text).toContain('No board was found with this id')
		expect(tab).not.toHaveBeenCalled()
	})

	it('says a published board cannot be edited, rather than that it was not found', async () => {
		denyReadAccess()
		mockPublishedBoard()

		const result = await callTool('apply_ops', { boardId: 'abc', ops: OPS }, makeEnv(), 'user_tab')

		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('published board')
	})

	it.each([
		['no ops', { boardId: 'abc', ops: [] }, 'non-empty array'],
		['ops that are not a list', { boardId: 'abc', ops: 'add a box' }, 'non-empty array'],
		[
			'too many ops',
			{ boardId: 'abc', ops: Array.from({ length: 1001 }, () => OPS[0]) },
			'at most 1000',
		],
		['a batch too large to send', { boardId: 'abc', ops: ['x'.repeat(2_000_000)] }, 'too large'],
		['a bad runId', { boardId: 'abc', ops: OPS, runId: 7 }, 'runId'],
		['a bad batchKey', { boardId: 'abc', ops: OPS, batchKey: '' }, 'batchKey'],
	])('refuses %s without reaching a tab', async (_name, args, phrase) => {
		const tab = openTab()

		const result = await callTool('apply_ops', args, makeEnv({ tab }), 'user_tab')

		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain(phrase)
		expect(tab).not.toHaveBeenCalled()
	})
})

describe('live reads', () => {
	beforeEach(() => {
		mockSharedBoard()
	})

	// An agent reading back what it just drew would otherwise wait out the persist interval.
	it('lists what the room holds now, not what R2 last saved', async () => {
		const persisted = vi.fn()
		const env = makeEnv({
			tab: openTab({ 'shape:page:a-0': { x: 0, y: 0, w: 10, h: 10, text: 'Unsaved note' } }),
			ROOMS: { get: persisted, head: persisted },
		})

		const result = await callTool('get_page_info', { boardId: 'abc' }, env, 'user_tab')

		expect(result.isError).toBeUndefined()
		expect(persisted).not.toHaveBeenCalled()

		expect(JSON.parse(result.content[0].text).clusters).toContainEqual(
			expect.objectContaining({ label: 'Unsaved note' })
		)
	})
})

describe('presence', () => {
	const PEER: McpBoardUser = {
		userId: 'user_peer',
		name: 'Peer',
		pageId: 'page:a',
		selectedShapeIds: ['shape:theirs'],
		viewport: { x: 0, y: 0, w: 100, h: 100 },
		lastActiveAt: null,
	}

	beforeEach(() => {
		grantReadAccess()
	})

	it('lists who is on the board without asking a tab', async () => {
		const tab = openTab()

		const result = await callTool(
			'get_board_users',
			{ boardId: 'abc' },
			makeEnv({ tab, boardUsers: [PEER] }),
			'user_tab'
		)

		const { selectedShapeIds: _selection, ...listed } = PEER
		expect(JSON.parse(result.content[0].text)).toEqual({
			users: [{ ...listed, isActive: true }],
			anonymousViewers: 0,
		})
		expect(tab).not.toHaveBeenCalled()
	})

	// A hibernating room clears selections from presence, so presence would read as nothing selected.
	it("asks the caller's own tab for their state", async () => {
		const tab = openTab()

		const result = await callTool(
			'get_user_state',
			{ boardId: 'abc' },
			makeEnv({ tab }),
			'user_tab'
		)

		expect(tab).toHaveBeenCalledWith('user_tab', { mode: 'user_state' })
		expect(JSON.parse(result.content[0].text)).toEqual({
			userId: 'user_tab',
			pageId: 'page:a',
			pageName: 'Cover',
			selectedShapeIds: ['shape:picked'],
			viewport: { x: 0, y: 0, w: 1000, h: 800 },
		})
	})

	it("reads someone else's state from presence", async () => {
		const tab = openTab()

		const result = await callTool(
			'get_user_state',
			{ boardId: 'abc', userId: 'user_peer' },
			makeEnv({ tab, boardUsers: [PEER] }),
			'user_tab'
		)

		expect(JSON.parse(result.content[0].text)).toEqual({ ...PEER, isActive: true })
		expect(tab).not.toHaveBeenCalled()
	})

	it('says so when that user is not on the board', async () => {
		const result = await callTool(
			'get_user_state',
			{ boardId: 'abc', userId: 'user_gone' },
			makeEnv(),
			'user_tab'
		)

		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('not on this board')
	})

	it('hides inaccessible boards behind a not-found message', async () => {
		denyReadAccess()
		vi.mocked(getPublishedFileInfo).mockResolvedValue(null)

		for (const name of ['get_board_users', 'get_user_state']) {
			const result = await callTool(name, { boardId: 'abc' }, makeEnv(), 'user_tab')
			expect(result.content[0].text).toContain('No board was found with this id')
		}
	})
})

// Only the tools that spend Postgres or write rows are limited. The budgets live in config.ts.
describe('rate limits', () => {
	// Both halves matter: without the noisy caller actually being refused, the quiet one succeeding
	// says nothing, since a search nobody limits succeeds for everybody.
	it('gives each account its own search budget', async () => {
		vi.mocked(searchAccessibleBoards).mockResolvedValue([])
		const env = makeEnv()
		for (let i = 0; i < MCP_SEARCH_PER_USER_RATE_LIMIT; i++) {
			expect(
				(await callTool('search_boards', {}, env, 'user_search_noisy')).isError
			).toBeUndefined()
		}
		const noisy = await callTool('search_boards', {}, env, 'user_search_noisy')
		expect(noisy.isError).toBe(true)
		expect(noisy.content[0].text).toContain('Rate limited. Searches are limited')
		expect((await callTool('search_boards', {}, env, 'user_search_quiet')).isError).toBeUndefined()
	})
})

describe('shape screenshots', () => {
	it('rejects unknown cluster ids rather than rendering a subset', async () => {
		mockSharedBoard()
		const tab = openTab()
		const env = makeEnv({ tab })
		const listed = await callTool('get_page_info', { boardId: 'abc' }, env, 'user_62')
		const known = JSON.parse(listed.content[0].text).clusters[0].id

		const missing = await callTool(
			'get_cluster_screenshot',
			{ boardId: 'abc', clusterIds: [known, 'cluster:nope'] },
			env,
			'user_62'
		)
		expect(missing.isError).toBe(true)
		expect(missing.content[0].text).toContain('cluster:nope')

		expect(tab.mock.calls.filter(([, job]) => job.mode === 'screenshot')).toHaveLength(0)
	})

	it('writes a telemetry row when get_page_info cannot resolve the board', async () => {
		denyReadAccess()
		vi.mocked(getSharedFileInfo).mockResolvedValue(null)
		vi.mocked(getPublishedFileInfo).mockResolvedValue(null)
		const env = makeEnv({ ROOMS: makeFakeRoomsBucket() })

		const result = await callTool('get_page_info', { boardId: 'nope', page: 0 }, env, 'user_pi_nf')

		expect(result.isError).toBe(true)
		expect(failureBlobsOf(env)).toEqual(['failure:not_found'])
	})

	it('errors when the page is out of range, without spending a render', async () => {
		mockSharedBoard()
		const tab = openTab()
		const env = makeEnv({ tab })

		const result = await callTool(
			'get_cluster_screenshot',
			{ boardId: 'abc', page: 9, clusterIds: ['cluster:any'] },
			env,
			'user_65'
		)
		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('out of range')
		// The documented reason vocabulary keeps selector mistakes distinct from missing boards —
		// `failure:not_found` here would send a dashboard reader hunting for deleted boards.
		expect(failureBlobsOf(env)).toContain('failure:page_not_found')

		expect(tab.mock.calls.filter(([, job]) => job.mode === 'screenshot')).toHaveLength(0)
	})

	it('reports a board with no pages as board_empty in telemetry', async () => {
		mockSharedBoard(makeSnapshot([]))
		const env = makeEnv()

		const result = await callTool(
			'get_cluster_screenshot',
			{ boardId: 'abc', clusterIds: ['cluster:any'] },
			env,
			'user_no_pages'
		)

		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('no pages')
		expect(failureBlobsOf(env)).toContain('failure:board_empty')
	})
})

// The behaviour authenticating this server was for: the gate is "can this caller see this board"
// rather than "is this board public", which is what makes a user's own private files reachable.
describe('per-user board access', () => {
	const PRIVATE_FILE = { id: 'mine', shared: false, isDeleted: false }

	function mockPrivateBoard() {
		grantReadAccess()
		vi.mocked(getSharedFileInfo).mockResolvedValue(PRIVATE_FILE)
		vi.mocked(getSharedFileRoomSnapshot).mockResolvedValue(makeSnapshot(PAGES))
	}

	it("reads a caller's own unshared board through their tab", async () => {
		mockPrivateBoard()
		const tab = openTab()

		const result = await callTool(
			'get_page_info',
			{ boardId: 'mine' },
			makeEnv({ tab }),
			'user_owner'
		)

		expect(result.isError).toBeUndefined()
		expect(hasReadAccessToFile).toHaveBeenCalledWith(expect.anything(), 'user_owner', 'mine')
		expect(tab).toHaveBeenCalledWith('user_owner', {
			mode: 'read',
			page: { kind: 'ordinal', ordinal: 0 },
			clusterIds: [],
		})
	})

	it("does not reach anyone's tab for someone else's private file", async () => {
		denyReadAccess()
		vi.mocked(getSharedFileInfo).mockResolvedValue(PRIVATE_FILE)
		vi.mocked(getPublishedFileInfo).mockResolvedValue(null)
		const tab = openTab()
		const env = makeEnv({ ROOMS: makeFakeRoomsBucket(), tab })

		const result = await callTool(
			'get_cluster_screenshot',
			{ boardId: 'mine', clusterIds: ['cluster:any'] },
			env,
			'user_stranger'
		)

		expect(result.isError).toBe(true)
		expect(result.content[0].text).toContain('No board was found with this id')
		expect(tab).not.toHaveBeenCalled()
	})

	// The try-file-then-published fallback would otherwise answer differently for "this id belongs to
	// a board you cannot see" and "this id belongs to nothing", which turns a tool anyone can call
	// into a way to test whether a given file id exists.
	it('answers the same for an inaccessible board and a nonexistent one', async () => {
		denyReadAccess()
		vi.mocked(getPublishedFileInfo).mockResolvedValue(null)
		const env = makeEnv({ ROOMS: makeFakeRoomsBucket() })

		vi.mocked(getSharedFileInfo).mockResolvedValue(PRIVATE_FILE)
		const inaccessible = await callTool('get_board_info', { boardId: 'mine' }, env, 'user_a')

		vi.mocked(getSharedFileInfo).mockResolvedValue(null)
		const nonexistent = await callTool(
			'get_board_info',
			{ boardId: 'no-such-board' },
			env,
			'user_a'
		)

		expect(inaccessible).toEqual(nonexistent)
	})
})

// The render ledger (mcp_shared_board_screenshot) only fires when a screenshot is attempted, so on its
// own it cannot see the info tools, the early failures, or who is calling. These datapoints are that
// missing half: one per tools/call, plus the calling application's own name at initialize.
const TOOL_CALL_EVENT = 'mcp_server_tool_call'
// The request ledger: one row per request that reached a tool, answering cache and refusal questions.
const SCREENSHOT_EVENT = 'mcp_shared_board_screenshot'
const INITIALIZE_EVENT = 'mcp_server_initialize'

describe('protocol telemetry', () => {
	it('records one datapoint per tool call, with the tool, outcome and duration', async () => {
		mockSharedBoard()
		vi.useFakeTimers({ toFake: ['Date'] })
		vi.mocked(getSharedFileRoomSnapshot).mockImplementationOnce(async () => {
			vi.setSystemTime(Date.now() + 37)
			return makeSnapshot(PAGES)
		})
		const env = makeEnv()
		await callTool('get_board_info', { boardId: 'abc' }, env)

		const points = datapointsNamed(env, TOOL_CALL_EVENT)
		expect(points).toHaveLength(1)
		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'tool')).toEqual(['get_board_info'])
		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'outcome')).toEqual(['ok'])
		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'reason')).toEqual(['none'])
		expect(points[0].doubles![0]).toBe(37)
	})

	it('records who called and the arguments they sent', async () => {
		mockSharedBoard()
		const env = makeEnv()
		await callTool('get_board_info', { boardId: 'abc' }, env, 'user_a')
		await callTool('get_nothing', { anything: 1 }, env, 'user_b')

		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'user')).toEqual(['user_a', 'user_b'])
		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'params')).toEqual([
			'{"boardId":"abc"}',
			'{"anything":1}',
		])
		expect(datapointsNamed(env, TOOL_CALL_EVENT)[0].doubles[1]).toBe('{"boardId":"abc"}'.length)
	})

	// Analytics Engine caps a datapoint's blobs at 16 KB, so arguments past that are cut to fit.
	it('cuts oversized arguments on a character boundary and records their full size', async () => {
		mockSharedBoard()
		const env = makeEnv()
		const args = { boardId: 'é'.repeat(20_000) }
		await callTool('get_board_info', args, env)

		const [params] = blobValuesOf(env, TOOL_CALL_EVENT, 'params')
		const bytes = new TextEncoder().encode(params).byteLength
		expect(bytes).toBeGreaterThan(14_990)
		expect(bytes).toBeLessThanOrEqual(15_000)
		expect(params).not.toContain('\uFFFD')
		expect(datapointsNamed(env, TOOL_CALL_EVENT)[0].doubles[1]).toBe(
			new TextEncoder().encode(JSON.stringify(args)).byteLength
		)
	})

	// The info tools do reach the request-level event, recording cache:none rather than a hit or a
	// miss — they consult no PNG cache, and keeping those rows out of hit/miss is what lets a
	// hit-rate-by-source panel read cache health instead of refusal volume.
	it('records the info tools on both ledgers', async () => {
		mockSharedBoard()
		const env = makeEnv()
		await callTool('get_page_info', { boardId: 'abc' }, env)

		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'tool')).toEqual(['get_page_info'])
		expect(blobsWithPrefix(env, 'cache:')).toEqual(['cache:none'])
	})

	it('records the reason a call failed, and never reports a failure as ok', async () => {
		mockSharedBoard()
		const env = makeEnv()
		// Missing boardId, then a tool that does not exist.
		await callTool('get_board_info', {}, env)
		await callTool('get_nothing', {}, env)

		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'tool')).toEqual(['get_board_info', 'unknown'])
		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'outcome')).toEqual(['error', 'error'])
		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'reason')).toEqual(['invalid_input', 'unknown_tool'])
	})

	// Every tool that appears on the request ledger files a rejected call there, not just the
	// screenshot one — which is all that used to, leaving the ledger silently under-counting the info
	// tools' refusals. `get_board_info` is absent by design: it spends no Browser Run and writes to
	// that ledger at all, which is why the per-call event below is the one that covers it.
	it('files bad arguments on the request ledger for every tool that is on it', async () => {
		mockSharedBoard()
		for (const tool of ['get_page_info', 'get_cluster_info', 'get_cluster_screenshot']) {
			const env = makeEnv()
			// Missing boardId, which every one of these requires.
			const result = await callTool(tool, {}, env)

			expect(result.isError).toBe(true)
			expect(blobValuesOf(env, SCREENSHOT_EVENT, 'failure')).toEqual(['invalid_input'])
			expect(blobValuesOf(env, TOOL_CALL_EVENT, 'reason')).toEqual(['invalid_input'])
		}
	})

	it('keeps get_board_info off the screenshot ledger even when its arguments are bad', async () => {
		mockSharedBoard()
		const env = makeEnv()

		await callTool('get_board_info', {}, env)

		expect(datapointsNamed(env, SCREENSHOT_EVENT)).toEqual([])
		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'reason')).toEqual(['invalid_input'])
	})

	// The same failure on the search budget, which has its own binding and so is not covered by the
	// clustering-tool case below. Its check was outside the handler's try when the limiter landed,
	// which is exactly the shape that case was written for.
	it('turns a failing search rate limiter into a structured error rather than a 500', async () => {
		vi.mocked(searchAccessibleBoards).mockResolvedValue([])
		const env = makeEnv({
			MCP_SERVER_SEARCH_RATE_LIMITER: {
				limit: async () => {
					throw new Error('limiter unavailable')
				},
			},
		})

		const result = await callTool('search_boards', {}, env, 'user_search_limiter')
		expect(result.isError).toBe(true)
		// The tool's own prefix, and the limiter clause rather than the board-database one its
		// `recordAs` would otherwise impose on every failure it sees.
		expect(result.content[0].text).toBe(
			'Could not search boards: a rate limit could not be checked.'
		)
	})

	// The tool name comes straight off the wire, so the lookup must not resolve inherited names. A
	// plain object would hand back Object.prototype's own methods and call them as tools: `constructor`
	// would echo the caller's arguments back as a successful result, and `__proto__` would 500.
	it('reports inherited property names as unknown tools rather than calling them', async () => {
		for (const name of ['constructor', 'toString', '__proto__', 'valueOf', 'hasOwnProperty']) {
			const env = makeEnv()
			const response = await mcpServer(makeToolCall(name, { secret: 'echo-me' }), env)
			const body = (await response.json()) as any

			expect(body.error, name).toMatchObject({ code: -32602 })
			expect(body.result, name).toBeUndefined()
			expect(blobValuesOf(env, TOOL_CALL_EVENT, 'tool'), name).toEqual(['unknown'])
			expect(blobValuesOf(env, TOOL_CALL_EVENT, 'reason'), name).toEqual(['unknown_tool'])
		}
	})

	// clientInfo is whatever the client put in the body. Before the telemetry existed, initialize
	// ignored params entirely, so a loose serializer sending a non-string name still connected.
	it('handles a non-string clientInfo.name at initialize', async () => {
		for (const name of [123, true, ['a'], { x: 1 }, null]) {
			const env = makeEnv()
			const response = await mcpServer(makeRpcRequest('initialize', { clientInfo: { name } }), env)

			expect(response.status, String(name)).toBe(200)
			expect((await response.json()) as any, String(name)).toMatchObject({
				result: { protocolVersion: expect.any(String) },
			})
			expect(blobValuesOf(env, INITIALIZE_EVENT, 'client'), String(name)).toEqual(['none'])
			expect(blobValuesOf(env, INITIALIZE_EVENT, 'raw'), String(name)).toEqual(['none'])
		}
	})

	it('records the client family from the user agent', async () => {
		mockSharedBoard()
		const env = makeEnv()
		await mcpServer(
			makeRpcRequest(
				'tools/call',
				{ name: 'get_board_info', arguments: { boardId: 'abc' } },
				{ userAgent: 'python-httpx/0.27.0' }
			),
			env
		)

		expect(blobValuesOf(env, TOOL_CALL_EVENT, 'client')).toEqual(['python'])
	})

	it('records the calling application named at initialize', async () => {
		const env = makeEnv()
		await mcpServer(
			makeRpcRequest('initialize', { clientInfo: { name: 'Claude', version: '1.0' } }),
			env
		)

		expect(blobValuesOf(env, INITIALIZE_EVENT, 'client')).toEqual(['claude'])
		// The raw name is kept alongside the family, so a client we do not recognize yet can be found.
		expect(blobValuesOf(env, INITIALIZE_EVENT, 'raw')).toEqual(['Claude'])
		expect(blobValuesOf(env, INITIALIZE_EVENT, 'ua')).toEqual(['none'])
	})

	it('reads the app behind an agent from its OAuth client id, never guessing', () => {
		expect(getMcpAgentClient('https://claude.ai/oauth/mcp-oauth-client-metadata')).toBe('claude')
		expect(getMcpAgentClient('https://chatgpt.com/oauth/client.json')).toBe('openai')
		expect(getMcpAgentClient('https://www.cursor.com/mcp/client')).toBe('cursor')
		// Lookalikes, opaque ids and nothing at all get no logo.
		expect(getMcpAgentClient('https://claude.ai.example.com/client')).toBeNull()
		expect(getMcpAgentClient('https://notclaude.ai/client')).toBeNull()
		expect(getMcpAgentClient('client_2abc')).toBeNull()
		expect(getMcpAgentClient(null)).toBeNull()
	})

	it('normalizes client strings into a bounded set of families', () => {
		expect(normalizeMcpClient('claude-ai/1.0')).toBe('claude')
		// A Claude user agent also says Mozilla, so the more specific match has to win.
		expect(normalizeMcpClient('Mozilla/5.0 (Macintosh) Claude/1.2')).toBe('claude')
		// Our own proxy says codex too, and has to stay apart from a Codex client calling directly.
		expect(normalizeMcpClient('tldraw-codex-plugin')).toBe('codex-plugin')
		expect(normalizeMcpClient('codex-mcp-client')).toBe('codex')
		expect(normalizeMcpClient('OpenCode/1.0')).toBe('opencode')
		expect(normalizeMcpClient('python-httpx/0.27.0')).toBe('python')
		expect(normalizeMcpClient('Mozilla/5.0 (Macintosh)')).toBe('browser')
		// Unrecognized agents collapse to one value rather than becoming a new dimension each.
		expect(normalizeMcpClient('some-new-agent/1.0')).toBe('other')
		expect(normalizeMcpClient(null)).toBe('none')
	})
})
