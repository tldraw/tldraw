import { McpAgentClient } from '@tldraw/dotcom-shared'
import { IRequest } from 'itty-router'
import {
	MCP_COMMENTS_PER_USER_RATE_LIMIT,
	MCP_RATE_LIMIT_WINDOW_MS,
	MCP_CREATE_PER_USER_RATE_LIMIT,
	MCP_FEEDBACK_PER_USER_RATE_LIMIT,
	MCP_RENAME_PER_USER_RATE_LIMIT,
	MCP_TAB_PER_USER_RATE_LIMIT,
	MCP_SEARCH_PER_USER_RATE_LIMIT,
} from '../../config'
import { PageEdit } from '../../mcpPages'
import { Environment, envFlagWord } from '../../types'
import { writeDataPoint } from '../../utils/analytics'
import { base64ToArrayBuffer } from '../../utils/base64'
import { readRequestColo } from '../../utils/connectRouting'
import { getRoomDurableObject } from '../../utils/durableObjects'
import { canUseLibraries } from '../../utils/featureFlags'
import { getPublicOrigin } from '../../utils/getPublicOrigin'
import { sha256 } from '../../utils/hash'
import { getAdminEmail, hasReadAccessToFile } from '../../utils/tla/getAuth'
import {
	APPLY_OPS_TOOL_NAME,
	BOARD_EMPTY_MESSAGE,
	BOARD_INFO_TOOL_NAME,
	BOARD_NOT_FOUND_MESSAGE,
	BOARD_USERS_TOOL_NAME,
	CLUSTER_INFO_TOOL_NAME,
	COMMENTS_ON_PUBLISHED_BOARD_MESSAGE,
	COMMENT_CURSOR_WRONG_PAGE_MESSAGE,
	CommentTarget,
	CLUSTER_SCREENSHOT_TOOL_NAME,
	CREATE_BOARD_TOOL_NAME,
	CREATE_LIBRARY_TOOL_NAME,
	INSERT_UNAVAILABLE_MESSAGE,
	SAVE_TO_LIBRARY_TOOL_NAME,
	LIBRARY_ITEMS_TOOL_NAME,
	LIBRARY_NOT_FOUND_MESSAGE,
	LIST_LIBRARIES_TOOL_NAME,
	LIST_WORKSPACES_TOOL_NAME,
	MCP_SERVER_INFO,
	getMcpServerInstructions,
	PAGE_INFO_TOOL_NAME,
	READ_PAGE_COMMENTS_TOOL_NAME,
	RENAME_BOARD_TOOL_NAME,
	McpPageRead,
	PageSelector,
	SEARCH_BOARDS_TOOL_NAME,
	SEND_FEEDBACK_TOOL_NAME,
	ADD_IMAGE_TOOL_NAME,
	CREATE_PAGE_TOOL_NAME,
	DELETE_PAGE_TOOL_NAME,
	MOVE_PAGE_TOOL_NAME,
	RENAME_PAGE_TOOL_NAME,
	getPageEditRefusalMessage,
	parseCreatePageInput,
	parseDeletePageInput,
	parseMovePageInput,
	parseRenamePageInput,
	CREATE_IMAGE_UPLOAD_TOOL_NAME,
	getAddImageRefusalMessage,
	getAddImageResult,
	getCreateImageUploadResult,
	parseAddImageInput,
	parseCreateImageUploadInput,
	ToolResult,
	USER_STATE_TOOL_NAME,
	WRITE_COMMENT_TOOL_NAME,
	describePageSelector,
	getBoardInfo,
	getBoardSearchResults,
	getBoardUsersResult,
	getClusterInfo,
	getClusterScreenshotSize,
	getClustersBox,
	getCreatedBoardResult,
	getPageCommentsResult,
	getPageInfo,
	getPeerStateResult,
	getTextMentionIds,
	getToolDefinitions,
	getWrittenCommentResult,
	getCreatedLibraryResult,
	getLibraryItemsResult,
	parseCreateLibraryInput,
	parseSaveToLibraryInput,
	getSavedToLibraryResult,
	getLibraryListResult,
	getWorkspaceListResult,
	LIBRARY_ITEMS_PAGE_SIZE,
	parseLibraryItemsInput,
	parseApplyOpsInput,
	parseBoardInfoInput,
	parseBoardUsersInput,
	parseClusterInfoInput,
	parseClusterScreenshotInput,
	parseCreateBoardInput,
	parseListWorkspacesInput,
	parsePageInfoInput,
	parseReadPageCommentsInput,
	parseRenameBoardInput,
	parseSearchBoardsInput,
	parseSendFeedbackInput,
	pageLookupFailure,
	getSnapshotOutline,
	type BoardOutline,
	parseUserStateInput,
	parseWriteCommentInput,
	pickClusterShapes,
	toolError as modelToolError,
	toolJsonResult,
	toolPageResult,
} from './boardTools'
import { createBoardForUser } from './createBoard'
import { createLibraryForUser } from './createLibrary'
import { compareMeasureInShadow } from './headlessShadow'
import { listLibrariesForUser, listLibraryItemsForUser } from './listLibraries'
import { listWorkspacesForUser } from './listWorkspaces'
import { McpAuthRefusal, authenticateMcpRequest } from './mcpAuth'
import { feedbackErrorContext, isMcpFeedbackConfigured, sendMcpFeedback } from './mcpFeedback'
import { addImageForUser, createImageUpload } from './mcpImages'
import { getInsertedItemIds, loadInsertedLibraryItems } from './mcpLibraryItems'
import { getContentToSave, saveLibraryItem } from './mcpSaveToLibrary'
import {
	PUBLISHED_BOARD_FAILURE,
	TabRenderContext,
	applyOpsInOpenTab,
	captureInOpenTab,
	readBoardUsers,
	readPageInOpenTab,
	readUserStateInOpenTab,
} from './mcpTabRender'
import { readMentionableUsers, readPageCommentRows, writeCommentForUser } from './pageComments'
import { renameBoardForUser } from './renameBoard'
import { searchAccessibleBoards } from './searchBoards'
import {
	ResolveThumbnailBoardResult,
	ResolvedThumbnailBoard,
	loadBoardSnapshot,
	resolveThumbnailBoard,
	writeScreenshotTelemetry,
} from './thumbnailRender'
import {
	ThumbnailErrorSurface,
	classifyScreenshotFailure,
	describeThumbnailFailure,
	RateLimiterUnavailableError,
	reportThumbnailError,
} from './thumbnailShared'

// What it takes to run the board tools on Cloudflare: board resolution against Postgres and R2, the
// caller's open tab (mcpTabRender.ts), rate limits, telemetry, and the HTTP shell around the JSON-RPC
// dispatch.
//
// The model-facing tools themselves live in boardTools.ts. That pure boundary lets the private eval
// harness serve the exact same tool descriptions, parsing, clustering, and errors from local board
// fixtures without needing a database or a browser.
//
// Authentication and the feature flag gate live in mcpAuth.ts, applied to the whole endpoint before
// any of this runs; the verified `userId` it returns is threaded through every tool below, keying
// the per-user rate limits and the per-user board access check.

// The two protocol revisions this server speaks, newest first, as `server/discover` reports them.
//
// 2026-07-28 is the *modern* era: no handshake and no session, every request carrying its own
// protocol version, and the routing-relevant body fields mirrored into HTTP headers. 2025-11-25 is
// the *legacy* era, which opens with an `initialize` handshake instead. We serve both for now.
//
// 2025-11-25 is the oldest version this server implements. a client asking for older versions
// will be met with this version.
const MCP_PROTOCOL_VERSION_MODERN = '2026-07-28'
const MCP_PROTOCOL_VERSION_LEGACY = '2025-11-25'
export const SUPPORTED_PROTOCOL_VERSIONS = [
	MCP_PROTOCOL_VERSION_MODERN,
	MCP_PROTOCOL_VERSION_LEGACY,
]

type ProtocolEra = 'modern' | 'legacy'

// -32700/-32601/-32602 are plain JSON-RPC.
// -32020 and up are reserved by the MCP spec
const PARSE_ERROR = -32700
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const HEADER_MISMATCH = -32020
const UNSUPPORTED_PROTOCOL_VERSION = -32022

// `_meta` keys the modern era uses for per-request version and identity.
const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo'

// Modern `tools/list` is cacheable. The list callers without the libraries flag get is the same for
// all of them, so it's public; a list that varies by caller has to be 'private'.
const TOOLS_LIST_TTL_MS = 3_600_000
const TOOLS_LIST_CACHE_SCOPE = 'public'

// The MCP rate limit budgets themselves live in config.ts (MCP_SEARCH_PER_USER_RATE_LIMIT and
// friends), with the comment that maps each isolate-local fallback to its deployed Cloudflare binding. They
// are applied here rather than in the shared render core so a new surface built on those helpers
// cannot pick one up by accident.
const RATE_LIMIT_FALLBACK = new Map<string, { count: number; resetAt: number }>()

/**
 * The `search_boards` budget's key. `isRateLimited`'s `mcp-shared-board-screenshot:` prefix is what
 * the deployed buckets count against and cannot move, so what keeps budgets apart is the binding each
 * is checked against. The `search:` segment only keeps them readable in a dump.
 */
function searchRateLimitKey(userId: string) {
	return `search:${userId}`
}

