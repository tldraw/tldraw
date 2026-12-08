/// <reference no-default-lib="true"/>
/// <reference types="@cloudflare/workers-types" />
import { getMutation, handleMutateRequest, handleQueryRequest } from '@rocicorp/zero/server'
import { zeroPostgresJS } from '@rocicorp/zero/server/adapters/postgresjs'
import {
	FILE_PREFIX,
	READ_ONLY_LEGACY_PREFIX,
	READ_ONLY_PREFIX,
	ROOM_OPEN_MODE,
	ROOM_PREFIX,
	createMutators,
	schema,
} from '@tldraw/dotcom-shared'
import { exhaustiveSwitchError } from '@tldraw/utils'
import {
	blockUnknownOrigins,
	createRouter,
	createSentry,
	handleApiRequest,
	handleUserAssetGet,
	isAllowedOrigin,
	notFound,
} from '@tldraw/worker-shared'
import { WorkerEntrypoint } from 'cloudflare:workers'
import { IRequest, cors, json } from 'itty-router'
import { adminRoutes } from './adminRoutes'
import { POSTHOG_URL } from './config'
import { healthCheckRoutes } from './healthCheckRoutes'
import { createPostgresConnectionPool, getPostgresConnection } from './postgres'
import { extractBookmarkMetadata } from './routes/extractBookmarkMetadata'
import { getReadonlySlug } from './routes/getReadonlySlug'
import { getRoomHistory } from './routes/getRoomHistory'
import { getRoomHistorySnapshot } from './routes/getRoomHistorySnapshot'
import { getRoomSnapshot } from './routes/getRoomSnapshot'
import { getSocialPreview } from './routes/getSocialPreview'
import { joinExistingRoom } from './routes/joinExistingRoom'
import { submitFeedback } from './routes/submitFeedback'
import { acceptInvite } from './routes/tla/acceptInvite'
import { copyLibrary } from './routes/tla/copyLibrary'
import { createFiles } from './routes/tla/createFiles'
import { forwardRoomRequest } from './routes/tla/forwardRoomRequest'
import { getBoardThumbnail } from './routes/tla/getBoardThumbnail'
import { getInviteInfo } from './routes/tla/getInviteInfo'
import { getOgImage } from './routes/tla/getOgImage'
import { getPublishedFile } from './routes/tla/getPublishedFile'
import { getThumbnailSnapshot } from './routes/tla/getThumbnailSnapshot'
import { handleInitUser } from './routes/tla/initUser'
import { addLibraryItems, getLibraryItemContent } from './routes/tla/libraryItems'
import {
	ROOT_MCP_SERVER_PATH,
	ROOT_MCP_SERVER_PROTECTED_RESOURCE_METADATA_PATH,
	MCP_PROTECTED_RESOURCE_METADATA_FALLBACK_PATH,
	MCP_PROTECTED_RESOURCE_METADATA_PATH,
	getMcpProtectedResourceMetadata,
	isMcpHostRequest,
	mcpCorsPreflight,
	withMcpCors,
} from './routes/tla/mcpAuth'
import { getMentionableAgents } from './routes/tla/mcpEvents'
import { MCP_IMAGE_UPLOAD_ROUTE, uploadMcpImage } from './routes/tla/mcpImages'
import { mcpServer } from './routes/tla/mcpServer'
import {
	MCP_SERVER_CARD_PATH,
	MCP_SERVER_CARD_WELL_KNOWN_PATH,
	getMcpServerCard,
} from './routes/tla/mcpServerCard'
import { postTabRenderReply } from './routes/tla/mcpTabRender'
import { handleOgImageRenderMessage } from './routes/tla/ogImageQueue'
import { putThumbnailRenderResult } from './routes/tla/putThumbnailRenderResult'
import { upload } from './routes/tla/uploads'
import { verifyVersionChainRoute } from './routes/verifyVersionChain'
import { testRoutes } from './testRoutes'
import { Environment, OgImageRenderQueueMessage, QueueMessage, isDebugLogging } from './types'
import { getFileEffectProcessor, getLogger } from './utils/durableObjects'
import { canUseLibraries, getFeatureFlags, isFeatureFlagEnabledForUser } from './utils/featureFlags'
import { getAuth, getZeroAuth, getMcpTokenAuth } from './utils/tla/getAuth'
import { hasWriteAccessToFile } from './utils/tla/hasWriteAccessToFile'
import { createMcpMutators } from './utils/tla/mcpMutators'
import { getQueryForUser } from './zeroQueries'
export { TLFileDurableObject } from './TLFileDurableObject'
export { TLFileEffectProcessor } from './TLFileEffectProcessor'
export { TLLoggerDurableObject } from './TLLoggerDurableObject'
// no-op stub. wrangler.toml v1 created TLDrawDurableObject and v10 deletes it.
// staging/prod still have it in their applied-migration history, so removing
// this export breaks their deploys (see #8124). preview skips both v1 and v10,
// so this export is just an unbound class on preview - harmless.
export class TLDrawDurableObject {}

// no-op stubs, same reasoning as TLDrawDurableObject above: staging/prod migration
// history references these classes (v5 created TLPostgresReplicator + TLUserDurableObject,
// v7 created TLStatsDurableObject), so the exports must stay or their deploys break
// (see #8124). Bindings are already gone; preview never created these classes.
export class TLPostgresReplicator {}
export class TLUserDurableObject {}
export class TLStatsDurableObject {}

const { preflight, corsify } = cors({
	origin: isAllowedOrigin,
})

const QUEUE_BASE_DELAY = 2

// wrangler.toml sets max_retries = 10 on the queue consumer, and Queues delivers a message
// max_retries + 1 times before writing it to the dead letter queue. `attempts` starts at 1 and
// counts the delivery in progress, so this is the number it carries on its final delivery.
const QUEUE_FINAL_ATTEMPT = 11

const router = createRouter<Environment>()
	// The MCP endpoint and its RFC 9728 discovery metadata are registered ahead of both the shared
	// preflight and the origin check, and answer their own CORS instead — see MCP_CORS_HEADERS for why
	// an origin allowlist is the wrong gate for a bearer-authenticated endpoint, and what a browser
	// MCP client got before this.
	//
	// `.options` before `.all` so the preflight is answered rather than dispatched into the handler.
	.options('/app/mcp', mcpCorsPreflight)
	.options(MCP_PROTECTED_RESOURCE_METADATA_PATH, mcpCorsPreflight)
	.options(MCP_PROTECTED_RESOURCE_METADATA_FALLBACK_PATH, mcpCorsPreflight)
	.options(MCP_SERVER_CARD_PATH, mcpCorsPreflight)
	.options(MCP_SERVER_CARD_WELL_KNOWN_PATH, mcpCorsPreflight)
	// .all so MCP server can correctly respond to non-post requests with 405
	.all('/app/mcp', async (req, env, ctx) => withMcpCors(await mcpServer(req, env, ctx)))
	// Registered at the origin rather than under /app, because RFC 9728 puts protected resource
	// metadata at a well-known path derived from the resource's own path — a client looks for exactly
	// this URL and nowhere else. The /api/* route pattern does not cover it, so wrangler.toml carries
	// a second route for this prefix; see MCP_PROTECTED_RESOURCE_METADATA_PATH.
	.get(MCP_PROTECTED_RESOURCE_METADATA_PATH, (req, env) =>
		withMcpCors(getMcpProtectedResourceMetadata(req, env))
	)
	.get(MCP_PROTECTED_RESOURCE_METADATA_FALLBACK_PATH, (req, env) =>
		withMcpCors(getMcpProtectedResourceMetadata(req, env))
	)
	// Unauthenticated on purpose: a Server Card is what a client reads *before* it has a token, and
	// it carries nothing the MCP endpoint's own 401 challenge doesn't already give away.
	.get(MCP_SERVER_CARD_PATH, (req, env) => withMcpCors(getMcpServerCard(req, env)))
	.get(MCP_SERVER_CARD_WELL_KNOWN_PATH, (req, env) => withMcpCors(getMcpServerCard(req, env)))
	.all('*', preflight)
	.all('*', blockUnknownOrigins)
	.get('/snapshot/:roomId', getRoomSnapshot)
	// Social preview metadata for board links. Vercel routes social crawlers (by user-agent) here so
	// the unfurled link preview includes the board's name. See apps/dotcom/client/scripts/build.ts.
	// Registered with .all because some crawlers probe with HEAD before (or instead of) GET.
	.all('/app/social-preview/:prefix/:slug', getSocialPreview)
	.get(`/${ROOM_PREFIX}/:roomId`, (req, env) =>
		joinExistingRoom(req, env, ROOM_OPEN_MODE.READ_WRITE)
	)
	.get(`/${READ_ONLY_LEGACY_PREFIX}/:roomId`, (req, env) =>
		joinExistingRoom(req, env, ROOM_OPEN_MODE.READ_ONLY_LEGACY)
	)
	.get(`/${READ_ONLY_PREFIX}/:roomId`, (req, env) =>
		joinExistingRoom(req, env, ROOM_OPEN_MODE.READ_ONLY)
	)
	.get(`/${ROOM_PREFIX}/:roomId/history`, (req, env) => getRoomHistory(req, env, false))
	// Legacy rooms write chains too; without this the verifier has a blind spot.
	.get(`/${ROOM_PREFIX}/:roomId/history/verify`, (req, env) =>
		verifyVersionChainRoute(req, env, false)
	)
	.get(`/${ROOM_PREFIX}/:roomId/history/:timestamp`, (req, env) =>
		getRoomHistorySnapshot(req, env, false)
	)

	.get(`/${FILE_PREFIX}/:roomId/history`, (req, env) => getRoomHistory(req, env, true))
	// Before the :timestamp route — itty-router matches in order, and `verify` would otherwise be
	// read as a timestamp.
	.get(`/${FILE_PREFIX}/:roomId/history/verify`, (req, env) =>
		verifyVersionChainRoute(req, env, true)
	)
	.get(`/${FILE_PREFIX}/:roomId/history/:timestamp`, (req, env) =>
		getRoomHistorySnapshot(req, env, true)
	)

	.get('/readonly-slug/:roomId', getReadonlySlug)
	.get('/unfurl', extractBookmarkMetadata)
	.post('/unfurl', extractBookmarkMetadata)
	.post(`/${ROOM_PREFIX}/:roomId/restore`, forwardRoomRequest)
	.post(`/app/file/:roomId/restore`, forwardRoomRequest)
	.post('/app/file/:roomId/tab-render/:jobId', postTabRenderReply)
	.post('/app/:userId/init', handleInitUser)
	.post('/app/tldr', createFiles)
	// Dev/preview only. Wakes the outbox processor: local workerd doesn't fire persisted alarms
	// for an uninstantiated DO, so without this a restarted dev stack drains nothing until the
	// first mutation. The dev stack's one-shot wake-outbox process hits this route on startup.
	.get('/app/outbox-status', async (_, env) => {
		if (!isDebugLogging(env)) return notFound()
		await getFileEffectProcessor(env).poke()
		return new Response('ok')
	})
	.get('/app/file/:roomId', (req, env) => {
		if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
			return forwardRoomRequest(req, env)
		}
		return notFound()
	})
	.get('/app/file/:roomId/download', forwardRoomRequest)
	.get('/app/file/:boardId/thumbnail', getBoardThumbnail)
	.get('/app/file/:boardId/mentionable-agents', getMentionableAgents)
	.get('/app/publish/:roomId', getPublishedFile)
	.get('/app/uploads/:objectName', async (request, env, ctx) => {
		return handleUserAssetGet({
			request,
			bucket: env.UPLOADS,
			objectName: request.params.objectName,
			context: ctx,
		})
	})
	.post('/app/uploads/:objectName', upload)
	.put(MCP_IMAGE_UPLOAD_ROUTE, uploadMcpImage)
	.post('/app/libraries/:libraryId/items', addLibraryItems)
	.post('/app/libraries/:libraryId/copy', copyLibrary)
	.get('/app/library-items/:itemId/content', getLibraryItemContent)
	.get('/app/invite/:token', getInviteInfo)
	.post('/app/invite/:token/accept', acceptInvite)
	.all('/app/__test__/*', testRoutes.fetch)
	.get('/app/__debug-tail', (req, env) => {
		// upgrade to websocket
		if (isDebugLogging(env) && req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
			return getLogger(env).fetch(req)
		}
		return new Response('Not Found', { status: 404 })
	})
	.post('/app/__debug-tail/clear', async (_req, env) => {
		if (!isDebugLogging(env)) return new Response('Not Found', { status: 404 })
		await getLogger(env).clear()
		return new Response('ok')
	})
	.post('/app/submit-feedback', submitFeedback)
	.get('/app/feature-flags', getFeatureFlags)
	// The MCP endpoint and its discovery metadata are registered at the top of this router, ahead of
	// the origin check. See there.
	// The board's rendered social preview image, referenced by the og:image tags getSocialPreview
	// emits. Lives under the social-preview route family so the crawler HTML and its image share one
	// path prefix. Registered with .all (like the sibling HTML route) so HEAD probes are handled;
	// getOgImage serves headers only for anything but GET.
	.all('/app/social-preview/:prefix/:slug/image', getOgImage)
	.get('/app/thumbnail-render/snapshot', getThumbnailSnapshot)
	.post('/app/thumbnail-render/result', putThumbnailRenderResult)
	// end app
	.all('/ph/*', (req) => {
		const url = new URL(req.url)
		const proxied = new Request(
			`${POSTHOG_URL}${url.pathname.replace(/^\/ph\//, '/')}${url.search}`,
			req
		)
		proxied.headers.delete('cookie')
		return fetch(proxied)
	})
	.all('/health-check/*', healthCheckRoutes.fetch)
	.all('/app/admin/*', adminRoutes.fetch)
	.post('/app/zero/mutate', async (req, env, ctx) => {
		const auth = await getZeroAuth(req, env)
		if (!auth) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 })
		}
		// Mutators close over userId. `userID` is what zero-cache checks the client's claim against.
		const mutators = auth.mcp
			? createMcpMutators(auth.userId)
			: createMutators(auth.userId, {
					// Read without the stale value: the mutators consult a flag only to admit a change.
					isFeatureEnabled: (flag) =>
						isFeatureFlagEnabledForUser(env, flag, auth.userId, { staleOnError: false }),
				})
		const result = await handleMutateRequest({
			dbProvider: zeroPostgresJS(schema, getPostgresConnection(env).connectionString),
			handler: (transact) =>
				transact((tx, name, args) =>
					// getMutator takes defineMutators registries and ignores `|` names; ours are plain defs.
					// eslint-disable-next-line @typescript-eslint/no-deprecated
					getMutation(mutators, name)(tx, args, undefined)
				),
			request: req,
			userID: auth.userId,
			logLevel: 'debug',
		})
		// Wake the outbox consumer without blocking the response: a poke failure must not 500 a
		// mutation that already committed, and the singleton DO shouldn't sit on the hot path.
		ctx.waitUntil(
			getFileEffectProcessor(env)
				.poke()
				.catch((e) => console.error('outbox poke failed', e))
		)
		return json(result)
	})
	.post('/app/zero/query', async (req, env) => {
		const auth = await getZeroAuth(req, env)
		if (!auth) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 })
		}
		// Read before the handler, which can't wait for it.
		const libraries = await canUseLibraries(env, auth.userId)
		const result = await handleQueryRequest({
			handler: (name, args) =>
				getQueryForUser(name, args, auth.userId, { canUseLibraries: libraries }),
			schema,
			request: req,
			userID: auth.userId,
		})
		return json(result)
	})
	// What a Zero client needs to connect that it cannot carry itself: the tables and relationships
	// as this deployment defines them, and which zero-cache serves it. For an agent's app (the tldraw
	// plugin for ChatGPT), which cannot depend on dotcom-shared: the schema is plain data, and read
	// from here it cannot drift from what the query and mutate endpoints run against. MCP tokens
	// only, since that is the only caller with nowhere else to get it.
	.get('/app/zero/schema', async (req, env) => {
		const auth = await getMcpTokenAuth(req, env)
		if (!auth.ok) {
			return Response.json({ error: 'Unauthorized' }, { status: 401 })
		}
		if (!env.ZERO_SERVER) {
			return Response.json({ error: 'Zero is not deployed here' }, { status: 503 })
		}
		return json({ cacheURL: env.ZERO_SERVER, schema })
	})
	.all('*', notFound)