function createRateLimitKey(userId: string) {
	return `create:${userId}`
}

function renameRateLimitKey(userId: string) {
	return `rename:${userId}`
}

function tabRateLimitKey(userId: string) {
	return `tab:${userId}`
}

function feedbackRateLimitKey(userId: string) {
	return `feedback:${userId}`
}

function commentsRateLimitKey(userId: string) {
	return `comments:${userId}`
}

// Clerk's getUser has no timeout of its own, and the report waits on this lookup.
const FEEDBACK_ADMIN_LOOKUP_TIMEOUT_MS = 2_000

/** A Clerk outage or a slow Clerk must not hold or lose the report, so either gives `isAdmin: null`. */
async function lookUpFeedbackAdmin(
	env: Environment,
	userId: string
): Promise<{ isAdmin: boolean | null; adminEmail: string | null }> {
	let timer: ReturnType<typeof setTimeout> | undefined
	const timedOut = new Promise<'timed_out'>((resolve) => {
		timer = setTimeout(() => resolve('timed_out'), FEEDBACK_ADMIN_LOOKUP_TIMEOUT_MS)
	})
	try {
		const result = await Promise.race([getAdminEmail(env, userId), timedOut])
		if (result === 'timed_out') {
			// eslint-disable-next-line no-console
			console.error('MCP feedback: admin lookup timed out')
			return { isAdmin: null, adminEmail: null }
		}
		return { isAdmin: result !== null, adminEmail: result }
	} catch (error) {
		// eslint-disable-next-line no-console
		console.error('MCP feedback: admin lookup failed', error)
		return { isAdmin: null, adminEmail: null }
	} finally {
		clearTimeout(timer)
	}
}

async function isRateLimited(
	limiter: RateLimit | undefined,
	key: string,
	{ fallbackLimit }: { fallbackLimit: number }
): Promise<boolean> {
	// The mcp- prefix is load-bearing: it is what the deployed Cloudflare rate limit bindings have
	// counted against, so changing it resets every configured bucket.
	const rateLimitKey = `mcp-shared-board-screenshot:${key}`
	if (limiter) {
		try {
			const { success } = await limiter.limit({ key: rateLimitKey })
			return !success
		} catch (error) {
			// Tagged rather than left raw, so the tools' catch blocks record a binding outage as itself
			// instead of as whatever their own failures usually are — see toolFailure.
			throw new RateLimiterUnavailableError(error)
		}
	}

	// Isolate-local fallback for local dev and tests; deployments configure the Cloudflare rate
	// limit bindings in wrangler.toml.
	const now = Date.now()
	const existing = RATE_LIMIT_FALLBACK.get(rateLimitKey)
	if (!existing || existing.resetAt <= now) {
		RATE_LIMIT_FALLBACK.set(rateLimitKey, { count: 1, resetAt: now + MCP_RATE_LIMIT_WINDOW_MS })
		return false
	}
	existing.count++
	return existing.count > fallbackLimit
}

// The isolate-local fallback map is module state that persists across a test file's cases. Tests that
// exercise the MCP tools must reset it between cases, or accumulated counts would trip the low limits
// and rate-limit later cases' happy paths.
export function resetRateLimitFallbackForTests() {
	RATE_LIMIT_FALLBACK.clear()
}

type JsonRpcId = string | number | null

interface JsonRpcRequest {
	jsonrpc?: string
	id?: JsonRpcId
	method?: string
	params?: {
		name?: string
		arguments?: unknown
		/** Legacy `initialize` only: the version the client is asking to speak. */
		protocolVersion?: string
		/** Modern only: per-request version, client identity and capabilities. */
		_meta?: Record<string, unknown>
		// Typed as unknown because it is whatever the client put in the request body; the telemetry
		// writer narrows it rather than trusting it.
		clientInfo?: {
			name?: unknown
			version?: unknown
		}
	}
}

// Whether search_boards will match on board names. Unset means enabled, so previews, local dev and
// tests keep working, while a set value must say 'true' so a stray one turns matching off rather
// than leaving it on.
//
// It gates the one part of the search no index reaches — `name ILIKE '%term%'`, which reads every
// board in the caller's scope when a term matches nothing. Turning it off does not silently drop the
// terms: a query with them is refused, and the tool stops advertising `query` at all. Serving
// unfiltered boards to a model that asked for "roadmap" would be read as twenty matches.
export function isMcpSearchNameMatchingEnabled(env: Environment) {
	const word = envFlagWord(env.MCP_SEARCH_NAME_MATCHING_ENABLED)
	return word === undefined || word === 'true'
}

// --- MCP protocol telemetry ---

// Known MCP client families, matched as case-insensitive substrings against the User-Agent header
// and the clientInfo.name from initialize. Bounded on purpose: raw agent strings are
// unbounded-cardinality, so anything unrecognized lands in `other`, and the initialize event keeps a
// truncated raw name for spotting families worth adding here. Order matters where strings overlap —
// a Claude UA also says Mozilla, so `mozilla` sits below it, and the codex plugin's UA also says codex.
//
// `codex-plugin` is the codex plugin's proxy worker, which forwards a few board tools for every
// Codex user and names itself in its User-Agent. A Worker's fetch sends no User-Agent of its own, so
// without that header its calls are `none`.
const MCP_CLIENT_FAMILIES: ReadonlyArray<readonly [needle: string, family: string]> = [
	['tldraw-codex-plugin', 'codex-plugin'],
	['claude', 'claude'],
	['anthropic', 'claude'],
	['codex', 'codex'],
	['chatgpt', 'openai'],
	['openai', 'openai'],
	['cursor', 'cursor'],
	['python', 'python'],
	['httpx', 'python'],
	['aiohttp', 'python'],
	['node', 'node'],
	['undici', 'node'],
	['curl', 'curl'],
	['mozilla', 'browser'],
	['opencode', 'opencode'],
]

// The name an agent goes by on a board when write_comment isn't told one: its client's family, which
// is what the owner would call it. Bounded to these on purpose, like the families themselves — a raw
// User-Agent is not a name anyone would recognise.
const AGENT_NAMES_BY_CLIENT_FAMILY: Record<string, string> = {
	claude: 'Claude',
	openai: 'ChatGPT',
	cursor: 'Cursor',
}

// The OAuth clients we recognise, by the host of their client id (a client id metadata document URL).
// A client id we can't place, such as an opaque one, gets no logo rather than a guessed one.
const MCP_AGENT_CLIENT_HOSTS: ReadonlyArray<readonly [host: string, client: McpAgentClient]> = [
	['claude.ai', 'claude'],
	['claude.com', 'claude'],
	['anthropic.com', 'claude'],
	['chatgpt.com', 'openai'],
	['openai.com', 'openai'],
	['cursor.com', 'cursor'],
	['cursor.sh', 'cursor'],
]

/** Which app an OAuth client id belongs to, or null when we don't recognise it. */
export function getMcpAgentClient(clientId: string | null): McpAgentClient | null {
	if (!clientId) return null
	let host: string
	try {
		host = new URL(clientId).hostname.toLowerCase()
	} catch {
		return null
	}
	for (const [known, client] of MCP_AGENT_CLIENT_HOSTS) {
		if (host === known || host.endsWith(`.${known}`)) return client
	}
	return null
}

export function getDefaultAgentName(request: Request): string {
	return (
		AGENT_NAMES_BY_CLIENT_FAMILY[normalizeMcpClient(request.headers.get('user-agent'))] ?? 'Agent'
	)
}

// Takes unknown because one caller passes a header and the other passes a field parsed straight out
// of the request body, which is whatever the client chose to send.
export function normalizeMcpClient(value: unknown): string {
	if (typeof value !== 'string' || value === '') return 'none'
	const lower = value.toLowerCase()
	for (const [needle, family] of MCP_CLIENT_FAMILIES) {
		if (lower.includes(needle)) return family
	}
	return 'other'
}

function tabContext(
	request: Request,
	ctx: ExecutionContext | undefined,
	tool: string
): TabRenderContext {
	return { request, ctx, tool, client: normalizeMcpClient(request.headers.get('user-agent')) }
}

// Analytics Engine caps a datapoint's blobs at 16 KB in total. The other blobs here are short, so
// this leaves them room; an oversized apply_ops is cut rather than risking the whole row.
const MAX_TOOL_PARAMS_BYTES = 15_000

// One datapoint per tools/call dispatch, whatever the tool did: the render path's
// mcp_shared_board_screenshot event only fires when a screenshot is attempted, so without this the
// info tools (and every early failure) are invisible. Written at the dispatcher rather than inside
// the tools, so a new tool cannot ship unmetered.
//
// This is the one MCP event that names the caller and carries what they sent: the raw user id and
// the raw arguments, board ids and content included. Every other event here stays free of both.
function writeMcpToolCallTelemetry(
	env: Environment,
	request: Request,
	data: { tool: string; durationMs: number; reason?: string; userId: string; params: unknown }
) {
	const params = new TextEncoder().encode(JSON.stringify(data.params ?? null))
	writeDataPoint(undefined, env.MEASURE, env, 'mcp_server_tool_call', {
		blobs: [
			`tool:${data.tool}`,
			`outcome:${data.reason ? 'error' : 'ok'}`,
			`reason:${data.reason ?? 'none'}`,
			`client:${normalizeMcpClient(request.headers.get('user-agent'))}`,
			`user:${data.userId}`,
			// `stream` drops a multi-byte character the cut lands inside, instead of decoding it as U+FFFD.
			`params:${new TextDecoder().decode(params.subarray(0, MAX_TOOL_PARAMS_BYTES), { stream: true })}`,
			// The data centre that took the call. Last, so the blob positions existing queries read stay
			// where they were.
			`colo:${readRequestColo(request) ?? 'none'}`,
		],
		// The untruncated size, so a row whose params were cut can be told from one that fits.
		doubles: [data.durationMs, params.byteLength],
	})
}

// One datapoint per comment that landed. The tool call event says a write succeeded but not what it
// was, and a `queued` write is a success that read_page_comments can't see yet: the one outcome an
// agent may answer by posting the comment again.
function writeCommentWriteTelemetry(
	env: Environment,
	request: Request,
	data: { target: CommentTarget['kind']; queued: boolean; mentions: number }
) {
	writeDataPoint(undefined, env.MEASURE, env, 'mcp_comment_write', {
		blobs: [
			`target:${data.target}`,
			`stored:${data.queued ? 'queued' : 'saved'}`,
			`client:${normalizeMcpClient(request.headers.get('user-agent'))}`,
		],
		doubles: [data.mentions],
	})
}

// One datapoint per refused request, which nothing else records: `mcp_server_tool_call` is written by
// the tools/call dispatcher, and an unauthenticated or unauthorized request never reaches it. During a
// flag-gated rollout this is the number that matters most — how many callers are being turned away,
// and whether it is "not signed in" or "signed in and not on the list", which call for entirely
// different responses.
//
// Reason and client are both closed vocabularies (see McpAuthRefusal and MCP_CLIENT_FAMILIES). No
// token, subject, client id or board identity goes near this; only mcp_server_tool_call carries those.
//
// `route` separates the MCP endpoint from the board thumbnail route, which accepts the same OAuth
// tokens: without it a burst of refused thumbnail requests would read as MCP clients being turned away.
export function writeMcpAuthRefusalTelemetry(
	env: Environment,
	request: Request,
	reason: McpAuthRefusal,
	route: 'mcp' | 'thumbnail'
) {
	writeDataPoint(undefined, env.MEASURE, env, 'mcp_server_auth_refusal', {
		blobs: [
			`reason:${reason}`,
			`client:${normalizeMcpClient(request.headers.get('user-agent'))}`,
			`route:${route}`,
		],
	})
}

// initialize is the one request where the calling application names itself, so it gets its own
// event. The raw name is kept (truncated) alongside the normalized family: initializes are rare
// enough that the cardinality is affordable, and it is how new families get discovered. The UA
// family rides along as a cross-check for hosts whose header and clientInfo disagree.
function writeMcpInitializeTelemetry(
	env: Environment,
	request: Request,
	clientInfo: { name?: unknown; version?: unknown } | undefined
) {
	const name = clientInfo?.name
	writeDataPoint(undefined, env.MEASURE, env, 'mcp_server_initialize', {
		blobs: [
			`client:${normalizeMcpClient(name)}`,
			`raw:${typeof name === 'string' ? name.slice(0, 64) : 'none'}`,
			`ua:${normalizeMcpClient(request.headers.get('user-agent'))}`,
		],
	})
}

// A Map rather than an object literal, because the key comes straight off the wire: a plain object
// would resolve inherited names too, so `tools/call` for `constructor` or `toString` would find one
// of Object's own methods and call it as a tool instead of reporting an unknown tool.
type ToolHandler = (
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext,
	clientId?: string | null
) => Promise<ToolCallResult>

const TOOL_HANDLERS = new Map<string, ToolHandler>([
	[SEARCH_BOARDS_TOOL_NAME, callSearchBoardsTool],
	[LIST_WORKSPACES_TOOL_NAME, callListWorkspacesTool],
	[CREATE_BOARD_TOOL_NAME, callCreateBoardTool],
	[RENAME_BOARD_TOOL_NAME, callRenameBoardTool],
	[BOARD_INFO_TOOL_NAME, callBoardInfoTool],
	[PAGE_INFO_TOOL_NAME, callPageInfoTool],
	[CLUSTER_INFO_TOOL_NAME, callClusterInfoTool],
	[CLUSTER_SCREENSHOT_TOOL_NAME, callClusterScreenshotTool],
	[APPLY_OPS_TOOL_NAME, callApplyOpsTool],
	[USER_STATE_TOOL_NAME, callUserStateTool],
	[BOARD_USERS_TOOL_NAME, callBoardUsersTool],
	[READ_PAGE_COMMENTS_TOOL_NAME, callReadPageCommentsTool],
	[WRITE_COMMENT_TOOL_NAME, callWriteCommentTool],
	[SEND_FEEDBACK_TOOL_NAME, callSendFeedbackTool],
	[CREATE_IMAGE_UPLOAD_TOOL_NAME, callCreateImageUploadTool],
	[ADD_IMAGE_TOOL_NAME, callAddImageTool],
	[
		CREATE_PAGE_TOOL_NAME,
		pageEditTool(parseCreatePageInput, ({ name, position }) => ({
			kind: 'create',
			name,
			position,
		})),
	],
	[
		RENAME_PAGE_TOOL_NAME,
		pageEditTool(parseRenamePageInput, ({ page, name }) => ({ kind: 'rename', page, name })),
	],
	[
		DELETE_PAGE_TOOL_NAME,
		pageEditTool(parseDeletePageInput, ({ page }) => ({ kind: 'delete', page })),
	],
	[
		MOVE_PAGE_TOOL_NAME,
		pageEditTool(parseMovePageInput, ({ page, position }) => ({ kind: 'move', page, position })),
	],
	[LIST_LIBRARIES_TOOL_NAME, librariesTool(callListLibrariesTool)],
	[LIBRARY_ITEMS_TOOL_NAME, librariesTool(callLibraryItemsTool)],
	[CREATE_LIBRARY_TOOL_NAME, librariesTool(callCreateLibraryTool)],
	[SAVE_TO_LIBRARY_TOOL_NAME, librariesTool(callSaveToLibraryTool)],
])

export async function mcpServer(
	request: IRequest,
	env: Environment,
	ctx?: ExecutionContext
): Promise<Response> {
	// new MCP spec (2026-07-28 onwards) no longer allows get or delete requests
	if (request.method !== 'POST') {
		return new Response('MCP screenshot server expects POST', { status: 405 })
	}

	// Every request, `initialize` included: MCP's authorization flow expects the unauthenticated call
	// to answer 401 with a pointer to the metadata, which is how a client discovers it needs to sign
	// the user in at all. There is no anonymous tier here — this endpoint used to serve any caller
	// naming a public board, and requiring a token retires that deliberately.
	const auth = await authenticateMcpRequest(request, env)
	if (!auth.ok) {
		writeMcpAuthRefusalTelemetry(env, request, auth.reason, 'mcp')
		return auth.response
	}

	const rpcRequest = await readJsonRpcRequest(request)
	if (!rpcRequest) {
		return jsonRpcError(null, PARSE_ERROR, 'Parse error', { status: 400 })
	}

	// No id means a notification: acknowledged, never answered.
	if (rpcRequest.id === undefined) {
		return new Response(null, { status: 202 })
	}

	// `initialize` is legacy-only and carries the client's version in its params, not a header.
	if (rpcRequest.method === 'initialize') {
		writeMcpInitializeTelemetry(env, request, rpcRequest.params?.clientInfo)
		return jsonRpcResult(rpcRequest.id, {
			// Answering with our legacy version regardless is how the handshake declines a version.
			protocolVersion: MCP_PROTOCOL_VERSION_LEGACY,
			capabilities: { tools: {} },
			serverInfo: MCP_SERVER_INFO,
			instructions: getMcpServerInstructions(isMcpSearchNameMatchingEnabled(env)),
		})
	}

	const requestedVersion = getRequestedProtocolVersion(request, rpcRequest)
	const era = getProtocolEra(requestedVersion)

	if (era === 'modern') {
		const mismatch = checkModernHeaders(request, rpcRequest)
		if (mismatch) return mismatch
	}

	// Answered under any version, including ones we don't serve — it's how a client finds one we share.
	if (rpcRequest.method === 'server/discover') {
		return jsonRpcResult(rpcRequest.id, {
			resultType: 'complete',
			supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
			capabilities: { tools: {} },
			instructions: getMcpServerInstructions(isMcpSearchNameMatchingEnabled(env)),
			ttlMs: TOOLS_LIST_TTL_MS,
			cacheScope: TOOLS_LIST_CACHE_SCOPE,
			_meta: { [META_SERVER_INFO]: MCP_SERVER_INFO },
		})
	}

	if (!era) {
		return jsonRpcError(
			rpcRequest.id,
			UNSUPPORTED_PROTOCOL_VERSION,
			`Unsupported protocol version: ${requestedVersion}`,
			{
				status: 400,
				data: { supported: SUPPORTED_PROTOCOL_VERSIONS, requested: requestedVersion },
			}
		)
	}

	switch (rpcRequest.method) {
		case 'ping':
			// Removed in 2026-07-28, so modern callers fall through to method-not-found.
			if (era === 'modern') break
			return jsonRpcResult(rpcRequest.id, {})
		case 'tools/list': {
			const libraries = await canUseLibraries(env, auth.userId)
			return jsonRpcResult(
				rpcRequest.id,
				withResultEnvelope(
					{
						tools: getToolDefinitions(isMcpSearchNameMatchingEnabled(env), { libraries }),
						...(era === 'modern'
							? {
									ttlMs: TOOLS_LIST_TTL_MS,
									cacheScope: libraries ? 'private' : TOOLS_LIST_CACHE_SCOPE,
								}
							: {}),
					},
					era
				)
			)
		}
		case 'tools/call': {
			const toolName = rpcRequest.params?.name ?? ''
			const caller = { userId: auth.userId, params: rpcRequest.params?.arguments }
			const toolHandler = TOOL_HANDLERS.get(toolName)
			if (!toolHandler) {
				// The requested name is caller-controlled and unbounded, so telemetry records a bounded
				// value while the JSON-RPC error still tells the caller which name was unknown.
				writeMcpToolCallTelemetry(env, request, {
					tool: 'unknown',
					reason: 'unknown_tool',
					durationMs: 0,
					...caller,
				})
				return jsonRpcError(
					rpcRequest.id,
					INVALID_PARAMS,
					`Unknown tool: ${rpcRequest.params?.name}`
				)
			}

			const startedAt = Date.now()
			let called: ToolCallResult
			try {
				called = await toolHandler(
					rpcRequest.params?.arguments,
					request,
					env,
					auth.userId,
					ctx,
					auth.clientId
				)
			} catch (error) {
				writeMcpToolCallTelemetry(env, request, {
					tool: toolName,
					reason: 'unhandled_error',
					durationMs: Date.now() - startedAt,
					...caller,
				})
				throw error
			}

			const { telemetryReason, ...result } = called
			writeMcpToolCallTelemetry(env, request, {
				tool: toolName,
				reason: telemetryReason,
				durationMs: Date.now() - startedAt,
				...caller,
			})
			return jsonRpcResult(rpcRequest.id, withResultEnvelope(result, era))
		}
	}

	// Modern callers get a 404, which tells them the endpoint is live but lacks the method. Legacy
	// has no such rule, so those callers keep getting the JSON-RPC error on a 200.
	return jsonRpcError(rpcRequest.id, METHOD_NOT_FOUND, `Method not found: ${rpcRequest.method}`, {
		status: era === 'modern' ? 404 : 200,
	})
}