// The MCP host (`mcp.tldraw.com`) serves MCP servers, one per path, and the landing page around them.
// A router of its own rather than routes on the main one, so no API route is reachable through the
// host and no server's path can collide with one.
const mcpHostRouter = createRouter<Environment>()
	.options(ROOT_MCP_SERVER_PATH, mcpCorsPreflight)
	.options(ROOT_MCP_SERVER_PROTECTED_RESOURCE_METADATA_PATH, mcpCorsPreflight)
	.all(ROOT_MCP_SERVER_PATH, async (req, env, ctx) => withMcpCors(await mcpServer(req, env, ctx)))
	.get(ROOT_MCP_SERVER_PROTECTED_RESOURCE_METADATA_PATH, (req, env) =>
		withMcpCors(getMcpProtectedResourceMetadata(req, env))
	)
	// Discovery paths the host doesn't serve keep this worker's JSON 404, whatever the site does with
	// an unknown path.
	.all('/.well-known/*', notFound)
	// Everything else is the landing page, a static-assets worker reached through the MCP_WEB service
	// binding, so the page shares the host without any route of its own. Read-only methods only;
	// unbound environments keep the 404.
	.all('*', (req, env) => {
		if (!env.MCP_WEB || (req.method !== 'GET' && req.method !== 'HEAD')) return notFound()
		return env.MCP_WEB.fetch(req)
	})