/** Which era a request is speaking, or null for a version we don't implement. */
function getProtocolEra(version: string | undefined): ProtocolEra | null {
	// No version means legacy: clients are meant to send it and plenty don't, and the request is
	// identical either way.
	if (version === undefined) return 'legacy'
	if (version === MCP_PROTOCOL_VERSION_MODERN) return 'modern'
	if (version === MCP_PROTOCOL_VERSION_LEGACY) return 'legacy'
	return null
}

function getRequestedProtocolVersion(request: Request, rpcRequest: JsonRpcRequest) {
	const header = request.headers.get('mcp-protocol-version')
	if (header !== null) return header
	const meta = rpcRequest.params?._meta?.[META_PROTOCOL_VERSION]
	return typeof meta === 'string' ? meta : undefined
}

// The modern transport mirrors method and tool name into headers so gateways can route without
// parsing the body. If a header and the body disagree, the spec requires rejecting the request
// rather than picking a side.
function checkModernHeaders(request: Request, rpcRequest: JsonRpcRequest): Response | null {
	const id = rpcRequest.id ?? null

	const headerVersion = request.headers.get('mcp-protocol-version')
	if (headerVersion === null) {
		return headerMismatch(id, 'MCP-Protocol-Version header is required')
	}
	const metaVersion = rpcRequest.params?._meta?.[META_PROTOCOL_VERSION]
	if (typeof metaVersion === 'string' && metaVersion !== headerVersion) {
		return headerMismatch(
			id,
			`MCP-Protocol-Version header value '${headerVersion}' does not match body value '${metaVersion}'`
		)
	}

	const headerMethod = request.headers.get('mcp-method')
	if (headerMethod === null) {
		return headerMismatch(id, 'Mcp-Method header is required')
	}
	if (headerMethod !== rpcRequest.method) {
		return headerMismatch(
			id,
			`Mcp-Method header value '${headerMethod}' does not match body value '${rpcRequest.method}'`
		)
	}

	// tools/call is the only method we implement that names a target, so the only one with Mcp-Name.
	if (rpcRequest.method === 'tools/call') {
		const headerName = request.headers.get('mcp-name')
		if (headerName === null) {
			return headerMismatch(id, 'Mcp-Name header is required for tools/call')
		}
		const decoded = decodeHeaderValue(headerName)
		if (decoded !== rpcRequest.params?.name) {
			return headerMismatch(
				id,
				`Mcp-Name header value '${decoded}' does not match body value '${rpcRequest.params?.name}'`
			)
		}
	}

	return null
}

function headerMismatch(id: JsonRpcId, message: string) {
	return jsonRpcError(id, HEADER_MISMATCH, `Header mismatch: ${message}`, { status: 400 })
}

// Tool names aren't required to be header-safe, so a client may wrap `Mcp-Name` in this base64
// sentinel. Ours are all ASCII, but the comparison still has to decode first.
function decodeHeaderValue(value: string) {
	if (!value.startsWith('=?base64?') || !value.endsWith('?=')) return value
	try {
		return new TextDecoder().decode(
			base64ToArrayBuffer(value.slice('=?base64?'.length, -'?='.length))
		)
	} catch {
		return value
	}
}

// `resultType` and `_meta` serverInfo are modern-only, so they go on here rather than in each tool.
function withResultEnvelope(result: object, era: ProtocolEra) {
	if (era !== 'modern') return result
	return {
		resultType: 'complete',
		...result,
		_meta: { [META_SERVER_INFO]: MCP_SERVER_INFO },
	}
}

/**
 * Resolves a board id **for one user**, which is the whole point of authenticating this server: the
 * gate is "can this caller see this board" rather than "is this board public", so a user's own
 * private files are reachable and a board nobody shared with them is not.
 *
 * A board id is tried as a file id first (the /f/:slug namespace, where the slug is the file id) and
 * as a published-board slug (/p/:slug) second, so callers never need to know which kind of board they
 * hold. A file that resolves as empty is still the caller's board, so it does not fall through to the
 * published lookup and get misreported as not found.
 *
 * The file branch resolves under `render` rather than `public` once the access check passes, which is
 * what lets it reach an unshared board. Published boards stay `public`: the published slug is the whole capability,
 * and no user check narrows or widens it.
 *
 * Both failures answer the same `not_found`, deliberately. Distinguishing "no such board" from "you
 * cannot see it" would make this an existence oracle for file ids, which a caller supplies directly.
 */
export async function resolveSharedBoardForUser(
	env: Environment,
	boardId: string,
	userId: string
): Promise<ResolvedBoardForUser> {
	const readAccess = await hasReadAccessToFile(env, userId, boardId)
	if (readAccess.ok) {
		// The row the access check just read, handed on so the resolution re-applies the gate without
		// asking Postgres for a strict subset of the same columns microseconds later. See the `file`
		// option on resolveThumbnailBoard for when that is and is not appropriate.
		const file = await resolveThumbnailBoard(env, 'shared_file', boardId, {
			access: 'render',
			file: readAccess.file,
		})
		if (file.ok) return { ...file, fileName: readAccess.file.name }
		if (file.reason === 'board_empty') return file
	}
	const published = await resolveThumbnailBoard(env, 'published', boardId, { access: 'public' })
	return published.ok ? { ...published, fileName: null } : published
}

export type ResolvedBoardForUser =
	| {
			ok: true
			board: ResolvedThumbnailBoard
			// The `file` row's name; null when served as the published copy, which carries its own.
			// See getBoardInfo.
			fileName: string | null
	  }
	| Extract<ResolveThumbnailBoardResult, { ok: false }>

async function callSearchBoardsTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() =>
		parseSearchBoardsInput(argumentsValue, isMcpSearchNameMatchingEnabled(env))
	)
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	// What this spends is Postgres, and paging is index-bounded (see searchBoards.ts) while matching is
	// not — a query that matches nothing still reads every board the caller can see. See "MCP tools"
	// in browser-run-thumbnails.md.
	try {
		// Inside the try: a limiter that *throws* is a binding outage, not a caller over budget, and
		// outside the try it escapes as a 500 the client cannot parse as MCP.
		const refusal = await checkSearchRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		return getBoardSearchResults(await searchAccessibleBoards(env, userId, input), input.terms)
	} catch (error) {
		// No `telemetry`: like get_board_info, this isn't on the screenshot ledger.
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_board_search',
			// The query is board names the caller typed, so it stays off the Sentry event too — the
			// shape of the call is what is diagnostic here, not its content.
			extras: { termCount: input.terms.length, paged: input.cursor !== null },
			summary: 'Could not search boards',
			// Every failure this can narrow is a Postgres one, and the classifier reads render
			// failures, so a pool timeout would otherwise be recorded as `browser_timeout`. A limiter
			// outage never reaches here — toolFailure keeps that reason as itself.
			recordAs: () => 'board_lookup_error',
		})
	}
}

async function callListWorkspacesTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseListWorkspacesInput(argumentsValue))
	if (!parsed.ok) return parsed.result

	try {
		// Shares search_boards' budget: it is the same kind of spend, a cheap, index-served Postgres read.
		const refusal = await checkSearchRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		return getWorkspaceListResult(await listWorkspacesForUser(env, userId), userId)
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_workspace_list',
			extras: {},
			summary: 'Could not list workspaces',
			// A Postgres failure, like search_boards'; see the note there.
			recordAs: () => 'board_lookup_error',
		})
	}
}

const LIBRARIES_UNAVAILABLE_MESSAGE = 'Libraries are not available for this account yet.'

function librariesTool(handler: ToolHandler): ToolHandler {
	return async (argumentsValue, request, env, userId, ctx) => {
		if (!(await canUseLibraries(env, userId))) {
			return toolError(LIBRARIES_UNAVAILABLE_MESSAGE, 'libraries_disabled')
		}
		return handler(argumentsValue, request, env, userId, ctx)
	}
}

async function callListLibrariesTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseListWorkspacesInput(argumentsValue))
	if (!parsed.ok) return parsed.result

	try {
		const refusal = await checkSearchRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		return getLibraryListResult(await listLibrariesForUser(env, userId))
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_library_list',
			extras: {},
			summary: 'Could not list libraries',
			recordAs: recordAsBoardLookupError,
		})
	}
}

async function callLibraryItemsTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseLibraryItemsInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const refusal = await checkSearchRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		const page = await listLibraryItemsForUser(env, userId, input.libraryId, {
			afterIndex: input.cursor,
			limit: LIBRARY_ITEMS_PAGE_SIZE,
		})
		if (!page) return toolError(LIBRARY_NOT_FOUND_MESSAGE, 'library_not_found')
		return getLibraryItemsResult(page.library, page.items)
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_library_list',
			extras: { libraryId: input.libraryId, paged: input.cursor !== null },
			summary: 'Could not list the library’s items',
			recordAs: recordAsBoardLookupError,
		})
	}
}

async function callCreateLibraryTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseCreateLibraryInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const refusal = await checkCreateRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		if (input.boardId) {
			const board = await refuseUnlessFile(env, input.boardId, userId)
			if (board) return board.result
		}
		const created = await createLibraryForUser(env, userId, input)
		if (!created.ok) return withTelemetryReason(created.result, created.reason)
		return getCreatedLibraryResult(created.libraryId, input.name, created.workspace, input.boardId)
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_library_create',
			extras: { namedWorkspace: input.workspace !== null },
			summary: 'Could not create the library',
			recordAs: recordAsBoardLookupError,
		})
	}
}

async function callSaveToLibraryTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseSaveToLibraryInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const limited = await checkTabRateLimit(env, userId, mcpTelemetryWriter(env))
		if (limited) return limited
		const refusal = await refuseUnlessFile(env, input.boardId, userId)
		if (refusal) return refusal.result

		const content = await getContentToSave(
			env,
			input.boardId,
			userId,
			input.shapeIds,
			tabContext(request, ctx, SAVE_TO_LIBRARY_TOOL_NAME)
		)
		if (!content.ok) return toolError(content.message, content.reason)
		const saved = await saveLibraryItem(env, userId, input.libraryId, input.name, content)
		if (!saved.ok) return toolError(saved.message, saved.reason)
		return getSavedToLibraryResult({
			itemId: saved.itemId,
			libraryId: input.libraryId,
			name: input.name,
			thumbnail: content.thumbnail !== null,
			droppedBindings: content.droppedBindings,
		})
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_library_save',
			extras: { boardId: input.boardId, shapeCount: input.shapeIds.length },
			summary: 'Could not save to the library',
			recordAs: recordAsBoardLookupError,
		})
	}
}

async function callCreateBoardTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseCreateBoardInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const refusal = await checkCreateRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		const created = await createBoardForUser(env, userId, input, ctx)
		if (!created.ok) return withTelemetryReason(created.result, created.reason)
		return getCreatedBoardResult({
			boardId: created.boardId,
			name: input.name,
			url: `${getPublicOrigin(request as IRequest, env)}/f/${created.boardId}`,
			workspace: created.workspace,
		})
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_board_create',
			// The board name is something the caller typed, so it stays off the Sentry event.
			extras: { namedWorkspace: input.workspace !== null },
			summary: 'Could not create the board',
			recordAs: () => 'board_create_error',
		})
	}
}

async function callRenameBoardTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseRenameBoardInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const refusal = await checkRenameRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		const renamed = await renameBoardForUser(env, userId, input, ctx)
		if (!renamed.ok) return withTelemetryReason(renamed.result, renamed.reason)
		return toolJsonResult({
			boardId: input.boardId,
			name: input.name,
			previousName: renamed.previousName,
			url: `${getPublicOrigin(request as IRequest, env)}/f/${input.boardId}`,
		})
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_board_rename',
			// The new name is something the caller typed, so it stays off the Sentry event.
			extras: { boardId: input.boardId },
			summary: 'Could not rename the board',
			recordAs: () => 'board_rename_error',
		})
	}
}

async function callReadPageCommentsTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseReadPageCommentsInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const refusal = await checkCommentsRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		// The room names the page and the shapes threads are pinned to; the threads themselves
		// live in Postgres, under the file's id, which for a file is its board id.
		const loaded = await loadBoardForTool(env, input.boardId, userId, input.page)
		if (!loaded.ok) return loaded.result
		// A published board has no comments, and its slug names no file to read them under.
		if (!loaded.isFile) {
			return toolError(COMMENTS_ON_PUBLISHED_BOARD_MESSAGE, 'comments_unavailable')
		}
		const lookup = loaded.outline.page
		if (!lookup) throw new Error('The board was read without the page asked for')
		const resolved = lookup.ok ? lookup : pageLookupFailure(lookup, input.page)
		if (!resolved.ok) return withTelemetryReason(resolved.result, resolved.reason)
		if (input.cursor && input.cursor.pageId !== resolved.page.pageId) {
			return toolError(COMMENT_CURSOR_WRONG_PAGE_MESSAGE, 'invalid_input')
		}

		const { threads, comments, hasMore } = await readPageCommentRows(
			env,
			input.boardId,
			resolved.page.pageId,
			{ includeResolved: input.includeResolved, after: input.cursor }
		)
		return getPageCommentsResult(resolved.page, threads, comments, userId, { hasMore })
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_comment_read',
			extras: { boardId: input.boardId, page: describePageSelector(input.page) },
			summary: 'Could not read comments',
			// As for get_board_info: no render, so only the snapshot-read class can honestly apply.
			recordAs: (reason) => (reason === 'snapshot_read_error' ? reason : 'board_lookup_error'),
		})
	}
}

async function callWriteCommentTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext,
	clientId: string | null = null
) {
	const parsed = parseToolInput(() => parseWriteCommentInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		// The budget every tool that goes through the board's durable object shares.
		const refusal = await checkTabRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		// The agent picks its own name, but which app it is comes from its OAuth client, so tldraw.com
		// shows that app's logo however the agent names itself.
		const agentClient = getMcpAgentClient(clientId)
		const written = await writeCommentForUser(env, userId, {
			...input,
			agentName:
				input.agentName ??
				(agentClient ? AGENT_NAMES_BY_CLIENT_FAMILY[agentClient] : getDefaultAgentName(request)),
			agentClient,
		})
		if (!written.ok) return withTelemetryReason(written.result, written.reason)
		writeCommentWriteTelemetry(env, request, {
			target: input.target.kind,
			queued: written.queued,
			mentions: getTextMentionIds(input.text).length,
		})
		const boardUrl = `${getPublicOrigin(request as IRequest, env)}/f/${input.boardId}`
		return getWrittenCommentResult({
			boardId: input.boardId,
			threadId: written.threadId,
			commentId: written.commentId,
			pageId: written.pageId,
			newThread: written.newThread,
			queued: written.queued,
			// tldraw.com opens the thread from this, as its own "copy link" does.
			url: `${boardUrl}?comment=${encodeURIComponent(written.threadId)}`,
		})
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_comment_write',
			// The text is something the caller typed, so it stays off the Sentry event.
			extras: { boardId: input.boardId, target: input.target.kind },
			summary: 'Could not post the comment',
			recordAs: () => 'comment_write_error',
		})
	}
}

async function callCreateImageUploadTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseCreateImageUploadInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const limited = await checkTabRateLimit(env, userId, mcpTelemetryWriter(env))
		if (limited) return limited

		const created = await createImageUpload(env, request as IRequest, userId, input)
		if (!created.ok) return toolError(getAddImageRefusalMessage(created), created.reason)
		return getCreateImageUploadResult(created.ticket)
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_image',
			extras: { boardId: input.boardId, mimeType: input.mimeType },
			summary: 'Could not create the image upload',
			recordAs: () => 'image_upload_error',
		})
	}
}

async function callAddImageTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseAddImageInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		// The budget every tool that goes through the board's durable object shares.
		const limited = await checkTabRateLimit(env, userId, mcpTelemetryWriter(env))
		if (limited) return limited

		const added = await addImageForUser(env, userId, input)
		if (!added.ok) return toolError(getAddImageRefusalMessage(added), added.reason)
		const { ok: _ok, ...placed } = added
		return getAddImageResult({
			...placed,
			url: `${getPublicOrigin(request as IRequest, env)}/f/${input.boardId}`,
		})
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_image',
			// The url is something the caller typed, so it stays off the Sentry event.
			extras: { boardId: input.boardId, source: input.source.kind },
			summary: 'Could not add the image',
			recordAs: () => 'image_write_error',
		})
	}
}