export default class Worker extends WorkerEntrypoint<Environment> {
	override async fetch(request: Request): Promise<Response> {
		const onMcpHost = isMcpHostRequest(request, this.env)
		// if we get a request that starts with /api/, strip it before handling.
		const url = new URL(request.url)
		const pathname = url.pathname.replace(/^\/api\//, '/')
		if (!onMcpHost && pathname !== url.pathname) {
			url.pathname = pathname
			request = new Request(url.toString(), request)
		}

		return await handleApiRequest({
			router: onMcpHost ? mcpHostRouter : router,
			request,
			env: this.env,
			ctx: this.ctx,
			after: (response, request) => {
				// getAll is a Cloudflare-specific method
				const setCookies = (
					response.headers as unknown as import('@cloudflare/workers-types').Headers
				).getAll('set-cookie')
				// Create a new Response with mutable headers before passing to corsify
				// to avoid "Can't modify immutable headers" error
				const mutableResponse = new Response(response.body, response)
				// unfortunately corsify mishandles the set-cookie header, so
				// we need to manually add it back in
				const result = corsify(mutableResponse, request)
				if ([...setCookies].length === 0) {
					return result
				}
				const newResponse = new Response(result.body, result)
				newResponse.headers.delete('set-cookie')
				// add cookies from original response
				for (const cookie of setCookies) {
					newResponse.headers.append('set-cookie', cookie)
				}
				return newResponse
			},
		}).catch((err) => {
			const sentry = createSentry(this.ctx, this.env, request)
			if (sentry) {
				// eslint-disable-next-line @typescript-eslint/no-deprecated
				sentry.captureException(err)
			} else {
				console.error(err)
			}
			throw err
		})
	}

	// RPC methods — only callable by workers with a service binding, not from the public internet.

	// Validates auth + file write access before the upload is written to R2.
	async validateUpload(
		fileId: string,
		authorizationHeader: string | null
	): Promise<{ ok: true; userId: string | null } | { ok: false; error: string }> {
		const db = createPostgresConnectionPool(this.env, 'sync-worker')
		try {
			let userId: string | null = null
			if (authorizationHeader) {
				const fakeReq = new Request('https://internal', {
					headers: { Authorization: authorizationHeader },
				}) as unknown as IRequest
				// A session token first, then an MCP access token: the same fallback the download and
				// the sync socket take, so an agent's user can add files to boards they can edit.
				const auth = await getAuth(fakeReq, this.env)
				if (auth) {
					userId = auth.userId
				} else {
					const mcp = await getMcpTokenAuth(fakeReq, this.env)
					userId = mcp.ok ? mcp.userId : null
				}
			}
			if (!(await hasWriteAccessToFile(db, fileId, userId))) {
				return { ok: false, error: 'Forbidden' }
			}
			return { ok: true, userId }
		} finally {
			await db.destroy()
		}
	}

	// Queues the DB association after a successful R2 upload.
	async confirmUpload(objectName: string, fileId: string, userId: string | null): Promise<void> {
		await this.env.QUEUE.send({ type: 'asset-upload', objectName, fileId, userId })
	}

	// Both branches of the queue loop swallow their errors so one bad message cannot abort the
	// batch, which left their failures with no record anywhere.
	// Both callers report immediately before settling the message, so a throw in here would skip
	// the retry() that follows and silently drop the message instead of redelivering it.
	private reportQueueFailure(message: Message<QueueMessage>, error: unknown) {
		try {
			const sentry = createSentry(this.ctx, this.env)
			if (!sentry) {
				console.error(`[queue] ${message.body.type} message failed`, error)
				return
			}
			// eslint-disable-next-line @typescript-eslint/no-deprecated
			sentry.withScope((scope) => {
				scope.setTag('queue_message_type', message.body.type)
				scope.setExtras({ messageId: message.id, attempts: message.attempts })
				// eslint-disable-next-line @typescript-eslint/no-deprecated
				sentry.captureException(error)
			})
		} catch (_e) {
			console.error(`[queue] ${message.body.type} message failed`, error)
		}
	}

	// asset-upload retries the same failing insert on every delivery, so reporting each one would
	// file the same issue eleven times for a single message. Wait for the last delivery, which is
	// the one that lands it in the dead letter queue.
	private reportQueueFailureOnFinalAttempt(message: Message<QueueMessage>, error: unknown) {
		if (message.attempts < QUEUE_FINAL_ATTEMPT) return
		this.reportQueueFailure(message, error)
	}

	override async queue(batch: MessageBatch<QueueMessage>): Promise<void> {
		// The pool is only needed for asset-upload messages, so create it lazily: OG image render
		// batches should not open database connections they never use.
		let db: ReturnType<typeof createPostgresConnectionPool> | undefined
		try {
			for (const message of batch.messages) {
				switch (message.body.type) {
					case 'og-image-render':
						try {
							await handleOgImageRenderMessage(
								this.env,
								message as Message<OgImageRenderQueueMessage>,
								this.ctx
							)
						} catch (e) {
							// handleOgImageRenderMessage settles the message itself; this guards the batch loop
							// against an unexpected throw escaping it, so one bad message can't abort processing
							// of the rest of the batch. Retry is a no-op if the handler already settled.
							//
							// Reported on every delivery rather than on the last one. The handler already
							// reports the render failures it catches, so anything reaching here escaped it
							// entirely — a bug in the handler, not a failing render. Those are rare, and an
							// escape that doesn't recur never reaches a final delivery anyway: the handler's
							// own budget acks the message at attempts >= OG_MAX_RENDER_ATTEMPTS.
							this.reportQueueFailure(message, e)
							message.retry()
						}
						break
					case 'asset-upload': {
						const { objectName, fileId, userId } = message.body
						try {
							db ??= createPostgresConnectionPool(this.env, 'sync-worker-queue')
							await db
								.insertInto('asset')
								.values({ objectName, fileId, userId })
								.onConflict((oc) => oc.column('objectName').doNothing())
								.execute()
							message.ack()
						} catch (e) {
							this.reportQueueFailureOnFinalAttempt(message, e)
							message.retry({
								delaySeconds: QUEUE_BASE_DELAY ** message.attempts,
							})
						}
						break
					}
					default:
						// One shared queue carries every message type, so a newly added type that nobody
						// handles here would otherwise fall through to whichever branch happens to be last
						// and be mis-parsed as that type. This makes it a compile error instead. At runtime
						// it only fires on deploy skew (a producer ahead of this consumer), where throwing
						// is what we want: the batch is redelivered once the new consumer is live.
						exhaustiveSwitchError(message.body, 'type')
				}
			}
		} finally {
			await db?.destroy()
		}
	}
}