/** One handler shape for the four page tools: they differ only in what they parse. */
function pageEditTool<T extends { boardId: string }>(
	parse: (input: unknown) => T,
	toEdit: (input: T) => PageEdit
) {
	return async (
		argumentsValue: unknown,
		request: Request,
		env: Environment,
		userId: string,
		ctx?: ExecutionContext
	): Promise<ToolCallResult> => {
		const parsed = parseToolInput(() => parse(argumentsValue))
		if (!parsed.ok) return parsed.result
		const input = parsed.input
		const edit = toEdit(input)

		try {
			// The budget every tool that goes through the board's durable object shares.
			const limited = await checkTabRateLimit(env, userId, mcpTelemetryWriter(env))
			if (limited) return limited

			const written = await getRoomDurableObject(env, input.boardId).writeMcpPageEdit({
				fileId: input.boardId,
				userId,
				edit,
			})
			if (!written.ok) return toolError(getPageEditRefusalMessage(written), written.reason)
			const { ok: _ok, ...outcome } = written
			return toolJsonResult(outcome)
		} catch (error) {
			return toolFailure(error, {
				env,
				request,
				ctx,
				surface: 'mcp_page_edit',
				extras: { boardId: input.boardId, edit: edit.kind },
				summary: `Could not ${edit.kind} the page`,
				recordAs: recordAsBoardLookupError,
			})
		}
	}
}

async function callSendFeedbackTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext,
	clientId: string | null = null
) {
	const parsed = parseToolInput(() => parseSendFeedbackInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input
	if (!isMcpFeedbackConfigured(env)) {
		return toolError(
			'Feedback is not set up on this deployment, so it was not sent.',
			'feedback_not_configured'
		)
	}

	try {
		const refusal = await checkFeedbackRateLimit(env, userId, mcpTelemetryWriter(env))
		if (refusal) return refusal

		const userAgent = request.headers.get('user-agent')
		await sendMcpFeedback(env, input, {
			userId,
			...(await lookUpFeedbackAdmin(env, userId)),
			agentClient: getMcpAgentClient(clientId),
			clientId,
			userAgent,
			viaCodexApp: normalizeMcpClient(userAgent) === 'codex-plugin',
		})
		return toolJsonResult({ sent: true, type: input.type })
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_feedback',
			// The message is something the caller wrote, so it stays off the Sentry event.
			extras: { type: input.type, ...feedbackErrorContext(error) },
			summary: 'Could not send the feedback',
			recordAs: () => 'feedback_send_error',
		})
	}
}

async function callBoardInfoTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseBoardInfoInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	// The people a comment can @mention, with the ids write_comment takes, read alongside the board
	// rather than after it. Safe to start before the access check: the query applies the caller's own
	// roster rules, and its answer is used only once the board has let them in. The roster is extra
	// to the board's info, so a failed read lists nobody rather than failing the tool.
	const peopleRead = readMentionableUsers(env, input.boardId, userId).catch((error) => {
		reportThumbnailError(error, {
			ctx,
			env,
			request,
			surface: 'mcp_board_info',
			extras: { boardId: input.boardId, operation: 'read_mentionable_users' },
		})
		return null
	})
	try {
		const loaded = await loadBoardForTool(env, input.boardId, userId, null)
		if (!loaded.ok) return loaded.result
		// A published copy has no comments, so it lists none.
		const roster = loaded.isFile ? await peopleRead : null
		const people =
			roster?.map((person) => ({ ...person, isCurrentUser: person.id === userId })) ?? null
		return getBoardInfo(loaded.outline, loaded.fileName, people)
	} catch (error) {
		// No `telemetry`: this tool isn't on the screenshot ledger.
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_board_info',
			extras: { boardId: input.boardId },
			summary: 'Could not read board info',
			// The classifier reads render failures, and this tool starts no render: it resolves the board
			// and reads its snapshot, and the lookup goes through a Postgres pool whose timeouts the
			// classifier would otherwise report as `browser_timeout`. Only the snapshot-read class can
			// honestly apply here, so everything else is recorded as what it is.
			recordAs: (reason) => (reason === 'snapshot_read_error' ? reason : 'board_lookup_error'),
		})
	}
}

async function callPageInfoTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const telemetry = mcpTelemetryWriter(env)
	const parsed = parseToolInput(() => parsePageInfoInput(argumentsValue), telemetry)
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		// Scoped to the requested page: get_cluster_info and get_cluster_screenshot both resolve
		// cluster ids against a single page, so listing every shape on the board here would hand out
		// ids that neither of them can look up.
		const page = await readBoardPage(input.boardId, input.page, [], {
			env,
			userId,
			telemetry,
			request,
			ctx,
			tool: PAGE_INFO_TOOL_NAME,
		})
		if (!page.ok) return page.result
		telemetry({})
		return getPageInfo(page.read, { selector: input.page, offset: input.cursor ?? 0 })
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_board_info',
			extras: { boardId: input.boardId },
			summary: 'Could not read page info',
			telemetry,
			recordAs: recordAsBoardLookupError,
		})
	}
}

type LoadedBoard =
	| {
			ok: true
			fileName: string | null
			outline: BoardOutline
			/** A file the caller can open, rather than a published copy. */
			isFile: boolean
	  }
	| { ok: false; result: ToolCallResult }

/**
 * A file board is read from its durable object's live storage, so an agent sees a page it has just
 * created: the R2 snapshot is persisted on a throttle, seconds behind. A published board has no room
 * behind it, so it is read from its published snapshot.
 */
async function loadBoardForTool(
	env: Environment,
	boardId: string,
	userId: string,
	page: PageSelector | null
): Promise<LoadedBoard> {
	const readAccess = await hasReadAccessToFile(env, userId, boardId)
	if (readAccess.ok) {
		const read = await getRoomDurableObject(env, boardId).readMcpBoardOutline({
			fileId: boardId,
			userId,
			page,
		})
		if (read.ok) {
			return { ok: true, fileName: readAccess.file.name, outline: read.outline, isFile: true }
		}
		// An empty file is still the caller's board, so it does not fall through to the published
		// lookup and get misreported as not found.
		if (read.reason === 'board_empty') {
			return { ok: false, result: toolError(BOARD_EMPTY_MESSAGE, 'board_empty') }
		}
	}

	const published = await resolveThumbnailBoard(env, 'published', boardId, { access: 'public' })
	if (!published.ok) {
		return { ok: false, result: toolError(BOARD_NOT_FOUND_MESSAGE, 'not_found') }
	}
	const snapshot = await loadBoardSnapshot(env, published.board, { access: 'public' })
	if (!snapshot) return { ok: false, result: toolError(BOARD_EMPTY_MESSAGE, 'board_empty') }
	return { ok: true, fileName: null, outline: getSnapshotOutline(snapshot, page), isFile: false }
}

type BoardPageRead = { ok: true; read: McpPageRead } | { ok: false; result: ToolCallResult }

// A board that isn't a file the caller can see is either published, which has no room to work in, or
// not found, with the same answer get_board_info gives either way.
async function refuseUnlessFile(
	env: Environment,
	boardId: string,
	userId: string
): Promise<{ reason: string; result: ToolCallResult } | null> {
	const access = await hasReadAccessToFile(env, userId, boardId)
	if (access.ok) return null
	const published = await resolveThumbnailBoard(env, 'published', boardId, { access: 'public' })
	if (!published.ok) {
		return { reason: 'not_found', result: toolError(BOARD_NOT_FOUND_MESSAGE, 'not_found') }
	}
	const { reason, message } = PUBLISHED_BOARD_FAILURE
	return { reason, result: toolError(message, reason) }
}

// How get_page_info, get_cluster_info and get_cluster_screenshot read a page: the caller's open tab
// resolves it, measures and clusters it, and sends back records only for `clusterIds`. Clustering
// needs real geometry, which only an editor has. See mcpTabRender.ts for why a tab's answer is never
// kept.
async function readBoardPage(
	boardId: string,
	page: PageSelector,
	clusterIds: string[],
	{
		env,
		userId,
		telemetry,
		request,
		ctx,
		tool,
	}: {
		env: Environment
		userId: string
		telemetry: McpTelemetryWriter
		request: Request
		ctx: ExecutionContext | undefined
		tool: string
	}
): Promise<BoardPageRead> {
	const fail = (reason: string, result: ToolCallResult): BoardPageRead => {
		telemetry({ failureReason: reason })
		return { ok: false, result }
	}

	const limited = await checkTabRateLimit(env, userId, telemetry)
	if (limited) return { ok: false, result: limited }

	const refusal = await refuseUnlessFile(env, boardId, userId)
	if (refusal) return fail(refusal.reason, refusal.result)

	const tab = await readPageInOpenTab(
		env,
		boardId,
		userId,
		page,
		clusterIds,
		tabContext(request, ctx, tool)
	)
	if (!tab.ok) return fail(tab.reason, toolError(tab.message, tab.reason))
	if (!tab.value.found) {
		const failure = pageLookupFailure(tab.value.lookup, page)
		return fail(failure.reason, withTelemetryReason(failure.result, failure.reason))
	}
	// get_page_info reads the whole page (no cluster ids named); shadow-compare that clustering against
	// the headless editor, off the critical path. Inert until HEADLESS_WORKER is bound — see headlessShadow.ts.
	if (clusterIds.length === 0 && ctx && env.HEADLESS_WORKER) {
		ctx.waitUntil(compareMeasureInShadow(env, { boardId, userId, read: tab.value.read }))
	}
	return { ok: true, read: tab.value.read }
}

// One datapoint shape for every MCP tool: `source: 'mcp'`, plus whatever the row carries.
//
// `cacheStatus` is always `none`: the tools have no cache left, and the field holds its blob position.
//
// The caller is deliberately *not* filled in here. It belongs only on rate-limited rows, so the
// handful of sites that write one hash the user id themselves — see the note on `callerHash` in
// writeScreenshotTelemetry for why the blob is scoped that narrowly. Hashing here instead would put
// a SubtleCrypto round trip on every successful tool call to produce a value the writer then throws
// away as `caller:none`.
function mcpTelemetryWriter(env: Environment) {
	return (data: { failureReason?: string; rateLimitAllowed?: boolean; callerHash?: string }) => {
		writeScreenshotTelemetry(env, { source: 'mcp', cacheStatus: 'none', ...data })
	}
}

type McpTelemetryWriter = ReturnType<typeof mcpTelemetryWriter>

/**
 * The per-caller ceiling on `search_boards`.
 *
 * The refusal is written to the screenshot ledger even though a successful search is not. That
 * ledger is the one panel answering "who is being turned away", and a limit nobody can see firing is
 * no use.
 */
async function checkSearchRateLimit(
	env: Environment,
	userId: string,
	telemetry: McpTelemetryWriter
): Promise<ToolCallResult | undefined> {
	if (
		!(await isRateLimited(env.MCP_SERVER_SEARCH_RATE_LIMITER, searchRateLimitKey(userId), {
			fallbackLimit: MCP_SEARCH_PER_USER_RATE_LIMIT,
		}))
	) {
		return undefined
	}
	telemetry({
		rateLimitAllowed: false,
		failureReason: 'rate_limited_search',
		callerHash: await sha256(userId),
	})
	return toolError(
		`Rate limited. Searches are limited to about ${MCP_SEARCH_PER_USER_RATE_LIMIT} per minute per account.`,
		'rate_limited_search'
	)
}

/**
 * The per-caller ceiling on `create_board`. Its own binding because it bounds writes, which the search
 * budget isn't sized for. MAX_NUMBER_OF_FILES caps what a runaway loop can leave behind; this caps how
 * fast it gets there.
 */
async function checkCreateRateLimit(
	env: Environment,
	userId: string,
	telemetry: McpTelemetryWriter
): Promise<ToolCallResult | undefined> {
	if (
		!(await isRateLimited(env.MCP_SERVER_CREATE_RATE_LIMITER, createRateLimitKey(userId), {
			fallbackLimit: MCP_CREATE_PER_USER_RATE_LIMIT,
		}))
	) {
		return undefined
	}
	telemetry({
		rateLimitAllowed: false,
		failureReason: 'rate_limited_create',
		callerHash: await sha256(userId),
	})
	return toolError(
		`Rate limited. Board creation is limited to about ${MCP_CREATE_PER_USER_RATE_LIMIT} per minute per account.`,
		'rate_limited_create'
	)
}

async function checkTabRateLimit(
	env: Environment,
	userId: string,
	telemetry: McpTelemetryWriter
): Promise<ToolCallResult | undefined> {
	if (
		!(await isRateLimited(env.MCP_SERVER_TAB_RATE_LIMITER, tabRateLimitKey(userId), {
			fallbackLimit: MCP_TAB_PER_USER_RATE_LIMIT,
		}))
	) {
		return undefined
	}
	telemetry({
		rateLimitAllowed: false,
		failureReason: 'rate_limited_tab',
		callerHash: await sha256(userId),
	})
	return toolError(
		`Rate limited. Reading, screenshotting, editing and commenting on boards, and checking who is on them, share a limit of about ${MCP_TAB_PER_USER_RATE_LIMIT} calls per minute per account.`,
		'rate_limited_tab'
	)
}

async function checkRenameRateLimit(
	env: Environment,
	userId: string,
	telemetry: McpTelemetryWriter
): Promise<ToolCallResult | undefined> {
	if (
		!(await isRateLimited(env.MCP_SERVER_RENAME_RATE_LIMITER, renameRateLimitKey(userId), {
			fallbackLimit: MCP_RENAME_PER_USER_RATE_LIMIT,
		}))
	) {
		return undefined
	}
	telemetry({
		rateLimitAllowed: false,
		failureReason: 'rate_limited_rename',
		callerHash: await sha256(userId),
	})
	return toolError(
		`Rate limited. Renaming boards is limited to about ${MCP_RENAME_PER_USER_RATE_LIMIT} per minute per account.`,
		'rate_limited_rename'
	)
}

async function checkCommentsRateLimit(
	env: Environment,
	userId: string,
	telemetry: McpTelemetryWriter
): Promise<ToolCallResult | undefined> {
	if (
		!(await isRateLimited(env.MCP_SERVER_COMMENTS_RATE_LIMITER, commentsRateLimitKey(userId), {
			fallbackLimit: MCP_COMMENTS_PER_USER_RATE_LIMIT,
		}))
	) {
		return undefined
	}
	telemetry({
		rateLimitAllowed: false,
		failureReason: 'rate_limited_comments',
		callerHash: await sha256(userId),
	})
	return toolError(
		'Reading board comments rate limited. In order to increase your limits, email hello@tldraw.com with your use case.',
		'rate_limited_comments'
	)
}

/** The per-caller ceiling on `send_feedback`, which keeps a looping agent from flooding the channel. */
async function checkFeedbackRateLimit(
	env: Environment,
	userId: string,
	telemetry: McpTelemetryWriter
): Promise<ToolCallResult | undefined> {
	if (
		!(await isRateLimited(env.MCP_SERVER_FEEDBACK_RATE_LIMITER, feedbackRateLimitKey(userId), {
			fallbackLimit: MCP_FEEDBACK_PER_USER_RATE_LIMIT,
		}))
	) {
		return undefined
	}
	telemetry({
		rateLimitAllowed: false,
		failureReason: 'rate_limited_feedback',
		callerHash: await sha256(userId),
	})
	return toolError(
		`Rate limited. Feedback is limited to about ${MCP_FEEDBACK_PER_USER_RATE_LIMIT} reports per minute per account.`,
		'rate_limited_feedback'
	)
}

async function callClusterInfoTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const telemetry = mcpTelemetryWriter(env)
	const parsed = parseToolInput(() => parseClusterInfoInput(argumentsValue), telemetry)
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const page = await readBoardPage(input.boardId, input.page, input.clusterIds, {
			env,
			userId,
			telemetry,
			request,
			ctx,
			tool: CLUSTER_INFO_TOOL_NAME,
		})
		if (!page.ok) return page.result
		const info = getClusterInfo(page.read, input.clusterIds, input.page, input.cursor)
		if (!info.ok) {
			telemetry({ failureReason: info.reason })
			return withTelemetryReason(info.result, info.reason)
		}
		telemetry({})
		return info.result
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_board_info',
			extras: {
				boardId: input.boardId,
				page: describePageSelector(input.page),
				clusterIds: input.clusterIds.join(','),
			},
			summary: 'Could not read cluster info',
			telemetry,
			recordAs: recordAsBoardLookupError,
		})
	}
}

// The one-call path: a cluster id straight to a picture, without a get_cluster_info round trip to
// pull its shape ids out first.
async function callClusterScreenshotTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const telemetry = mcpTelemetryWriter(env)
	const parsed = parseToolInput(() => parseClusterScreenshotInput(argumentsValue), telemetry)
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const page = await readBoardPage(input.boardId, input.page, input.clusterIds, {
			env,
			userId,
			telemetry,
			request,
			ctx,
			tool: CLUSTER_SCREENSHOT_TOOL_NAME,
		})
		if (!page.ok) return page.result
		const picked = pickClusterShapes(page.read.details, input.clusterIds, input.page)
		if (!picked.ok) {
			telemetry({ failureReason: 'cluster_not_found' })
			return withTelemetryReason(picked.result, 'cluster_not_found')
		}
		const size = getClusterScreenshotSize(
			getClustersBox(page.read.detailBounds ?? {}, input.clusterIds),
			input.size
		)

		const image = await captureInOpenTab(
			env,
			input.boardId,
			userId,
			{
				pageId: page.read.pageId,
				shapeIds: picked.shapeIds,
				theme: input.theme,
				width: size.width,
				height: size.height,
			},
			tabContext(request, ctx, CLUSTER_SCREENSHOT_TOOL_NAME)
		)
		if (!image.ok) {
			telemetry({ failureReason: image.reason })
			return toolError(image.message, image.reason)
		}

		telemetry({})
		return toolPageResult(page.read.pageName, image.value)
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_screenshot',
			extras: {
				boardId: input.boardId,
				page: describePageSelector(input.page),
				theme: input.theme,
				clusterIds: input.clusterIds.join(','),
				size: input.size,
			},
			summary: 'Screenshot failed',
			telemetry,
			recordAs: recordAsBoardLookupError,
		})
	}
}

// Goes straight to the tab rather than through the board snapshot: the tab is what writes, and a board
// created a moment ago has no persisted snapshot yet.
async function callApplyOpsTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseApplyOpsInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const limited = await checkTabRateLimit(env, userId, mcpTelemetryWriter(env))
		if (limited) return limited

		const refusal = await refuseUnlessFile(env, input.boardId, userId)
		if (refusal) return refusal.result

		const insertedIds = getInsertedItemIds(input.ops)
		// Refused whole, as the tab refused an unknown op before insert existed.
		if (insertedIds.length && !(await canUseLibraries(env, userId))) {
			return toolError(INSERT_UNAVAILABLE_MESSAGE, 'invalid_input')
		}
		const loaded = await loadInsertedLibraryItems(env, userId, insertedIds)
		if (!loaded.ok) return toolError(loaded.message, 'invalid_input')

		const applied = await applyOpsInOpenTab(
			env,
			input.boardId,
			userId,
			{
				ops: input.ops,
				page: input.page ?? undefined,
				attribution: {
					userId,
					runId: input.runId ?? undefined,
					batchKey: input.batchKey ?? undefined,
				},
				...(Object.keys(loaded.items).length ? { libraryItems: loaded.items } : {}),
			},
			tabContext(request, ctx, APPLY_OPS_TOOL_NAME)
		)
		if (!applied.ok) return toolError(applied.message, applied.reason)
		const { pageId, pageName, result } = applied.value
		// Last, so a field in what the tab reported can't stand in for the page it was applied on.
		return toolJsonResult({ ...result, pageId, pageName })
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_apply_ops',
			extras: { boardId: input.boardId, opCount: input.ops.length },
			summary: 'Could not apply ops',
			recordAs: recordAsBoardLookupError,
		})
	}
}

async function callUserStateTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseUserStateInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const limited = await checkTabRateLimit(env, userId, mcpTelemetryWriter(env))
		if (limited) return limited

		const refusal = await refuseUnlessFile(env, input.boardId, userId)
		if (refusal) return refusal.result

		if (input.userId === null || input.userId === userId) {
			const state = await readUserStateInOpenTab(
				env,
				input.boardId,
				userId,
				tabContext(request, ctx, USER_STATE_TOOL_NAME)
			)
			if (!state.ok) return toolError(state.message, state.reason)
			const { pageId, pageName, selectedShapeIds, viewport } = state.value
			return toolJsonResult({ userId, pageId, pageName, selectedShapeIds, viewport })
		}

		const users = await readBoardUsers(env, input.boardId, { request })
		if (!users.ok) return toolError(users.message, users.reason)
		const user = users.value.users.find((candidate) => candidate.userId === input.userId)
		if (!user) {
			return toolError(
				'That user is not on this board right now. Call get_board_users to see who is.',
				'user_not_on_board'
			)
		}
		return getPeerStateResult(user, Date.now())
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_board_presence',
			extras: { boardId: input.boardId },
			summary: 'Could not read user state',
			recordAs: recordAsBoardLookupError,
		})
	}
}

async function callBoardUsersTool(
	argumentsValue: unknown,
	request: Request,
	env: Environment,
	userId: string,
	ctx?: ExecutionContext
) {
	const parsed = parseToolInput(() => parseBoardUsersInput(argumentsValue))
	if (!parsed.ok) return parsed.result
	const input = parsed.input

	try {
		const limited = await checkTabRateLimit(env, userId, mcpTelemetryWriter(env))
		if (limited) return limited

		const refusal = await refuseUnlessFile(env, input.boardId, userId)
		if (refusal) return refusal.result

		const users = await readBoardUsers(env, input.boardId, { request })
		if (!users.ok) return toolError(users.message, users.reason)
		return getBoardUsersResult(users.value, Date.now())
	} catch (error) {
		return toolFailure(error, {
			env,
			request,
			ctx,
			surface: 'mcp_board_presence',
			extras: { boardId: input.boardId },
			summary: 'Could not list board users',
			recordAs: recordAsBoardLookupError,
		})
	}
}

interface ToolCallResult extends ToolResult {
	/**
	 * Machine-readable failure code for the mcp_server_tool_call datapoint, read and stripped by the
	 * tools/call dispatcher before the result is serialized — callers never see it.
	 */
	telemetryReason?: string
}

function withTelemetryReason(result: ToolResult, reason: string): ToolCallResult {
	return { ...result, telemetryReason: reason }
}

function toolError(message: string, reason: string): ToolCallResult {
	return withTelemetryReason(modelToolError(message), reason)
}

// The classifier reads render failures, and the tools that work in a tab start no render: what throws
// is the board lookup, whose Postgres timeouts it would otherwise report as `browser_timeout`.
function recordAsBoardLookupError() {
	return 'board_lookup_error'
}

type ParsedToolInput<T> = { ok: true; input: T } | { ok: false; result: ToolCallResult }

/**
 * Parses one tool's arguments, turning a validation failure into a tool error.
 *
 * The caller gets the validator's own message verbatim — it names the field and what was wrong with
 * it, which is the one class of failure a model can actually act on — while telemetry gets the
 * bounded `invalid_input`. That split was written out at all four call sites and stated at none.
 *
 * `telemetry` is passed by every tool that appears on the request ledger, so a call rejected for bad
 * arguments is counted there like any other refusal. Only the screenshot tool used to record one,
 * which left that ledger silently under-counting the info tools — the same blind spot as auth
 * refusals, one layer in. `get_board_info` is the one tool that genuinely has no writer: it spends no
 * Browser Run and is absent from that ledger entirely.
 */
function parseToolInput<T>(parse: () => T, telemetry?: McpTelemetryWriter): ParsedToolInput<T> {
	try {
		return { ok: true, input: parse() }
	} catch (error) {
		telemetry?.({ failureReason: 'invalid_input' })
		return {
			ok: false,
			result: toolError(error instanceof Error ? error.message : String(error), 'invalid_input'),
		}
	}
}

/**
 * The failure tail every tool shares: report the unbounded original to Sentry, reduce it to one
 * bounded reason code, file that on the request ledger, and answer the caller with a message that
 * names the failure class and nothing else.
 *
 * One copy rather than five. The rule it encodes is the same at every site and worth stating once:
 * the caller's message and the telemetry blob both come from a closed vocabulary, because internal
 * Postgres and R2 detail must reach neither an outside caller nor a dimension whose cardinality it
 * would blow up. Sentry gets the original, with the unbounded context. Those copies had already
 * drifted — that rationale was written out at one of them and nowhere else.
 */
function toolFailure(
	error: unknown,
	{
		env,
		request,
		ctx,
		surface,
		extras,
		summary,
		telemetry,
		recordAs,
	}: {
		env: Environment
		request: Request
		ctx: ExecutionContext | undefined
		/** Which tool family this came from, for the Sentry event. */
		surface: ThumbnailErrorSurface
		/** Sentry-only context identifying the call. Unbounded, and never reaches a datapoint. */
		extras: Record<string, unknown>
		/** Prefixes the caller's message: `${summary}: ${failure class}.` */
		summary: string
		/**
		 * The request ledger writer. Omitted only by `search_boards` and `get_board_info`, which spend
		 * no Browser Run and so do not appear on that ledger at all.
		 */
		telemetry?: McpTelemetryWriter
		/**
		 * Narrows the classifier's verdict for a tool whose failures it can misread — search_boards and
		 * get_board_info spend no Browser Run, so a raw Postgres error the classifier would otherwise
		 * default to a render failure is corrected here, for the caller's message and telemetry alike.
		 */
		recordAs?(failureReason: string): string
	}
): ToolCallResult {
	reportThumbnailError(error, { ctx, env, request, surface, extras })
	const failureReason = classifyScreenshotFailure(error)
	// `recordAs` exists to correct the classifier's reading of a tool's *own* failures, and a limiter
	// binding outage is nobody's own: left to it, every tool would file one as the thing it usually
	// fails at — a board lookup — and send a dashboard reader to a database that is fine.
	const recorded =
		failureReason === 'rate_limiter_unavailable'
			? failureReason
			: recordAs
				? recordAs(failureReason)
				: failureReason
	telemetry?.({ failureReason: recorded })
	return toolError(`${summary}: ${describeThumbnailFailure(recorded)}.`, recorded)
}

async function readJsonRpcRequest(request: Request): Promise<JsonRpcRequest | null> {
	try {
		const value = await request.json()
		if (!value || typeof value !== 'object') return null
		return value as JsonRpcRequest
	} catch {
		return null
	}
}

function jsonRpcResult(id: JsonRpcId, result: unknown) {
	return Response.json({
		jsonrpc: '2.0',
		id,
		result,
	})
}

// Modern errors carry a real HTTP status: 400 when the transport rejects the request, 404 for an
// unknown method. Everything else stays on 200.
function jsonRpcError(
	id: JsonRpcId,
	code: number,
	message: string,
	{ status = 200, data }: { status?: number; data?: unknown } = {}
) {
	return Response.json(
		{
			jsonrpc: '2.0',
			id,
			error: { code, message, ...(data === undefined ? {} : { data }) },
		},
		{ status }
	)
}
