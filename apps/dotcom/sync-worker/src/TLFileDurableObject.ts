/// <reference no-default-lib="true"/>
/// <reference types="@cloudflare/workers-types" />

import { SupabaseClient } from '@supabase/supabase-js'
import {
	DB,
	FILE_PREFIX,
	LOCAL_FILE_PREFIX,
	PUBLISH_PREFIX,
	READ_ONLY_LEGACY_PREFIX,
	READ_ONLY_PREFIX,
	ROOM_OPEN_MODE,
	ROOM_PREFIX,
	ROOM_SIZE_LIMIT_MB,
	SNAPSHOT_PREFIX,
	TAB_FROZEN_CLOSE_CODE,
	TAB_RENDER_PARAM,
	TLCustomServerEvent,
	TabRenderReply,
	TabRenderRequest,
	TlaFile,
	WELCOME_CREATE_SOURCE,
	can,
	getBatchKeyMetaEntry,
	type McpAgentClient,
	type McpMentionableAgent,
	type PageSelector,
	type Role,
	type RoomOpenMode,
} from '@tldraw/dotcom-shared'
import { UnknownRecord } from '@tldraw/store'
import {
	DEFAULT_INITIAL_SNAPSHOT,
	DurableObjectSqliteSyncWrapper,
	RoomSnapshot,
	SQLiteSyncStorage,
	TLSocketRoom,
	TLSyncErrorCloseEventCode,
	TLSyncErrorCloseEventReason,
	TLSyncForwardDiff,
	TLSyncStorage,
	loadSnapshotIntoStorage,
	type PersistedRoomSnapshotForSupabase,
	type SessionStateSnapshot,
	type TLObjectStoreAccess,
} from '@tldraw/sync-core'
import {
	TLAsset,
	TLComment,
	TLCommentReaction,
	TLDOCUMENT_ID,
	TLDocument,
	TLRecord,
	defaultShapeSchemas,
	isCommentId,
	isCommentReactionId,
	isCommentThreadId,
} from '@tldraw/tlschema'
import {
	ExecutionQueue,
	assert,
	assertExists,
	exhaustiveSwitchError,
	objectMapEntries,
	retry,
	sleep,
} from '@tldraw/utils'
import { createSentry, isValidR2ObjectName } from '@tldraw/worker-shared'
import { DurableObject } from 'cloudflare:workers'
import { IRequest, Router, StatusError } from 'itty-router'
import { Kysely, PostgresDialect } from 'kysely'
import PQueue from 'p-queue'
import { collectAssetAssociationChanges } from './assetAssociation'
import { SessionMeta, authorizeFileRecord, getFileRoomAccess } from './authorizeFileRecord'
import {
	CommentLoadResult,
	findEmptiedCommentThreads,
	findOrphanedReactions,
	isCommentAuthorFkViolation,
	isCommentFileFkViolation,
	isCommentMentionFkViolation,
	isCommentReactionFkViolation,
	isCommentThreadFkViolation,
	isCommentThreadIdFkViolation,
	loadCommentDocuments,
	mergeCommentDocumentsIntoSnapshot,
	outboxEntriesToClear,
	planCommentDrain,
	planMentionReconciles,
	upsertCommentReactionRows,
	upsertCommentRows,
	upsertCommentThreadRows,
} from './commentRows'
import { MAX_VERIFY_KEYFRAME_BYTES, PERSIST_INTERVAL_MS } from './config'
import { fileSyncSchema } from './fileSchema'
import { Logger } from './Logger'
import { ensureMcpAgentTables, getOrCreateAgent } from './mcpAgentStorage'
import { planMcpComment, resolveCommentMentions } from './mcpCommentWrite'
import { createWebhookId, deliverWebhook, verifyWebhookEndpoint } from './mcpEventDelivery'
import {
	COMMENT_MENTION_EVENT_NAME,
	MAX_SUBSCRIPTIONS_PER_OWNER,
	McpEventSubscription,
	WebhookDeliveryError,
	claimCommentMentions,
	countSubscriptionsForOwner,
	deleteExpiredSubscriptions,
	deleteSubscription,
	ensureMcpEventTables,
	getDisplayLabels,
	getSubscription,
	insertSubscription,
	listSubscriptions,
	recordDeliveryOutcome,
	refreshSubscription,
	subscriptionMentionId,
} from './mcpEventSubscriptions'
import { StoredImage, planMcpImage } from './mcpImage'
import { PageEdit, PageEditOutcome, planMcpPageEdit } from './mcpPages'
import { TLPostgresPool, getPostgresConnection } from './postgres'
import { pruneUnusedAssetsForTldr } from './pruneUnusedAssets'
import {
	deleteAllObjectsWithPrefix,
	getR2KeyForRoom,
	isTransientConnectionError,
	R2ReadScheduler,
} from './r2'
import {
	BootStage,
	clearSupersededSessionSnapshots,
	FileEffectStallError,
	RoomNotFoundError,
	SourcePersistTimeoutError,
	settleWithin,
	shouldSkipMissingRoomEffect,
} from './roomEffectHelpers'
import {
	AddImageRefusal,
	PageEditRefusal,
	CommentTarget,
	BoardOutline,
	CommentWriteRefusal,
	commentBodyToPlainText,
	getBoardOutline,
	getBoardUsers,
} from './routes/tla/boardTools'
import { getPublishedRoomSnapshot } from './routes/tla/getPublishedFile'
import { deleteBoardThumbnails, enqueueOgImageRender } from './routes/tla/ogImageQueue'
import {
	generateSnapshotChunks,
	getSnapshotFingerprint,
	getSnapshotMetadata,
	isSameFingerprint,
	resolvePersistedFingerprint,
	SnapshotFingerprint,
} from './snapshotUtils'
import {
	TAB_RENDER_ROOM_TIMEOUT_MS,
	BATCH_CLAIM_PREFIX,
	BatchClaim,
	TabRenderBroker,
	TabRenderResponse,
	TabRenderSocket,
	TabRenderStats,
	ClaimedBatchPlan,
	batchClaimAfter,
	batchClaimStorageKey,
	isExpiredBatchClaim,
	keepDeliverableTabRenderSessions,
	planClaimedBatch,
	pickTabRenderSessions,
	pickTabRenderTargets,
} from './tabRenderBroker'
import { Analytics, DBLoadResult, Environment, TLServerEvent } from './types'
import { EventData, writeDataPoint } from './utils/analytics'
import { arrayBufferToBase64 } from './utils/base64'
import {
	ConnectEchoBase,
	ConnectMarks,
	buildConnectEcho,
	connectStart,
	markRoute,
} from './utils/connectMarks'
import { parseTraceColo, readEdgeColo, readReceivedAt } from './utils/connectRouting'
import { createSupabaseClient } from './utils/createSupabaseClient'
import { getRoomDurableObject } from './utils/durableObjects'
import {
	evaluateFlagForUser,
	getFeatureFlagValue,
	isFeatureFlagEnabledForUser,
} from './utils/featureFlags'
import { LOAD_ID_PARAM, parseLoadId } from './utils/loadId'
import { OgRenderDebouncer } from './utils/ogRenderDebounce'
import { isRateLimited } from './utils/rateLimit'
import { getSlug } from './utils/roomOpenMode'
import { throttle } from './utils/throttle'
import {
	getAuth,
	getMcpTokenAuth,
	MCP_SOCKET_SUBPROTOCOL,
	requireAdminAccess,
	type McpTokenOptions,
} from './utils/tla/getAuth'
import { getLegacyRoomData } from './utils/tla/getLegacyRoomData'
import { getFileRecordWithRole, getRole } from './utils/tla/getRole'
import { isTestFile } from './utils/tla/isTestFile'
import { requireHistoryAccess } from './utils/tla/requireHistoryAccess'
import { ChainState, isChainHead, PendingDelta } from './versionChain'
import {
	deleteAllVersions,
	loadChainIndexForVersion,
	openWholeVersionStream,
	reconstructVersion,
} from './versionChainRead'
import {
	readOpenSegment,
	VERSION_CHAIN_R2_RETRY,
	writeVersionChainEntry,
} from './versionChainWrite'
import { chainHeadHash } from './versionDelta'
import { resolveWelcomeSnapshot } from './welcome/resolveWelcomeSnapshot'

const MAX_CONNECTIONS = 50

// How long a frozen tab still explains a missing one. A tab that stays frozen this long has likely
// been closed or discarded, and "ask the user to open the board" is the better advice by then.
const TAB_SUSPENDED_MEMORY_MS = 24 * 60 * 60 * 1000

// Cloudflare allows at most six simultaneous open connections. We funnel every R2 operation the
// durable object makes — asset copies during association passes AND snapshot uploads during
// persistence — through a single queue so they can never collectively exceed that budget. An
// asset copy holds two connections (the R2 get body streaming into the put); a snapshot upload
// holds ~one at a time (multipart parts are uploaded sequentially). With two operations in flight
// the worst case is two copies = four connections, leaving two free for Postgres
// queries. Without a shared budget the upload and a concurrent association pass contend for the
// same connections, which surfaces as "Network connection lost" during multipart uploads.
// https://developers.cloudflare.com/workers/platform/limits/#simultaneous-open-connections
const MAX_CONCURRENT_R2_OPERATIONS = 2

// The shared R2 queue normally sits near empty (two operations in flight, nothing waiting). We only
// emit a depth metric once it backs up past this many operations, to keep the common case out of
// analytics — Grafana can then graph how deep the queue gets, in total and broken down by operation
// type.
const R2_QUEUE_DEPTH_METRIC_THRESHOLD = 30
// If the queue ever backs up this far, operations are arriving far faster than the two-at-a-time
// budget can drain them and a pass is likely to outlast the durable object. Surface it to Sentry
// (once per sustained spike) so it can alert.
const R2_QUEUE_DEPTH_ALERT_THRESHOLD = 100

// The kinds of R2 operation that share the connection budget, used to break queue depth down per
// type in metrics.
type R2OperationType =
	| 'asset_copy'
	| 'snapshot_upload'
	| 'version_chain_write'
	| 'version_chain_read'
	| 'version_chain_verify'
	| 'version_chain_delete'

// Where the chain state lives in durable object storage; see getVersionChain.
const VERSION_CHAIN_STORAGE_KEY = 'versionChain'

// increment this any time you make a change to this type
const CURRENT_DOCUMENT_INFO_VERSION = 3
interface DocumentInfo {
	version: number
	slug: string
	isApp: boolean
	deleted: boolean
}

// Marks "query ran, row absent" inside getAppFileRecord's retry so it can be told apart
// from infra failures, which must throw rather than masquerade as a missing file.
class FileRecordNotFoundError extends Error {
	constructor() {
		super('File not found')
		this.name = 'FileRecordNotFoundError'
	}
}

interface SocketAttachment {
	sessionId: string
	meta: SessionMeta
	isReadonly: boolean
	// optional: attachments serialized before the object-store lane existed lack this field
	objectAccess?: TLObjectStoreAccess
	// The client bundle's monotonic build timestamp (epoch ms), from the `?v=` connect param.
	// Absent for bundles that predate the param, or when the param didn't validate.
	clientBuildTimestamp?: string
	// When a client that can answer `mcp_tab_render` jobs connected, which is what its liveness reads
	// as until its first ping. Absent for every other socket.
	tabRenderConnectedAt?: number
	snapshot: SessionStateSnapshot | null
}

/** The user behind an MCP access token, in the shape the file checks already take. */
async function getMcpTokenUser(
	req: IRequest,
	env: Environment,
	options?: McpTokenOptions
): Promise<{ userId: string } | null> {
	const result = await getMcpTokenAuth(req, env, options)
	return result.ok ? { userId: result.userId } : null
}

async function canAccessTestProductionFile(
	env: Environment,
	auth: { userId: string } | null
): Promise<boolean> {
	try {
		await requireAdminAccess(env, auth)
		return true
	} catch (_e) {
		return false
	}
}

const MB = 1024 * 1024

// Record types served through the room's object-store lane rather than the document lane.
// Object-lane records sync over the same socket but are gated per session by `objectAccess`
// (instead of `isReadonly`), are excluded from `.tldr` downloads, and are persisted in Postgres
// rather than the R2 document blob. Every entry must have an `authorizeFileRecord` authorizer —
// that's where per-tier write policy lives (the `satisfies` enforces it).
const OBJECT_TYPES = [
	'comment-thread',
	'comment',
	'comment-reaction',
] as const satisfies readonly (keyof typeof authorizeFileRecord)[]

// The comment outbox (see drainCommentOutbox) only understands comment record ids; keep this
// separate from OBJECT_TYPES so a future object-lane type doesn't get enqueued there.
function isCommentRecordId(id: string) {
	return isCommentId(id) || isCommentThreadId(id) || isCommentReactionId(id)
}

export class TLFileDurableObject extends DurableObject {
	// A unique identifier for this instance of the Durable Object
	id: DurableObjectId

	private _storage: Promise<TLSyncStorage<TLRecord>> | null = null

	private async loadStorage(slug: string): Promise<TLSyncStorage<TLRecord>> {
		const sql = new DurableObjectSqliteSyncWrapper(this.ctx.storage)

		// If SQLite has been initialized, use it directly
		if (SQLiteSyncStorage.hasBeenInitialized(sql)) {
			return new SQLiteSyncStorage<TLRecord>({ sql, objectTypes: OBJECT_TYPES })
		}

		// SQLite not initialized yet, load from R2 and initialize. The loaded snapshot has the
		// Postgres comment rows merged in; the storage routes those records into its objects
		// partition.
		const result = await this.loadFromDatabase(slug)
		// Decoding a large board into SQLite is sync CPU; without this it runs under whichever
		// network stage loadFromDatabase last set.
		this.setBootStage('storage-load:sqlite-init')
		const storage = new SQLiteSyncStorage<TLRecord>({
			sql,
			snapshot: result.snapshot,
			objectTypes: OBJECT_TYPES,
		})
		// We should not await on setRoomStorageUsedPercentage because it calls
		// getStorage under the hood which will only resolve once this function has returned.
		this.setRoomStorageUsedPercentage(result.roomSizeMB)
		return storage
	}

	private getStorage(): Promise<TLSyncStorage<TLRecord>> {
		if (!this._documentInfo) {
			throw new Error('documentInfo must be present when accessing room')
		}
		if (!this._storage) {
			this.setBootStage('storage-load:sqlite-init')
			const promise = retry(() => this.loadStorage(this.documentInfo.slug), {
				// Allow RoomNotFoundError to bubble up since it means the room doesn't exist
				// and there's no point in retrying.
				matchError: (error) => !(error instanceof RoomNotFoundError),
			})
				.then(async (storage) => {
					storage.onChange(() => {
						this.triggerPersist()
					})
					storage.transaction((txn) => {
						fileSyncSchema.migrateStorage(txn)
					})
					// The next persist diffs against this rather than cutting a keyframe every time the
					// durable object wakes. It is usually what R2 holds, but not always: a previous
					// incarnation can die with edits SQLite has and R2 does not. That is safe because the
					// seed is never trusted as the chain head — decideVersionWrite checks it against the
					// head the chain recorded and cuts a keyframe when they differ.
					this._lastPersistedSnapshot = storage.getSnapshot?.() ?? null
					// Drain any outbox entries stranded by a previous incarnation (e.g. a Postgres
					// blip during the last-out drain). Retries are otherwise onChange-driven
					// (triggerPersist), so a reopened room where users only view would never drain.
					// Deferred to a microtask because drainCommentOutbox's queued task awaits
					// getStorage() — i.e. the very promise this callback resolves. Even a
					// synchronous call here wouldn't deadlock (ExecutionQueue starts an idle
					// queue's task synchronously, but the task only suspends on the
					// already-assigned `_storage` promise — awaiting never blocks); kicking after
					// this callback returns just keeps the non-reentrancy obvious. An empty
					// outbox no-ops after a couple of synchronous SQL statements, so the cost per
					// room start is trivial.
					queueMicrotask(() => void this.drainCommentOutbox())
					// Clear here, not only when the room settles: storage-only callers (restore,
					// .tldr download) never boot the room and would leave a stale stage behind.
					this.setBootStage(null)
					return storage
				})
				.catch((error) => {
					// RoomNotFoundError is an expected outcome (missing room), not an infra failure;
					// callers decide how to surface it, so don't Sentry-report it here.
					if (!(error instanceof RoomNotFoundError)) this.reportError(error)
					// Never cache a rejection: the condition may heal, and a cached rejection
					// makes every later retry fail instantly.
					if (this._storage === promise) this._storage = null
					this.setBootStage(null)
					throw error
				})
			this._storage = promise
		}
		return this._storage
	}

	_room: Promise<TLSocketRoom<TLRecord, SessionMeta>> | null = null

	// Which boot phase a pending _storage/_room promise last reached, and when it was entered.
	// Pending promises are cached, so when a boot wedges every caller awaits the same stuck
	// await — this names it and its age (see FileEffectStallError and __admin__getDocumentInfo).
	_bootStage: { stage: BootStage; startedAt: number } | null = null

	private setBootStage(stage: BootStage | null) {
		this._bootStage = stage === null ? null : { stage, startedAt: Date.now() }
	}

	sentry: ReturnType<typeof createSentry> | null = null

	private recordVetoWarningScheduled = false
	private recordVetoCounts?: Map<string, number>

	private observeRecordAuthorizers(
		authorizers: typeof authorizeFileRecord
	): typeof authorizeFileRecord {
		return Object.fromEntries(
			objectMapEntries(authorizers).map(([typeName, authorize]) => {
				if (!authorize) return [typeName, undefined]
				return [
					typeName,
					(args: Parameters<typeof authorize>[0]) => {
						const result = authorize(args as never)
						if (result === null) {
							try {
								this.recordVeto(typeName, args.type, args.type === 'delete' ? args.prev : args.next)
							} catch {
								// Failed telemetry must never change authorization.
							}
						}
						return result
					},
				]
			})
		) as typeof authorizeFileRecord
	}

	getRoom() {
		if (!this._documentInfo) {
			throw new Error('documentInfo must be present when accessing room')
		}
		if (!this._room) {
			const promise = this.getStorage()
				.then(async (storage) => {
					this.setBootStage('room-create')
					const room = new TLSocketRoom<TLRecord, SessionMeta>({
						storage,
						schema: fileSyncSchema,
						objectTypes: OBJECT_TYPES,
						clientTimeout: Infinity,
						log: {
							warn: (...args) => this.log.debug('sync warn', ...args),
							error: (...args) => {
								this.reportError(args.find((a) => a instanceof Error) ?? new Error(args.join(' ')))
							},
						},
						onSessionSnapshot: (sessionId, snapshot) => {
							const ws = this.sessionIdToWs.get(sessionId)
							if (!ws) return
							const attachment = this.getSocketAttachment(ws)
							if (!attachment) return
							ws.serializeAttachment({ ...attachment, snapshot })
						},
						onSessionRemoved: async (room, args) => {
							this._pendingFirstLoadEchoes.delete(args.sessionId)
							this.logEvent({
								type: 'client',
								name: 'leave',
								instanceId: args.sessionId,
							})

							if (args.numSessionsRemaining > 0) return
							if (!this._room) return
							this.logEvent({
								type: 'client',
								name: 'last_out',
								instanceId: args.sessionId,
							})
							try {
								await this.persistToDatabase()
							} catch {
								// already logged
							}
							// make sure nobody joined the room while we were persisting
							if (room.getNumActiveSessions() > 0) return
							this._room = null
							this.dropBootTimings()
							room.close()
							this.logEvent({ type: 'room', name: 'room_empty' })
							await this._pool?.end()
							this._pool = null
							this._db = null
						},
						// Split from `handshake` so client main-thread time before the connect is not
						// read as server time.
						onAfterReceiveMessage: ({ sessionId, message }) => {
							if (message.type !== 'connect') return
							this._pendingFirstLoadEchoes.get(sessionId)?.marks.mark('client_connect')
						},
						onBeforeSendMessage: ({ sessionId, message, stringified }) => {
							this.logEvent({
								type: 'send_message',
								messageType: message.type,
								messageLength: stringified.length,
							})
							if (message.type === 'connect') {
								const pending = this._pendingFirstLoadEchoes.get(sessionId)
								if (pending) {
									this._pendingFirstLoadEchoes.delete(sessionId)
									pending.marks.mark('handshake')
									const echo = buildConnectEcho(
										{ ...pending.base, do_colo: this._doColo },
										pending.marks,
										stringified.length
									)
									// Deferred: this hook runs before the connect response goes out, and sending
									// here would put the echo ahead of it on the wire.
									setTimeout(() => room.sendCustomMessage(sessionId, echo), 0)
								}
							}
						},
						// Record object-lane (comment) changes in the durable outbox as soon as they
						// commit and push them to Postgres (not on the throttled R2 persist) so Zero
						// replicates them to the app-level view quickly.
						onCommittedChanges: ({ diff }) => {
							this.enqueueCommentChanges(diff)
						},
						// Guard attribution with the session's authenticated identity so a client can't
						// post or edit in someone else's name.
						authorizeRecord: this.observeRecordAuthorizers(authorizeFileRecord),
					})

					// Sessions that survived hibernation. Collected before the event so room_start can
					// carry the count, and resumed after it so a resume that throws still leaves the
					// boot counted — those are the boots the count exists to find.
					const resumes: {
						sessionId: string
						socket: WebSocket
						snapshot: SessionStateSnapshot
						meta: SessionMeta
					}[] = []
					for (const ws of this.state.getWebSockets()) {
						const attachment = ws.deserializeAttachment() as SocketAttachment | null
						if (!attachment?.sessionId) continue
						if (attachment.snapshot) {
							resumes.push({
								sessionId: attachment.sessionId,
								socket: ws,
								snapshot: attachment.snapshot,
								meta: attachment.meta,
							})
						}
					}

					this.logEvent({ type: 'room', name: 'room_start', resumedSockets: resumes.length })

					for (const resume of resumes) {
						room.handleSocketResume(resume)
						this.sessionIdToWs.set(resume.sessionId, resume.socket)
					}
					// Also associate file assets after we load the room
					setTimeout(this.maybeAssociateFileAssets.bind(this), PERSIST_INTERVAL_MS)
					this.setBootStage(null)
					return room
				})
				.catch((error) => {
					// Never cache a rejection: the condition may heal, and a cached rejection
					// makes every later retry fail instantly.
					if (this._room === promise) {
						this._room = null
						this.dropBootTimings()
					}
					this.setBootStage(null)
					throw error
				})
			this._room = promise
		}
		return this._room
	}

	// For storage
	storage: DurableObjectStorage

	// For persistence
	private _supabaseClient: SupabaseClient | undefined

	// For analytics
	measure: Analytics | undefined
	readonly supabaseTable: string
	readonly r2: {
		readonly rooms: R2Bucket
		readonly versionChain: R2Bucket
	}

	_documentInfo: DocumentInfo | null = null

	_db: Kysely<DB> | null = null
	_pool: TLPostgresPool | null = null
	private readonly log: Logger
	/** Map sessionId → ws so onSessionSnapshot can serialize to the right socket. */
	private readonly sessionIdToWs = new Map<string, WebSocket>()

	/**
	 * Only legacy (non-app) rooms ever read from supabase, so don't construct the client until one
	 * asks for it — most DOs never will.
	 */
	// eslint-disable-next-line tldraw/no-setter-getter
	get supabaseClient() {
		if (!this._supabaseClient) {
			this._supabaseClient = createSupabaseClient(this.env)
		}
		return this._supabaseClient
	}

	// eslint-disable-next-line tldraw/no-setter-getter
	get db() {
		if (!this._db) {
			this._pool = new TLPostgresPool(this.env, this.log)
			this._db = new Kysely<DB>({
				dialect: new PostgresDialect({ pool: this._pool }),
				log: ['error'],
			})
		}
		return this._db
	}

	constructor(
		private state: DurableObjectState,
		override env: Environment
	) {
		super(state, env)
		this.id = state.id
		this.storage = state.storage
		this.measure = env.MEASURE
		this.sentry = createSentry(this.state, this.env)
		this.log = new Logger(env, 'TLDrawDurableObject', this.sentry)

		this.supabaseTable = env.TLDRAW_ENV === 'production' ? 'drawings' : 'drawings_staging'
		this.r2 = {
			rooms: env.ROOMS,
			versionChain: env.ROOMS_HISTORY,
		}

		// Respond to ping at the platform layer so the DO can hibernate
		this.state.setWebSocketAutoResponse(
			new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}')
		)

		// Nothing awaits this, so a storage failure here rejects into the void and takes the object
		// down with it — the one path that only runs on a cold start, and so never ran at all while
		// the file DO couldn't hibernate. Rethrown after reporting: the object genuinely cannot
		// continue without documentInfo, and resetting it is the runtime's correct response.
		state.blockConcurrencyWhile(async () => {
			try {
				const existingDocumentInfo = (await this.storage.get('documentInfo')) as DocumentInfo | null
				if (existingDocumentInfo?.version !== CURRENT_DOCUMENT_INFO_VERSION) {
					this._documentInfo = null
				} else {
					this._documentInfo = existingDocumentInfo
				}
			} catch (e) {
				this.reportError(e, { source: 'blockConcurrencyWhile' })
				throw e
			}
		})
	}

	readonly router = Router()
		.get(
			`/${ROOM_PREFIX}/:roomId`,
			(req) => this.extractDocumentInfoFromRequest(req, ROOM_OPEN_MODE.READ_WRITE),
			(req) => this.onRequest(req, ROOM_OPEN_MODE.READ_WRITE)
		)
		.get(
			`/${READ_ONLY_LEGACY_PREFIX}/:roomId`,
			(req) => this.extractDocumentInfoFromRequest(req, ROOM_OPEN_MODE.READ_ONLY_LEGACY),
			(req) => this.onRequest(req, ROOM_OPEN_MODE.READ_ONLY_LEGACY)
		)
		.get(
			`/${READ_ONLY_PREFIX}/:roomId`,
			(req) => this.extractDocumentInfoFromRequest(req, ROOM_OPEN_MODE.READ_ONLY),
			(req) => this.onRequest(req, ROOM_OPEN_MODE.READ_ONLY)
		)
		.get(
			`/app/file/:roomId`,
			(req) => this.extractDocumentInfoFromRequest(req, ROOM_OPEN_MODE.READ_WRITE),
			(req) => this.onRequest(req, ROOM_OPEN_MODE.READ_WRITE)
		)
		.get(
			`/app/file/:roomId/download`,
			(req) => this.extractDocumentInfoFromRequest(req, ROOM_OPEN_MODE.READ_WRITE),
			(req) => this.onDownloadTldr(req)
		)
		.post(
			`/${ROOM_PREFIX}/:roomId/restore`,
			(req) => this.extractDocumentInfoFromRequest(req, ROOM_OPEN_MODE.READ_WRITE),
			(req) => this.onRestore(req)
		)
		.post(
			`/app/file/:roomId/restore`,
			(req) => this.extractDocumentInfoFromRequest(req, ROOM_OPEN_MODE.READ_WRITE),
			(req) => this.onRestore(req)
		)
		.all('*', () => new Response('Not found', { status: 404 }))

	// eslint-disable-next-line tldraw/no-setter-getter
	get documentInfo() {
		return assertExists(this._documentInfo, 'documentInfo must be present')
	}
	setDocumentInfo(info: Omit<DocumentInfo, 'version'>) {
		this._documentInfo = { version: CURRENT_DOCUMENT_INFO_VERSION, ...info }
		this.storage.put('documentInfo', this._documentInfo)
	}
	async extractDocumentInfoFromRequest(req: IRequest, roomOpenMode: RoomOpenMode) {
		const slug = assertExists(
			await getSlug(this.env, req.params.roomId, roomOpenMode),
			'roomId must be present'
		)
		const isApp = new URL(req.url).pathname.startsWith('/app/')

		if (this._documentInfo) {
			assert(this._documentInfo.slug === slug, 'slug must match')
		} else {
			this.setDocumentInfo({ slug, isApp, deleted: false })
		}
	}

	// Handle a request to the Durable Object.
	override async fetch(req: IRequest) {
		const sentry = createSentry(this.state, this.env, req)

		try {
			return await this.router.fetch(req)
		} catch (err) {
			// Auth failures (e.g. a non-editor hitting restore) are expected denials, not
			// server errors: return their real status instead of a 500 + Sentry noise.
			if (err instanceof StatusError) {
				return new Response(err.message, { status: err.status })
			}
			console.error(err)
			// eslint-disable-next-line @typescript-eslint/no-deprecated
			sentry?.captureException(err)
			return new Response('Something went wrong', {
				status: 500,
				statusText: 'Internal Server Error',
			})
		}
	}

	// --- WebSocket hibernation API handlers ---

	private getSocketAttachment(ws: WebSocket): SocketAttachment | null {
		return ws.deserializeAttachment() as SocketAttachment | null
	}

	// The runtime discards whatever these handlers reject with, so anything that escapes them is
	// invisible: getRoom() in particular can fail while loading the room from storage, which breaks
	// the main sync path. Catch and report instead.
	override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
		try {
			const attachment = this.getSocketAttachment(ws)
			if (!attachment?.sessionId) return
			if (!this._documentInfo) return

			const room = await this.getRoom()
			room.handleSocketMessage(attachment.sessionId, message, ws)
		} catch (e) {
			if (e instanceof RoomNotFoundError) {
				// Post-hibernation resume raced a deleted room; there's no room left to message.
				ws.close(TLSyncErrorCloseEventCode, TLSyncErrorCloseEventReason.NOT_FOUND)
				return
			}
			// Report before closing, so a throw from close() can't cost us the Sentry event.
			this.reportError(e, { source: 'webSocketMessage' })
			// The message is lost either way, so the socket has to go: leaving it up would let the
			// client carry on believing it is synced while its local state silently diverges. Closed
			// without a code, though — TLSyncErrorCloseEventCode is fatal on the client, which tears
			// the sync client down into an error state only a reload clears. What lands here is
			// transient (a getRoom() that failed resuming from hibernation), so a codeless close
			// reads as 'offline' and the reconnect manager reconnects and resyncs from scratch.
			ws.close()
		}
	}

	override async webSocketClose(ws: WebSocket, code: number) {
		if (code === TAB_FROZEN_CLOSE_CODE) {
			const attachment = this.getSocketAttachment(ws)
			if (attachment?.tabRenderConnectedAt && attachment.meta.userId) {
				this.suspendedTabRenders.set(attachment.meta.userId, Date.now())
			}
		}
		await this.handleWebSocketEnd(ws, 'handleSocketClose')
	}

	override async webSocketError(ws: WebSocket, error: unknown) {
		// The socket failed rather than closing cleanly. That error was previously dropped on the
		// floor, so a client whose connection kept breaking left no trace here at all.
		this.reportError(error, { source: 'webSocketError' })
		await this.handleWebSocketEnd(ws, 'handleSocketError')
	}

	private async handleWebSocketEnd(
		ws: WebSocket,
		method: 'handleSocketClose' | 'handleSocketError'
	) {
		try {
			const attachment = this.getSocketAttachment(ws)
			if (!attachment?.sessionId) return

			// a reconnect under the same session id may already have replaced this socket's mapping
			if (this.sessionIdToWs.get(attachment.sessionId) === ws) {
				this.sessionIdToWs.delete(attachment.sessionId)
			}
			if (!this._documentInfo) return
			// A deleted room has nothing left to broadcast, and booting one here would resume the
			// just-closed sessions onto storage the delete is wiping.
			if (this._documentInfo.deleted) return

			const room = await this.getRoom()

			// If the DO was hibernating, this session was never re-added to the room.
			// Resume it briefly so the room can broadcast presence removal to other clients.
			// Re-read after the await: a same-id reconnect during boot clears this socket's snapshot,
			// and resuming from the stale copy would hand the new session to this closing socket.
			const latest = this.getSocketAttachment(ws)
			if (latest?.snapshot && !room.getSessionSnapshot(attachment.sessionId)) {
				room.handleSocketResume({
					sessionId: attachment.sessionId,
					socket: ws,
					snapshot: latest.snapshot,
					meta: latest.meta,
				})
			}

			room[method](attachment.sessionId, ws)
		} catch (e) {
			if (e instanceof RoomNotFoundError) {
				// The socket is already closing/closed; nothing left to clean up on the room side.
				console.error('handleWebSocketEnd: room not found, skipping', e)
				return
			}
			// Both callers await this, so a failure here would otherwise reject their handler and
			// vanish. Reported rather than rethrown: the socket is already gone either way, and the
			// only thing lost is presence cleanup for other clients in the room.
			this.reportError(e, { source: method })
		}
	}

	// The snapshot the last persist wrote, so the next one can diff against it. Seeded on wake from
	// the document just loaded so a cold start does not cut a keyframe; see getStorage for why that
	// seed may be ahead of R2 and why that is safe.
	_lastPersistedSnapshot: RoomSnapshot | null = null
	// `chainHeadHash(_lastPersistedSnapshot)`, kept from the write that produced it so the next
	// persist does not hash the whole board again just to check the diff base. Null when unknown
	// (the wake seed); the write computes it once and then it is known.
	_lastPersistedHeadHash: string | null = null
	_versionChain: ChainState | null = null
	_versionChainLoaded = false
	// The open segment's deltas. Null means "not known here yet" — after an eviction they are
	// refetched from the segment object in R2, which is the durable copy.
	_pendingDeltas: PendingDelta[] | null = null

	private async getVersionChain(): Promise<ChainState | null> {
		if (!this._versionChainLoaded) {
			this._versionChain =
				((await this.storage.get(VERSION_CHAIN_STORAGE_KEY)) as ChainState | null) ?? null
			this._versionChainLoaded = true
		}
		return this._versionChain
	}

	private async getPendingDeltas(chain: ChainState | null): Promise<PendingDelta[] | null> {
		if (!chain?.openSegment) return []
		if (this._pendingDeltas) return this._pendingDeltas
		// Cold start. Appending means rewriting the whole segment, so the deltas already in it have
		// to come back — reading the object is cheaper and simpler than keeping a second copy of
		// them in durable object storage, and it cannot drift from what R2 actually holds.
		// Null, not []: an open segment that vanished or cannot be decoded is a broken chain, and
		// rewriting it from an empty buffer would silently erase the deltas its metadata still
		// promises. The caller starts a fresh chain on null.
		const segmentKey = chain.openSegment.key
		const deltas = await retry(
			() =>
				this.addR2Operation('version_chain_write', () =>
					readOpenSegment(this.r2.versionChain, segmentKey)
				),
			VERSION_CHAIN_R2_RETRY
		)
		if (deltas) this._pendingDeltas = deltas
		return deltas
	}

	_isRestoring = false
	async onRestore(req: IRequest) {
		this._isRestoring = true
		try {
			const roomId = this.documentInfo.slug
			await requireHistoryAccess(req, this.env, roomId, this.documentInfo.isApp)
			const roomKey = getR2KeyForRoom({ slug: roomId, isApp: this.documentInfo.isApp })
			const timestamp = ((await req.json()) as any).timestamp
			if (!timestamp) {
				return new Response('Missing timestamp', { status: 400 })
			}
			// Keyframes are read as text once — the same cost as the handler this replaces — and
			// only a delta replay materializes a snapshot, which is then reused below rather than
			// re-parsed. Parsing, re-serializing and parsing again a large board is what pushes a
			// 128MB isolate over.
			let dataText: string
			let restored: RoomSnapshot | undefined
			// Each read is its own queued operation rather than the whole restore holding one
			// slot — a slot is sized for an asset copy's two connections, and reconstruction
			// fans out to the keyframe plus every segment (see _verifyRetiredChain). Every read
			// is one idempotent get or list, so each retries transient errors on its own.
			const schedule: R2ReadScheduler = (read) =>
				retry(() => this.addR2Operation('version_chain_read', read), VERSION_CHAIN_R2_RETRY)
			const { entries: index } = await loadChainIndexForVersion(
				this.r2.versionChain,
				roomKey,
				timestamp,
				schedule
			)
			const whole = await openWholeVersionStream({
				chainBucket: this.r2.versionChain,
				timestamp,
				index,
				schedule,
			})
			if (whole) {
				dataText = await new Response(whole).text()
			} else {
				const reconstruction = await reconstructVersion({
					chainBucket: this.r2.versionChain,
					roomKey,
					timestamp,
					index,
					schedule,
				})
				if (!reconstruction) {
					return new Response('Version not found', { status: 400 })
				}
				restored = reconstruction.snapshot
				dataText = JSON.stringify(restored)
			}

			// The put deliberately carries no version metadata, so null ("looked up, no usable
			// stamp") is the truth about R2 and the next persist re-uploads and re-stamps.
			// Queued on executionQueue because a persist runs as one task there: an in-flight one,
			// suspended mid-upload or at its version lookup, would otherwise resume after these
			// lines and clobber both the null and the restored object.
			await this.executionQueue.push(async () => {
				await this.r2.rooms.put(roomKey, dataText)
				this._lastPersistedFingerprint = null
				// The chain head no longer matches the rooms object. The fingerprint check would
				// catch the stale chain on the next persist anyway; clearing here makes the next
				// version an intentional keyframe rather than a recovered mistake.
				this._lastPersistedSnapshot = null
				this._lastPersistedHeadHash = null
				this._versionChain = null
				this._versionChainLoaded = true
				this._pendingDeltas = null
				await this.storage.delete(VERSION_CHAIN_STORAGE_KEY)
			})

			// Version snapshots only contain the drawing data. Restoring drops the file's comments
			// (product decision): loading the bare snapshot wipes the object lane, and the Postgres
			// rows are deleted explicitly since storage transactions don't fire onCommittedChanges.
			// The cleanup runs through _objectPushQueue so it serializes after any in-flight outbox
			// drain, and pre-restore outbox entries are cleared so a pending drain can't resurrect
			// deleted rows.
			//
			// Two invariants make this safe against comments committed concurrently with the
			// restore:
			// (a) The lane wipe, the outbox high-water-mark capture, and the queue push below run
			//     in one synchronous block with NO awaits in between. Storage change notifications
			//     fire on a microtask, so a comment committed after the wipe enqueues its outbox
			//     entry (seq > maxSeq) and its drain task strictly after ours (queue is FIFO).
			//     Drains are bounded to the outbox high-water mark captured when they are
			//     scheduled (see drainCommentOutbox), so no drain queued before ours can touch
			//     that entry: it survives our scoped clear and its own later drain pushes it to
			//     Postgres.
			// (b) The queue's FIFO order means the cleanup task below runs BEFORE any post-wipe
			//     comment's drain task, so the fileId-wide Postgres deletes can only remove
			//     pre-restore rows — never rows a post-wipe drain already wrote. The post-wipe
			//     entry (seq > maxSeq) survives the scoped outbox clear, and its own drain
			//     re-upserts the row to Postgres AFTER the cleanup.
			//
			// Inside the task, the Postgres deletes run BEFORE the outbox clear: if a delete
			// throws, any pre-restore outbox entries survive, so subsequent drains retry the
			// per-id deletes (the records are lane-absent after the wipe, taking the delete
			// path). But a quiescent room has an empty outbox — no per-id retries at all — so
			// the only guaranteed retry vehicle is this handler's 500 telling the caller to
			// retry the whole restore. Clearing the outbox first would destroy even the per-id
			// retries and let the dropped comments resurrect on the next fresh-SQLite load.
			// follow-up: a durable wipe-marker recorded alongside the outbox would let the DO
			// itself retry the fileId-wide delete, closing the dependence on caller retries.
			const snapshot = restored ?? (JSON.parse(dataText) as RoomSnapshot)

			const storage = await this.getStorage()
			storage.transaction((txn) => {
				loadSnapshotIntoStorage(txn, fileSyncSchema, snapshot)
			})
			this.ensureCommentOutbox()
			const maxSeq = Number(
				this.ctx.storage.sql
					.exec('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM comment_outbox')
					.toArray()[0].maxSeq
			)
			const cleanup = this._objectPushQueue.push(async () => {
				// comment.threadId is NOT NULL with an ON DELETE CASCADE FK, so deleting the
				// file's threads provably deletes all its comments too
				await this.db.deleteFrom('comment_thread').where('fileId', '=', roomId).execute()
				this.ctx.storage.sql.exec('DELETE FROM comment_outbox WHERE seq <= ?', maxSeq)
			})
			await cleanup

			this.maybeAssociateFileAssets()

			return new Response()
		} finally {
			this._isRestoring = false
		}
	}

	// this might return null if the file doesn't exist yet in the backend, or if it was deleted
	_fileRecordCache: TlaFile | null = null
	async getAppFileRecord(loadIdBlobs?: string[]): Promise<TlaFile | null> {
		return (await this.getAppFileRecordWithRole(null, loadIdBlobs))?.file ?? null
	}

	/** Also resolves `userId`'s role in the file's owning group, in the same query on a cache miss. */
	async getAppFileRecordWithRole(
		userId: string | null | undefined,
		loadIdBlobs?: string[]
	): Promise<{ file: TlaFile; role: Role | null } | null> {
		const timer = this.timer()
		try {
			const result = await retry(
				async () => {
					if (this._fileRecordCache) {
						const file = this._fileRecordCache
						return { file, role: await getRole(this.db, userId, file.owningGroupId) }
					}

					const result = await getFileRecordWithRole(this.db, this.documentInfo.slug, userId)
					if (!result) {
						throw new FileRecordNotFoundError()
					}
					this._fileRecordCache = result.file
					return result
				},
				// Absence is retried because the row may still be committing. Query errors are retried
				// too: isTransientConnectionError is R2-shaped and misses Postgres errors like "too many
				// clients already" or ECONNREFUSED, and failing those fast only saves the 2s budget.
				{ attempts: 20, waitDuration: 100 }
			)

			timer.report('get_file_record', loadIdBlobs)
			return result
		} catch (e) {
			timer.report('get_file_record_error', loadIdBlobs)
			if (e instanceof FileRecordNotFoundError) return null
			// Query errors are infra failures, not absence: bubble so callers retry
			// instead of treating the room as nonexistent.
			throw e
		}
	}

	async onRequest(req: IRequest, openMode: RoomOpenMode) {
		const requestTimer = this.timer()
		const requestStart = Date.now()
		const receivedAt = readReceivedAt(req.headers as Headers, requestStart)
		const marks = new ConnectMarks(connectStart(receivedAt, requestStart))
		markRoute(marks, receivedAt, this._constructedAt, requestStart)

		// extract query params from request, should include instanceId
		const url = new URL(req.url)
		const params = Object.fromEntries(url.searchParams.entries())
		let { sessionId, storeId } = params

		// handle legacy param names
		sessionId ??= params.sessionKey ?? params.instanceId
		storeId ??= params.localClientId
		// the client bundle's build timestamp. Unvalidated client input that lands in analytics, so
		// only accept a plain epoch-ms number — anything else (empty, non-numeric, absurdly long)
		// is treated the same as an absent param rather than recorded verbatim.
		const clientBuildTimestamp = /^\d{1,16}$/.test(params.v ?? '') ? params.v : undefined
		const loadId = parseLoadId(params[LOAD_ID_PARAM])
		const loadIdBlobs = this.loadIdBlobs(loadId)
		if (loadId) this.lookUpDoColo()
		const isNewSession = !this._room
		if (isNewSession) this._bootLoadId = loadId

		// Create the websocket pair for the client; use hibernation API
		const { 0: clientWebSocket, 1: serverWebSocket } = new WebSocketPair()
		this.state.acceptWebSocket(serverWebSocket)

		// A browser closes a connection whose offered subprotocol the server did not select, so a
		// handshake carrying an MCP token has to be answered with the same value back. Every 101 out
		// of here goes through this, the two that close the socket immediately included: the client
		// still has to finish the handshake to receive the close reason, and one that never completes
		// reports a failed connection instead of the reason it failed.
		const offeredSubprotocol = req.headers.get('sec-websocket-protocol')?.split(',')[0].trim()
		const acceptSocket = () =>
			new Response(null, {
				status: 101,
				webSocket: clientWebSocket,
				headers:
					offeredSubprotocol === MCP_SOCKET_SUBPROTOCOL
						? { 'sec-websocket-protocol': MCP_SOCKET_SUBPROTOCOL }
						: undefined,
			})

		const closeSocket = (reason: TLSyncErrorCloseEventReason) => {
			serverWebSocket.close(TLSyncErrorCloseEventCode, reason)
			return acceptSocket()
		}
		// For infra failures (Postgres, rate limiter, etc.): a TLSyncErrorCloseEventCode close is
		// terminal on the client (error screen, no reconnect), which would strand every connecting
		// user for the length of a transient blip. Any other code puts the client in 'offline' and
		// ReconnectManager retries with backoff, matching what the pre-accept 500 → 1006 used to
		// do. Workers only allow 1000 or 3000-4999 here.
		const closeSocketRetryable = () => {
			serverWebSocket.close(1000, 'transient_error')
			return acceptSocket()
		}

		// Everything from here through the permission checks below can throw on an infra failure
		// now that those failures bubble instead of being swallowed. An uncaught throw here would
		// 500 with the accepted server socket leaked in the hibernation set, so catch broadly and
		// close it instead.
		let auth: { userId: string } | null
		let isWebsiteSession = false
		try {
			if (this.documentInfo.deleted) {
				return closeSocket(TLSyncErrorCloseEventReason.NOT_FOUND)
			}

			const authTimer = this.timer()
			// An MCP client — Claude, ChatGPT, Cursor — cannot hold a tldraw.com session, so an OAuth
			// access token is the only sign-in it has, and without this a user's own boards are
			// unreachable over sync to the agent they just signed in to. Accepted only as a fallback,
			// and it widens nothing: every check below is the same either way, so a token joins
			// exactly the rooms, at exactly the open mode — write included — its user would get from
			// the website. It rides in the handshake's `Sec-WebSocket-Protocol` header, the one field
			// a browser lets a client set there, which keeps it out of the URL that session tokens
			// still use.
			const session = await getAuth(req, this.env)
			isWebsiteSession = !!session
			auth =
				session ??
				(await getMcpTokenUser(req, this.env, {
					allowSubprotocolToken: true,
					allowQueryToken: true,
				}))
			authTimer.report('on_request_auth', loadIdBlobs)
			marks.mark('auth')

			if (this.documentInfo.isApp) {
				openMode = ROOM_OPEN_MODE.READ_WRITE
				const fileWithRole = await this.getAppFileRecordWithRole(auth?.userId, loadIdBlobs)
				marks.mark('file_record')

				if (fileWithRole) {
					const { file, role } = fileWithRole
					if (file.isDeleted) {
						return closeSocket(TLSyncErrorCloseEventReason.NOT_FOUND)
					}

					if (isTestFile(file.id) && !(await canAccessTestProductionFile(this.env, auth))) {
						return closeSocket(TLSyncErrorCloseEventReason.NOT_FOUND)
					}

					if (!auth && !file.shared) {
						return closeSocket(TLSyncErrorCloseEventReason.NOT_AUTHENTICATED)
					}

					const rateLimitTimer = this.timer()
					if (auth?.userId) {
						const rateLimited = await isRateLimited(this.env, auth.userId)
						if (rateLimited) {
							this.logEvent({
								type: 'client',
								userId: auth.userId,
								name: 'rate_limited',
							})
							return closeSocket(TLSyncErrorCloseEventReason.RATE_LIMITED)
						}
					} else {
						const rateLimited = await isRateLimited(this.env, sessionId)
						if (rateLimited) {
							this.logEvent({
								type: 'client',
								userId: auth?.userId,
								name: 'rate_limited',
							})
							return closeSocket(TLSyncErrorCloseEventReason.RATE_LIMITED)
						}
					}
					rateLimitTimer.report('on_request_rate_limit', loadIdBlobs)
					marks.mark('rate_limit')

					const access = getFileRoomAccess(file, role)
					if (access === 'none') {
						return closeSocket(TLSyncErrorCloseEventReason.FORBIDDEN)
					}
					if (access === 'read') {
						openMode = ROOM_OPEN_MODE.READ_ONLY
					}
				} else {
					// No file row means every check above was skipped, so admitting the socket would
					// open the room to anyone holding the id — the R2 blob and the DO's SQLite outlive
					// the row through the whole hard-delete window (and forever if the delete effect
					// parks). Fail closed, like onDownloadTldr.
					return closeSocket(TLSyncErrorCloseEventReason.NOT_FOUND)
				}
			} else {
				// Legacy rooms are now read-only
				openMode = ROOM_OPEN_MODE.READ_ONLY
			}
		} catch (e) {
			this.reportError(e)
			return closeSocketRetryable()
		}

		try {
			const meta: SessionMeta = {
				storeId: storeId ?? sessionId,
				userId: auth?.userId ? auth.userId : null,
			}
			const isReadonly = openMode === ROOM_OPEN_MODE.READ_ONLY
			// Only authenticated users can write comments — authors are stored in Postgres with a
			// foreign key to the user table, so an anonymous author can't be represented. Tier
			// gating (view-only sessions) happens in `authorizeFileRecord` off the session's
			// `isReadonly`.
			const objectAccess: TLObjectStoreAccess = auth?.userId ? 'write' : 'read'
			const attachment: SocketAttachment = {
				sessionId,
				meta,
				isReadonly,
				objectAccess,
				clientBuildTimestamp,
				tabRenderConnectedAt:
					isWebsiteSession && params[TAB_RENDER_PARAM] === '1' ? Date.now() : undefined,
				snapshot: null,
			}
			serverWebSocket.serializeAttachment(attachment)
			if (attachment.tabRenderConnectedAt && meta.userId) {
				this.suspendedTabRenders.delete(meta.userId)
			}

			const getRoomTimer = this.timer()
			const room = await this.getRoom()
			getRoomTimer.report('on_request_get_room', loadIdBlobs)
			// A cold SQLite boot is the bulk of getRoom; carve it out so the stack shows it.
			const boot = isNewSession ? this._bootTimings : {}
			if (boot.total !== undefined) marks.markAfter('boot', boot.total)
			marks.mark('get_room')

			// Don't connect if we're already at max connections
			if (room.getNumActiveSessions() >= MAX_CONNECTIONS) {
				return closeSocket(TLSyncErrorCloseEventReason.ROOM_FULL)
			}

			// all good
			room.handleSocketConnect({
				sessionId,
				socket: serverWebSocket,
				meta,
				isReadonly,
				objectAccess,
			})
			// Mapped here and on resume, never from webSocketMessage: a superseded socket for the same
			// session id can still deliver messages, and would steal the session's snapshot writes.
			this.sessionIdToWs.set(sessionId, serverWebSocket)
			clearSupersededSessionSnapshots(this.state.getWebSockets(), sessionId, serverWebSocket)
			if (isNewSession) {
				this.logEvent({
					type: 'client',
					name: 'room_reopen',
					instanceId: sessionId,
				})
			}
			this.logEvent({
				type: 'client',
				name: 'enter',
				instanceId: sessionId,
				clientBuildTimestamp,
			})

			requestTimer.report('on_request_total', loadIdBlobs)

			if (loadId) {
				// Parked, not sent: the room drops messages to sessions still awaiting their connect
				// handshake. onBeforeSendMessage marks `handshake` and releases it.
				this._pendingFirstLoadEchoes.set(sessionId, {
					marks,
					base: {
						loadId,
						cold: isNewSession,
						edge_colo: readEdgeColo(req.headers as Headers),
						pg_via: getPostgresConnection(this.env).via,
						boot_r2_ms: boot.r2,
						boot_comments_ms: boot.comments,
					},
				})
			}

			return acceptSocket()
		} catch (e) {
			if (e instanceof RoomNotFoundError) {
				return closeSocket(TLSyncErrorCloseEventReason.NOT_FOUND)
			}
			this.reportError(e)
			return closeSocketRetryable()
		}
	}

	/** Stream .tldr download (schema + records, R2 assets inlined as base64). Same access as joining the file. */
	async onDownloadTldr(req: IRequest): Promise<Response> {
		const TLDRAW_FILE_MIMETYPE = 'application/vnd.tldraw+json'
		const TLDRAW_FILE_FORMAT_VERSION = 1

		if (!this.documentInfo.isApp) {
			return new Response('Not found', { status: 404 })
		}

		// An MCP client — Claude, ChatGPT, Cursor — cannot hold a tldraw.com session, so an OAuth access
		// token is the only sign-in it has, and without this a user's own boards are unreachable to the
		// agent they just signed in to. Accepted only as a fallback, and it widens nothing: the
		// group-role and link-sharing checks below are the same either way, so a token reaches exactly
		// the files its user could already download from the website.
		const auth: { userId: string } | null =
			(await getAuth(req, this.env)) ?? (await getMcpTokenUser(req, this.env))
		const fileWithRole = await this.getAppFileRecordWithRole(auth?.userId)
		if (!fileWithRole || fileWithRole.file.isDeleted) {
			return new Response('Not found', { status: 404 })
		}
		const { file, role } = fileWithRole

		if (isTestFile(file.id) && !(await canAccessTestProductionFile(this.env, auth))) {
			return new Response('Not found', { status: 404 })
		}
		if (!auth && !file.shared) {
			return new Response('Unauthorized', { status: 401 })
		}

		const url = new URL(req.url)
		const sessionId =
			url.searchParams.get('instanceId') ?? url.searchParams.get('sessionId') ?? 'anon-download'
		const rateLimitKey = auth?.userId ?? sessionId
		if (await isRateLimited(this.env, rateLimitKey)) {
			return new Response('Rate limited', { status: 429 })
		}

		if (!can(role, 'accessFiles') && !file.shared) {
			return new Response('Forbidden', { status: 403 })
		}

		const storage = await this.getStorage()
		assert(storage instanceof SQLiteSyncStorage, 'storage must be a SQLiteSyncStorage')
		// the document snapshot never contains object-lane records (comments), so .tldr is clean
		const snapshot = storage.getSnapshot()
		const records = pruneUnusedAssetsForTldr(snapshot.documents.map((d) => d.state) as TLRecord[])

		const assetRows = await this.db
			.selectFrom('asset')
			.where('fileId', '=', this.documentInfo.slug)
			.select('objectName')
			.execute()
		const assetObjectNames = new Set(assetRows.map((r) => r.objectName))

		const documentRecord = records.find((r) => r.typeName === 'document') as TLDocument | undefined
		// Prefer the TlaFile.name (kept in sync by the app layer) over the TLDocument.name
		// (which is only updated when the document is open in an editor).
		const rawName = file.name?.trim() || documentRecord?.name?.trim()
		const sanitized =
			rawName?.replace(/[^ \w-]/g, '_').slice(0, 200) || `${this.documentInfo.slug}.tldr`
		const filename = sanitized.endsWith('.tldr') ? sanitized : `${sanitized}.tldr`

		const env = this.env
		const stream = new ReadableStream({
			async start(controller) {
				try {
					const encoder = new TextEncoder()
					controller.enqueue(
						encoder.encode(
							`{"tldrawFileFormatVersion":${TLDRAW_FILE_FORMAT_VERSION},"schema":${JSON.stringify(snapshot.schema)},"records":[`
						)
					)
					for (let i = 0; i < records.length; i++) {
						let record = records[i] as TLRecord
						const assetSrc = record.typeName === 'asset' ? (record as TLAsset).props.src : null
						if (
							record.typeName === 'asset' &&
							(record as TLAsset).type !== 'bookmark' &&
							assetSrc &&
							!assetSrc.startsWith('data:')
						) {
							const objectName = new URL(assetSrc).pathname.split('/').pop()
							if (
								objectName &&
								assetObjectNames.has(objectName) &&
								isValidR2ObjectName(objectName)
							) {
								const blob = await env.UPLOADS.get(objectName)
								if (blob) {
									const ab = await blob.arrayBuffer()
									const base64 = arrayBufferToBase64(ab)
									const assetRecord = record as TLAsset
									const mimeType =
										assetRecord.type !== 'bookmark' &&
										'mimeType' in assetRecord.props &&
										assetRecord.props.mimeType
											? assetRecord.props.mimeType
											: 'application/octet-stream'
									record = {
										...record,
										props: {
											...(record as TLAsset).props,
											src: `data:${mimeType};base64,${base64}`,
										},
									} as TLRecord
								}
							}
						}
						controller.enqueue(encoder.encode((i > 0 ? ',' : '') + JSON.stringify(record)))
					}
					controller.enqueue(encoder.encode(']}'))
					controller.close()
				} catch (e) {
					controller.error(e)
				}
			},
		})

		return new Response(stream, {
			headers: {
				'Content-Type': TLDRAW_FILE_MIMETYPE,
				'Content-Disposition': `attachment; filename="${filename}"`,
			},
		})
	}

	triggerPersist = throttle(() => {
		this.persistToDatabase()
	}, PERSIST_INTERVAL_MS)

	// Whether a persist on this board costs a thumbnail render, and why. The single source of truth for
	// both the gate in `requestOgRenderForEdit` and the `sharedState` blob on `persist_success`, so the
	// telemetry cannot report a state that differs from the one the decision was made on.
	//
	// `deleted` is its own state rather than folded into `private` or `unknown`: it never renders, so
	// counting its persists as either would corrupt the shared fraction this exists to measure.
	//
	// Both delete lanes count. A hard delete arrives as `appFileRecordDidDelete` and flips
	// `documentInfo.deleted`; a soft delete (trash) arrives as an ordinary record update and only
	// flips `isDeleted` on the cached row, leaving `documentInfo.deleted` false. The connection path
	// already treats the two as one, and so does this.
	private getBoardRenderState(): 'shared' | 'private' | 'unknown' | 'legacy' | 'deleted' {
		if (!this.documentInfo.isApp) return 'legacy'
		if (this.documentInfo.deleted || this._fileRecordCache?.isDeleted) return 'deleted'
		const shared = this._fileRecordCache?.shared
		if (shared === undefined) return 'unknown'
		return shared ? 'shared' : 'private'
	}

	// Decides when this board's thumbnail is due (see OgRenderDebouncer). This object contributes the
	// clock and the durable alarm, and the alarm below IS the deadline rather than an approximation of
	// one: every persist re-arms it, so an eviction loses the in-memory copy and nothing else.
	private ogRenderDebouncer = new OgRenderDebouncer()

	private scheduleOgRender() {
		this.ctx.storage
			.setAlarm(this.ogRenderDebouncer.onPersist(Date.now()))
			.catch((e) => this.reportError(e))
	}

	// Rethrown rather than swallowed, unlike the socket handlers: the runtime retries an alarm that
	// rejects, and dropping the error here would silently cancel the OG render this alarm exists to
	// perform. Reporting only adds the Sentry record it was missing.
	override async alarm(alarmInfo?: AlarmInvocationInfo) {
		// A delete wipes documentInfo but not the pending og-render alarm, so this can fire on an
		// object with nothing left to render.
		if (!this._documentInfo || this._documentInfo.deleted) return
		try {
			// One clock reading for the whole fire: the debounce decision and the pending marker's
			// expiry both count from it (see `firedAt` on enqueueOgImageRender).
			const firedAt = Date.now()
			const result = this.ogRenderDebouncer.onAlarm(firedAt)
			if (!result.render) {
				await this.ctx.storage.setAlarm(result.reArmAt)
				return
			}
			await this.requestOgRenderForEdit(firedAt)
		} catch (e) {
			this.reportError(e, { source: 'alarm', retryCount: alarmInfo?.retryCount ?? 0 })
			throw e
		}
	}

	private recordVeto(
		typeName: keyof typeof authorizeFileRecord,
		operation: 'create' | 'update' | 'delete',
		record: UnknownRecord
	) {
		const shape = record as UnknownRecord & { type?: unknown }
		const shapeType =
			typeName !== 'shape'
				? ''
				: typeof shape.type === 'string' && Object.hasOwn(defaultShapeSchemas, shape.type)
					? shape.type
					: 'unknown'
		const key = `${typeName}|${operation}|${shapeType}`
		if (this.recordVetoCounts) {
			this.recordVetoCounts.set(key, (this.recordVetoCounts.get(key) ?? 0) + 1)
			return
		}
		const counts = (this.recordVetoCounts = new Map([[key, 1]]))
		// Coalesce a push's vetoes to avoid per-record I/O and Analytics Engine's write limit.
		this.state.waitUntil(Promise.resolve().then(() => this.flushRecordVetoes(counts, key)))
	}

	private async flushRecordVetoes(counts: Map<string, number>, firstCategory: string) {
		this.recordVetoCounts = undefined
		for (const [dimensions, count] of counts) {
			try {
				this.writeEvent('record_vetoed', { blobs: dimensions.split('|'), doubles: [count] })
			} catch {
				// A failed category must not prevent the remaining counters from flushing.
			}
		}
		if (this.recordVetoWarningScheduled || !this.sentry) return
		this.recordVetoWarningScheduled = true
		try {
			const key = 'recordVetoWarningAt'
			const previous = await this.storage.get<number>(key)
			const now = Date.now()
			// Hibernation resets fields: persist before capture so waking cannot flood Sentry.
			if (previous !== undefined && now - previous < 60 * 60 * 1000) return
			await this.storage.put(key, now)
			const [typeName, operation, shapeType] = firstCategory.split('|')
			// eslint-disable-next-line @typescript-eslint/no-deprecated
			this.sentry?.withScope((scope) => {
				scope.setFingerprint(['file-record-vetoed'])
				scope.setExtras({
					durableObjectId: this.id.toString(),
					slug: this._documentInfo?.slug,
					typeName,
					operation,
					shapeType,
				})
				// eslint-disable-next-line @typescript-eslint/no-deprecated
				this.sentry?.captureMessage('File record vetoed', 'warning')
			})
		} catch {
			// Failed telemetry must not retry on every edit.
		}
	}

	/**
	 * Indexes every data point on this object's durable object id, so any event can be grouped by
	 * room. The id is the one Cloudflare keys its own telemetry on — `$workers.durableObjectId` in
	 * Workers Logs, and the per-object filter on the namespace's metrics — so a room's analytics,
	 * logs, traces and CPU/storage numbers all line up on a single value.
	 *
	 * Deliberately the id rather than the slug: `idFromName` is one-way, so an id read out of the
	 * dataset does not open the board, where the slug for an app file is the whole authority of
	 * `tldraw.com/f/<id>`. Resolving in the useful direction still works from a slug you already
	 * hold, via `env.TLDR_DOC.idFromName('/r/' + slug)`.
	 *
	 * Analytics Engine allows exactly one index, so this is the only object-level dimension these
	 * events carry.
	 */
	private writeEvent(name: string, eventData: EventData) {
		writeDataPoint(this.sentry, this.measure, this.env, name, {
			...eventData,
			indexes: [this.id.toString()],
		})
	}

	logEvent(event: TLServerEvent) {
		switch (event.type) {
			case 'persist_success': {
				// This event fires on exactly what triggers a thumbnail render, so it carries what sizing
				// that spend needs. `writeEvent` already indexes it on the durable object id, which makes
				// distinct boards countable; `sharedState` is the other half, and has to be recorded here
				// because the id is one-way and cannot be joined back to a file row.
				this.writeEvent(event.type, {
					blobs: [event.sharedState],
					doubles: [event.attempts],
				})
				break
			}
			case 'room': {
				if (event.name === 'room_start') {
					this.writeEvent(event.name, {
						doubles: [event.resumedSockets],
						blobs: this.bootLoadIdBlobs(),
					})
				} else {
					this.writeEvent(event.name, {})
				}
				break
			}
			case 'client': {
				if (event.name === 'rate_limited') {
					this.writeEvent(event.name, { blobs: [event.userId ?? 'anon-user'] })
				} else if (event.name === 'enter') {
					// blob order is positional per event name. '0' covers bundles that predate the
					// `?v=` connect param (and clients that sent a bogus one): it stays a number, so
					// it sorts as the oldest possible build under both string and numeric ordering.
					this.writeEvent(event.name, {
						blobs: [event.instanceId, event.clientBuildTimestamp ?? '0'],
					})
				} else {
					this.writeEvent(event.name, { blobs: [event.instanceId] })
				}
				break
			}
			case 'send_message': {
				this.writeEvent(event.type, {
					blobs: [event.messageType],
					doubles: [event.messageLength],
				})
				break
			}
			case 'version_chain_write': {
				// '' rather than a shorter blobs array for deltas: the dataset's blob2 column keeps
				// one meaning across both arms.
				this.writeEvent(event.type, {
					blobs: [event.wrote, event.wrote === 'keyframe' ? event.reason : ''],
					doubles: [event.bytes, event.depth],
				})
				break
			}
			case 'version_chain_verify': {
				this.writeEvent(event.type, {
					blobs: [event.outcome, event.outcome === 'ok' ? '' : event.reason],
					doubles: event.outcome === 'skipped' ? [event.keyframeBytes] : [],
				})
				break
			}
			case 'version_chain_error': {
				this.writeEvent(event.type, {})
				break
			}
			default: {
				exhaustiveSwitchError(event)
			}
		}
	}

	async handleFileCreateFromSource(): Promise<DBLoadResult> {
		assert(this._fileRecordCache, 'we need to have a file record to create a file from source')

		const fetchTimer = this.timer()
		const data = await this.loadCreateSourceData(this._fileRecordCache.createSource)
		fetchTimer.report('create_from_source_fetch_total')

		if (!data) {
			throw new RoomNotFoundError(this._fileRecordCache.id)
		}

		const serialized = typeof data === 'string' ? data : JSON.stringify(data)
		const snapshot = typeof data === 'string' ? JSON.parse(data) : data

		this.setBootStage('source-r2-put')
		const putTimer = this.timer()
		const key = getR2KeyForRoom({ slug: this._fileRecordCache.id, isApp: true })
		const roomObject = await this.r2.rooms.put(key, serialized)
		putTimer.report('create_from_source_r2_put')

		return {
			snapshot,
			roomSizeMB: roomObject ? roomObject.size / MB : 0,
		}
	}

	/**
	 * Seed the room from its `createSource` and merge in Postgres comments. `createSource` is
	 * never cleared from the file record, so this re-runs whenever the R2 blob is missing,
	 * including a from-source file that gained comments and then lost its DO SQLite before the
	 * first throttled R2 persist; without the merge those comments would be orphaned (visible in
	 * /comments, absent from the room). A fresh duplicate has zero rows and the merge is a no-op.
	 */
	private async loadFromCreateSource(
		commentsPromise: Promise<CommentLoadResult> | null
	): Promise<DBLoadResult> {
		const createFromSourceTimer = this.timer()
		const res = await this.handleFileCreateFromSource()
		createFromSourceTimer.report('db_load_create_from_source')

		if (commentsPromise) {
			// Clone: loadCreateSourceData can return the shared DEFAULT_INITIAL_SNAPSHOT constant
			// and the merge mutates top-level snapshot fields.
			const snapshot: RoomSnapshot = { ...res.snapshot }
			mergeCommentDocumentsIntoSnapshot(snapshot, await this.awaitComments(commentsPromise))
			res.snapshot = snapshot
		}

		return res
	}

	// The stage is set at the await, not the kickoff: the kickoff stage is overwritten by
	// storage-load:r2 right after, so a hung Postgres dial would report as :r2 (#10746).
	private async awaitComments(commentsPromise: Promise<CommentLoadResult>) {
		this.setBootStage('storage-load:comments')
		return await commentsPromise
	}

	/**
	 * Resolve the seed content for a file's `createSource`, as a RoomSnapshot or its serialized
	 * string. Returns undefined for an unknown source, which the caller turns into RoomNotFoundError.
	 */
	private async loadCreateSourceData(
		createSource: string | null | undefined
	): Promise<RoomSnapshot | string | null | undefined> {
		// A new workspace's first file: a fixed marker (no prefix/id) the worker resolves to the
		// welcome template's content, or a committed default — see resolveWelcomeSnapshot.
		if (createSource === WELCOME_CREATE_SOURCE) {
			this.setBootStage('source-welcome')
			return await resolveWelcomeSnapshot(this.env, (e) => this.reportError(e))
		}

		const split = createSource?.split('/')
		if (!split || split.length !== 2) {
			throw new RoomNotFoundError(String(createSource))
		}
		const [prefix, id] = split
		switch (prefix) {
			case FILE_PREFIX: {
				// The source file's content is copied verbatim into this (user-owned) room. Read
				// access to the source `id` is authorized upstream when the file record is created
				// (see the `createFile` mutator), since that is where the user's identity is known.
				// Bound the wait: a busy source room can hold its serial persist queue longer than
				// the outbox drain's 30s effect timeout, wedging this boot and parking the insert
				// effect (#10541). Its last persisted snapshot is typically at most one persist
				// throttle stale — older only when the source's own persists are failing, which
				// is reported separately.
				this.setBootStage('source-await-persist')
				const awaitPersistTimer = this.timer()
				const persistWait = await settleWithin(
					getRoomDurableObject(this.env, id).awaitPersist(),
					SOURCE_PERSIST_WAIT_TIMEOUT_MS
				)
				if (persistWait === 'timeout') {
					this.reportError(new SourcePersistTimeoutError(id, SOURCE_PERSIST_WAIT_TIMEOUT_MS))
				}
				awaitPersistTimer.report('create_from_source_await_persist')
				this.setBootStage('source-r2-fetch')

				const r2FetchTimer = this.timer()
				const text = await this.r2.rooms
					.get(getR2KeyForRoom({ slug: id, isApp: true }))
					.then((r) => r?.text())
				r2FetchTimer.report('create_from_source_r2_fetch')
				return text
			}
			case ROOM_PREFIX:
				this.setBootStage('source-legacy')
				return await getLegacyRoomData(this.env, id, ROOM_OPEN_MODE.READ_WRITE)
			case READ_ONLY_PREFIX:
				this.setBootStage('source-legacy')
				return await getLegacyRoomData(this.env, id, ROOM_OPEN_MODE.READ_ONLY)
			case READ_ONLY_LEGACY_PREFIX:
				this.setBootStage('source-legacy')
				return await getLegacyRoomData(this.env, id, ROOM_OPEN_MODE.READ_ONLY_LEGACY)
			case SNAPSHOT_PREFIX:
				this.setBootStage('source-legacy')
				return await getLegacyRoomData(this.env, id, 'snapshot')
			case PUBLISH_PREFIX:
				this.setBootStage('source-published')
				return await getPublishedRoomSnapshot(this.env, id)
			case LOCAL_FILE_PREFIX:
				// create empty room, the client will populate it
				return DEFAULT_INITIAL_SNAPSHOT
			default:
				return undefined
		}
	}

	// Load the room's drawing data. First we check the R2 bucket, then we fallback to supabase (legacy).
	async loadFromDatabase(slug: string): Promise<DBLoadResult> {
		const loadTimer = this.timer()
		this._bootTimings = {}
		try {
			const key = getR2KeyForRoom({ slug, isApp: this.documentInfo.isApp })

			// Kick off the Postgres comments load now so it overlaps with the R2 fetch below;
			// only the merge points further down actually await it.
			const commentsPromise = this.documentInfo.isApp ? this.loadCommentsFromPostgres() : null
			// Prevent an unhandled rejection if we exit via a path that never merges (e.g.
			// RoomNotFoundError). Merge points still await commentsPromise itself, so a Postgres
			// failure there still fails the room open.
			commentsPromise?.catch(() => {})

			// when loading, prefer to fetch documents from the bucket
			const r2FetchTimer = this.timer()
			this.setBootStage('storage-load:r2')
			const roomFromBucket = await this.r2.rooms.get(key)
			this._bootTimings.r2 = r2FetchTimer.report('db_load_r2_fetch', this.bootLoadIdBlobs())

			if (roomFromBucket) {
				const snapshot = (await roomFromBucket.json()) as RoomSnapshot

				// Object-lane records (comments) live in Postgres, the sole durable comment store
				// (see drainCommentOutbox). Load them and merge them back into the snapshot so they
				// seed the room and hydrate to clients on connect. A Postgres failure here fails the
				// room open (bubbling like an R2 failure) — silently opening without comments would
				// let the next persist treat them as deleted.
				if (commentsPromise) {
					mergeCommentDocumentsIntoSnapshot(snapshot, await this.awaitComments(commentsPromise))
				}

				this._bootTimings.total = loadTimer.report('db_load_total', this.bootLoadIdBlobs())

				return {
					snapshot,
					roomSizeMB: roomFromBucket.size / MB,
				}
			}

			if (this._fileRecordCache?.createSource) {
				const res = await this.loadFromCreateSource(commentsPromise)
				this._bootTimings.total = loadTimer.report('db_load_total', this.bootLoadIdBlobs())
				return res
			}

			if (this.documentInfo.isApp) {
				// finally check whether the file exists in the DB but not in R2 yet
				this.setBootStage('storage-load:file-record')
				const file = await this.getAppFileRecord()

				if (!file) {
					this._bootTimings.total = loadTimer.report('db_load_total', this.bootLoadIdBlobs())
					throw new RoomNotFoundError(slug)
				}

				// The cache can still have been empty at the check above when the row only became
				// visible on this second lookup (a connect that raced the createFile mutation).
				// Seeding a from-source file with the empty default would persist an empty room,
				// and the R2 blob then means `createSource` is never consulted again.
				if (file.createSource) {
					const res = await this.loadFromCreateSource(commentsPromise)
					this._bootTimings.total = loadTimer.report('db_load_total', this.bootLoadIdBlobs())
					return res
				}

				// Comments can exist in Postgres before the first throttled R2 persist ever runs
				// (e.g. DO SQLite lost right after commenting on a fresh file), so rehydrate them
				// here too. Clone the shared DEFAULT_INITIAL_SNAPSHOT constant — the merge reassigns
				// `documents` and clamps clocks, and must not mutate the module-level object.
				const snapshot: RoomSnapshot = { ...DEFAULT_INITIAL_SNAPSHOT }
				const comments = await this.awaitComments(assertExists(commentsPromise))
				mergeCommentDocumentsIntoSnapshot(snapshot, comments)

				this._bootTimings.total = loadTimer.report('db_load_total', this.bootLoadIdBlobs())

				return {
					snapshot,
					roomSizeMB: 0,
				}
			}

			// if we don't have a room in the bucket, try to load from supabase
			const supabaseClient = this.supabaseClient
			if (!supabaseClient) {
				throw new RoomNotFoundError(slug)
			}

			const supabaseFetchTimer = this.timer()
			this.setBootStage('storage-load:supabase')
			const { data, error } = await supabaseClient
				.from(this.supabaseTable)
				.select('*')
				.eq('slug', slug)

			supabaseFetchTimer.report('db_load_supabase_fetch')

			if (error) {
				this.logEvent({ type: 'room', name: 'failed_load_from_db' })

				this._bootTimings.total = loadTimer.report('db_load_total', this.bootLoadIdBlobs())

				console.error('failed to retrieve document', slug, error)
				throw new Error(error.message)
			}
			// if it didn't find a document, data will be an empty array
			if (data.length === 0) {
				this._bootTimings.total = loadTimer.report('db_load_total', this.bootLoadIdBlobs())
				throw new RoomNotFoundError(slug)
			}

			const roomFromSupabase = data[0] as PersistedRoomSnapshotForSupabase
			this._bootTimings.total = loadTimer.report('db_load_total', this.bootLoadIdBlobs())

			return {
				snapshot: roomFromSupabase.drawing,
				roomSizeMB: 0,
			}
		} catch (error) {
			this.logEvent({ type: 'room', name: 'failed_load_from_db' })

			loadTimer.report('db_load_total_error', this.bootLoadIdBlobs())

			console.error('failed to fetch doc', slug, error)
			throw error
		}
	}

	private async loadCommentsFromPostgres(): Promise<CommentLoadResult> {
		// Timed here rather than at the merge-point await so the event is query latency, not the
		// residual wait after the overlapping R2 fetch (which would read ~0 whenever R2 is slower).
		const commentsTimer = this.timer()
		const result = await loadCommentDocuments(this.db, this.documentInfo.slug)
		this._bootTimings.comments = commentsTimer.report('db_load_comments', this.bootLoadIdBlobs())
		return result
	}

	// The load id of the request that booted this room, so the boot-time timers (db_load_*,
	// room_start) can be joined to that client's first_load event. Later connects don't boot.
	private _bootLoadId: string | undefined

	// Request timers take the connecting client's own id; boot timers take the id of the client
	// whose connect booted the room. Kept separate on purpose: a request without an id must not
	// borrow the booting visitor's.
	private loadIdBlobs(loadId: string | undefined): string[] | undefined {
		return loadId ? [loadId] : undefined
	}

	private bootLoadIdBlobs(): string[] | undefined {
		return this.loadIdBlobs(this._bootLoadId)
	}

	timer() {
		const start = Date.now()
		return {
			// blobs are appended after the event name and worker name; each timer event's positional
			// layout is otherwise unchanged, so a load id in blob3 is safe for existing queries.
			report: (name: string, blobs?: string[]) => {
				const ms = Date.now() - start
				this.writeEvent(name, { doubles: [ms], blobs })
				return ms
			},
		}
	}

	// Stage durations of the most recent storage load, echoed to the client that booted the room.
	private _bootTimings: { r2?: number; comments?: number; total?: number } = {}

	// Echoes waiting for their session's connect handshake; `handshake` is marked on release.
	private _pendingFirstLoadEchoes = new Map<
		string,
		{ base: ConnectEchoBase; marks: ConnectMarks }
	>()

	// Constructor time, for the do_init step of the request that woke this instance.
	private readonly _constructedAt = Date.now()

	// Where this instance runs; looked up once, off the connect path.
	private _doColo: string | undefined
	private _doColoLookup: Promise<void> | null = null
	private lookUpDoColo() {
		this._doColoLookup ??= fetch('https://www.cloudflare.com/cdn-cgi/trace', {
			signal: AbortSignal.timeout(5000),
		})
			.then((res) => res.text())
			.then((body) => {
				this._doColo = parseTraceColo(body)
			})
			.catch(() => {
				// best effort: the echo just goes without do_colo
			})
	}

	// Called wherever the room is dropped. A reopen from retained storage skips loadFromDatabase
	// (the only writer), so without this the next booting client would be echoed the old numbers.
	private dropBootTimings() {
		this._bootTimings = {}
		this._bootLoadId = undefined
	}

	_lastPersistedClock: number | null = null

	// Fingerprint of the snapshot known to be in the rooms bucket, read from its customMetadata so
	// a cold start doesn't re-upload a board nobody edited. The clock guard above can't do this —
	// it dies with the isolate, and object-lane (comment) writes bump it without changing the
	// document snapshot.
	//
	// undefined means "not looked up yet" and null means "looked up, no usable stamp"; the two are
	// distinct because the lookup must happen at most once (see resolvePersistedFingerprint).
	_lastPersistedFingerprint: SnapshotFingerprint | null | undefined = undefined

	// Serializes comment outbox drains (and the restore-path deletes) so they land in order.
	// Separate from executionQueue (the R2/main-persist queue) since these pushes fire immediately
	// on commit, not on the throttle.
	private _objectPushQueue = new ExecutionQueue()

	executionQueue = new ExecutionQueue()

	private getUserContentUrl(): string {
		return assertExists(this.env.USER_CONTENT_URL, 'USER_CONTENT_URL is required')
	}

	private readonly associateAssetsQueue = new ExecutionQueue()

	// Source objects the association pass confirmed missing from the uploads bucket. Skipped on
	// later passes so an asset pointing at a gone object doesn't re-attempt an R2 get on every
	// persist tick. In-memory only: resets with the DO, never touches document data.
	private readonly missingSourceObjects = new Set<string>()

	// Shared connection budget for every R2 operation this durable object makes. Both asset copies and
	// snapshot uploads draw from this queue so together they can't exceed Cloudflare's simultaneous-
	// connection limit (see MAX_CONCURRENT_R2_OPERATIONS).
	private readonly r2Queue = new PQueue({ concurrency: MAX_CONCURRENT_R2_OPERATIONS })

	// Wraps a queued R2 task so the queue's depth is counted against `type` from submit until the task
	// settles. While the queue is backed up it writes a per-type depth metric for Grafana, and a
	// runaway backlog reports to Sentry once per spike (re-arming after the queue drains). Depth and
	// the alert flag live in this closure rather than on the durable object.
	private readonly trackQueuedTask = (() => {
		const depthByType = new Map<R2OperationType, number>()
		let alerted = false
		let emitScheduled = false
		const totalDepth = () => {
			let total = 0
			for (const depth of depthByType.values()) total += depth
			return total
		}
		// A single association pass submits all of its copies synchronously, so depth jumps straight
		// to the batch size. Coalesce that burst into one deferred emit that captures the peak, rather
		// than writing an analytics point per submitted task (which would flood Analytics Engine).
		const scheduleEmit = () => {
			if (emitScheduled) return
			emitScheduled = true
			queueMicrotask(() => {
				emitScheduled = false
				const total = totalDepth()
				if (total < R2_QUEUE_DEPTH_METRIC_THRESHOLD) return
				for (const [type, depth] of depthByType) {
					this.writeEvent('r2_queue_depth', { blobs: [type], doubles: [total, depth] })
				}
				if (total >= R2_QUEUE_DEPTH_ALERT_THRESHOLD && !alerted) {
					alerted = true
					this.reportError(
						new Error(
							`R2 connection queue depth reached ${total} (>= ${R2_QUEUE_DEPTH_ALERT_THRESHOLD}) for file ${this.documentInfo.slug}`
						)
					)
				}
			})
		}
		return <T>(type: R2OperationType, task: () => Promise<T>): (() => Promise<T>) => {
			depthByType.set(type, (depthByType.get(type) ?? 0) + 1)
			if (totalDepth() < R2_QUEUE_DEPTH_METRIC_THRESHOLD) {
				alerted = false
			} else {
				scheduleEmit()
			}
			return async () => {
				try {
					return await task()
				} finally {
					const depth = (depthByType.get(type) ?? 1) - 1
					if (depth <= 0) depthByType.delete(type)
					else depthByType.set(type, depth)
				}
			}
		}
	})()

	// Submits an R2 operation to the shared connection budget (see r2Queue). Snapshot uploads run at a
	// higher priority than asset copies so persistence isn't stuck behind a large association pass's
	// backlog of copies — durability shouldn't wait on background asset work.
	private addR2Operation<T>(type: R2OperationType, task: () => Promise<T>) {
		return this.r2Queue.add(this.trackQueuedTask(type, task), {
			// Both sit on the serial persist path; neither may wait behind an asset_copy backlog.
			priority: type === 'snapshot_upload' || type === 'version_chain_write' ? 1 : 0,
		})
	}

	// Associates every asset in this (app) file with the file. Needed for cases like duplicating a
	// file, copy-pasting images between files, and slurping legacy files; also migrates old-format
	// asset URLs to tldrawusercontent.com. Only one pass runs at a time; concurrent calls are dropped
	// because the running pass already drains the whole store (see associateFileAssets).
	async maybeAssociateFileAssets() {
		if (!this.documentInfo.isApp) return
		if (!this.associateAssetsQueue.isEmpty()) return
		await this.associateAssetsQueue.push(() => this.associateFileAssets())
	}

	private async associateFileAssets() {
		// Keep going until there's nothing left to associate. Copying takes a while and more assets can
		// arrive in the meantime, so the running pass keeps draining rather than relying on a later
		// trigger to pick up the stragglers. This runs un-awaited from persist ticks, so a failed pass
		// is reported and ends the drain rather than surfacing as an unhandled rejection.
		while (true) {
			let associated: number
			try {
				associated = await this.associatePendingAssets()
			} catch (e) {
				this.reportError(e)
				return
			}
			if (!associated) return
		}
	}

	// Associates every asset that isn't linked to this file yet: copies it to a new object owned by the
	// file and repoints the asset at it (and migrates old-format URLs in place). Returns how many
	// assets it associated — 0 means there's nothing left to do, or nothing it can make progress on
	// (e.g. an asset whose source object is missing), which is what stops the loop above.
	private async associatePendingAssets(): Promise<number> {
		const slug = this.documentInfo.slug
		const storage = await this.getStorage()
		const userContentUrl = this.getUserContentUrl()

		const {
			result: { assetsToReplace, assetsToMigrate },
		} = storage.transaction((txn) =>
			collectAssetAssociationChanges(txn.values(), {
				slug,
				userContentUrl,
				skipObjectNames: this.missingSourceObjects,
			})
		)

		// Apply URL migrations (no R2 copy needed — same bucket, same object)
		if (assetsToMigrate.length > 0) {
			storage.transaction((txn) => {
				for (const migration of assetsToMigrate) {
					const assetRecord = txn.get(migration.assetId) as TLAsset | undefined
					if (!assetRecord) continue
					assetRecord.props.src = migration.newSrc
					txn.set(migration.assetId, assetRecord)
				}
			})
		}

		if (assetsToReplace.length === 0) return 0

		const rows: { objectName: string; fileId: string }[] = []
		await Promise.allSettled(
			assetsToReplace.map((asset) =>
				this.addR2Operation('asset_copy', async () => {
					try {
						const currentAsset = await this.env.UPLOADS.get(asset.objectName)
						if (!currentAsset) {
							// Only a confirmed null (object genuinely absent) goes in the cache — a
							// thrown error (rate limit, subrequest budget) must stay retryable
							this.missingSourceObjects.add(asset.objectName)
							return
						}
						await this.env.UPLOADS.put(asset.newObjectName, currentAsset.body, {
							httpMetadata: currentAsset.httpMetadata,
						})

						storage.transaction((txn) => {
							const assetRecord = txn.get(asset.assetId) as TLAsset | undefined
							if (!assetRecord) return // extremely unlikely, not sure why this would happen
							assetRecord.props.src = asset.newSrc
							assetRecord.meta.fileId = slug
							txn.set(asset.assetId, assetRecord)
						})

						rows.push({
							objectName: asset.newObjectName,
							fileId: slug,
						})
					} catch (e) {
						this.reportError(e)
					}
				})
			)
		)

		// Nothing copied, so there's no progress to be made.
		if (rows.length === 0) return 0

		await this.db
			.insertInto('asset')
			.values(rows)
			.onConflict((oc) => {
				return oc.column('objectName').doUpdateSet({ fileId: slug })
			})
			.execute()

		return rows.length
	}

	protected async setRoomStorageUsedPercentage(roomSizeMB: number) {
		const storage = await this.getStorage()
		const percentage = Math.ceil((roomSizeMB / ROOM_SIZE_LIMIT_MB) * 100)
		storage.transaction((txn) => {
			const document = txn.get(TLDOCUMENT_ID) as TLDocument
			const meta = document.meta
			if (meta.storageUsedPercentage === percentage) return
			// In some cases we don't want to update the document if it already has percentage set.
			// Example for that is when we load the room. If it has a percentage set, we don't want to overwrite it.
			txn.set(TLDOCUMENT_ID, { ...document, meta: { ...meta, storageUsedPercentage: percentage } })
		})
	}

	broadcastPersistenceEvent(event: TLCustomServerEvent) {
		this._room?.then((r) => {
			for (const session of r.getSessions()) {
				r.sendCustomMessage(session.sessionId, event)
			}
		})
	}
	persistenceBad = false

	// Save the room to r2
	async persistToDatabase(opts?: { throwOnFailure?: boolean }) {
		await this.executionQueue
			.push(async () => {
				await retry(
					async ({ attempt }) => {
						if (attempt === PERSIST_RETRIES_NOTIFY_THRESHOLD && !this.persistenceBad) {
							this.broadcastPersistenceEvent({ type: 'persistence_bad' })
							this.persistenceBad = true
						}
						// check whether the worker was woken up to persist after having gone to sleep
						if (!this._room) return
						// a deleted room's R2 keys are gone; persisting would resurrect them
						if (this._documentInfo?.deleted) return
						const slug = this.documentInfo.slug
						const storage = await this.getStorage()
						assert(storage instanceof SQLiteSyncStorage, 'storage must be a SQLiteSyncStorage')
						// Object-lane records (comments) persist to Postgres via the outbox; the
						// throttled persist just nudges a drain so pushes that failed earlier get
						// retried. This must run BEFORE the clock early-return below: a quiet room
						// (no new commits) would otherwise never retry a failed drain. Fire-and-forget:
						// a Postgres outage must not fail the R2 document persist — the outbox keeps
						// the pending work.
						this.drainCommentOutbox()
						if (this._lastPersistedClock === storage.getClock()) return
						if (this._isRestoring) return

						// The storage partitions object-lane records (comments) into their own store, so
						// the document snapshot is pure-document by construction — no splitting needed.
						const snapshot = storage.getSnapshot()
						assert(snapshot.documentClock !== undefined, 'documentClock must be present')
						this.maybeAssociateFileAssets()

						const key = getR2KeyForRoom({ slug: slug, isApp: this.documentInfo.isApp })
						const snapshotFingerprint = getSnapshotFingerprint(snapshot)
						const persistedFingerprint = await resolvePersistedFingerprint(
							this._lastPersistedFingerprint,
							this.r2.rooms,
							key
						)
						this._lastPersistedFingerprint = persistedFingerprint
						if (isSameFingerprint(persistedFingerprint, snapshotFingerprint)) {
							// The clock moved but neither the document nor the schema did — a comment
							// write, or a cold start re-checking work a previous incarnation already
							// persisted. Uploading would store byte-identical content under a new
							// history timestamp and re-render an unchanged thumbnail; skip both, but
							// keep the rest of a persist's observable behavior.
							this._lastPersistedClock = snapshot.documentClock
							this.markPersistenceGood()
							this.bumpFileUpdatedAt()
							return
						}
						await this._uploadSnapshotToR2(snapshot, key)
						this._lastPersistedFingerprint = snapshotFingerprint

						this.logEvent({
							type: 'persist_success',
							attempts: attempt,
							sharedState: this.getBoardRenderState(),
						})
						this._lastPersistedClock = snapshot.documentClock
						// The board's content just changed, so its thumbnail is out of date. Push the render
						// deadline out rather than rendering now: the useful thumbnail is of the settled
						// board, and a persist mid-session says more edits are probably coming. Costs one
						// alarm write per persist, not awaited here (see scheduleOgRender), so a slow or
						// failed write cannot hold up a persist.
						this.scheduleOgRender()
						this.markPersistenceGood()

						this.bumpFileUpdatedAt()
					},
					{
						// throwOnFailure callers (publish) are awaited inside a 30s outbox effect
						// timeout; the default 100 attempts (~200s) would blow past it, surfacing as a
						// generic timeout with the real cause lost. Cap those callers' own retries well
						// under it. Not a hard bound: a best-effort persist already queued ahead on the
						// serial executionQueue can still push the wait past the timeout - the effect
						// timeout covers that, and since the retried effect queues behind the same
						// task and the clock check makes it a no-op, an overlap is harmless.
						attempts: opts?.throwOnFailure ? PERSIST_RETRIES_MAX_THROWING : PERSIST_RETRIES_MAX,
						waitDuration: 2000,
					}
				)
			})
			.catch((e) => {
				this.logEvent({ type: 'room', name: 'fail_persist' })
				this.reportError(e)
				if (opts?.throwOnFailure) throw e
			})
	}

	/**
	 * Asks for this board's thumbnail to be re-rendered, because the content it depicts just changed.
	 *
	 * Called from `alarm()` when the debounce expires, so it runs once editing has settled or the max
	 * wait is up. That debounce is the render rate control; there is no sampling or staleness gate on
	 * top, because a persist means the saved content genuinely differs from what the cached thumbnail
	 * shows. Downstream, the pending marker single-flights the ask and the consumer re-checks
	 * `(board, version)` before spending a Browser Run slot — neither is a rate control either.
	 */
	private async requestOgRenderForEdit(firedAt: number) {
		try {
			// Two states skip, and neither is about privacy: a legacy room is not an app file and has no
			// board identity to render, and a deleted one has nothing worth depicting. `shared`, `private`
			// and `unknown` all proceed — every board gets a thumbnail, so that an owner-facing surface has
			// one to show. Sharing is a condition of *serving*, re-applied by the OG route per request.
			const state = this.getBoardRenderState()
			if (state === 'legacy' || state === 'deleted') return

			const slug = this.documentInfo.slug
			const result = await enqueueOgImageRender(
				this.env,
				{ kind: 'shared_file', slug },
				{ reason: 'edit', firedAt }
			)
			// No board identifier: for a shared file the slug is a capability, and a derived id is still a
			// board identity in a log sink. The result alone is what this line is for.
			this.log.debug('og render for edit', result)
		} catch (e) {
			// Reported, not thrown: this runs off the persist path and must never affect it.
			this.reportError(e)
		}
	}

	// Clears the "persistence bad" banner clients are showing. Also called when a persist skips
	// its uploads: a skip is a successful persist, and the banner would otherwise stay up until
	// the isolate dies on a board whose only remaining writes are comments.
	private markPersistenceGood() {
		if (!this.persistenceBad) return
		this.broadcastPersistenceEvent({ type: 'persistence_good' })
		this.persistenceBad = false
	}

	// Updates the file's updatedAt timestamp. Also called when a persist skips its uploads,
	// because comment-only activity should still surface as file activity.
	private bumpFileUpdatedAt() {
		if (!this.documentInfo.isApp) return
		// don't await on this because otherwise
		// if this logic is invoked during another db transaction
		// (e.g. when publishing a file)
		// that transaction will deadlock
		this.db
			.updateTable('file')
			.set({ updatedAt: new Date().getTime() })
			.where('id', '=', this.documentInfo.slug)
			.execute()
			.catch((e) => {
				this.logEvent({
					type: 'room',
					name: 'failed_persist_to_db',
				})
				this.reportError(e)
			})
	}

	private async _uploadSnapshotToR2(snapshot: RoomSnapshot, key: string) {
		const customMetadata = getSnapshotMetadata(snapshot)
		// Upload to rooms bucket first
		const roomSizeMB = await this._uploadSnapshotToBucket(
			this.r2.rooms,
			snapshot,
			key,
			customMetadata
		)
		// Update storage percentage
		if (roomSizeMB !== null) {
			await this.setRoomStorageUsedPercentage(roomSizeMB)
		}

		// A chain failure that outlasted its retries is a metric, not a failed persist: the outer retry
		// would re-upload the rooms object 100 times and raise persistence_bad. This persist records no
		// version, but the chain is untouched and the next persist's delta carries its changes; only
		// when no edit follows does history lack the board's current state.
		try {
			// Per attempt, not per persist: the retry loop re-reads the snapshot, so a retry may carry
			// newer content that deserves its own version.
			await this._writeVersionChainEntry(snapshot, key, new Date().toISOString())
		} catch (error) {
			this.logEvent({ type: 'version_chain_error' })
			this.reportError(error)
		}
	}

	/** Writes this snapshot into the chain under `iso`, as a delta where the chain allows one. */
	private async _writeVersionChainEntry(
		snapshot: RoomSnapshot,
		key: string,
		iso: string
	): Promise<void> {
		let chain = await this.getVersionChain()
		// A persist retried after the chain already took this exact version must not write it again
		// at a fresh timestamp — the duplicate class #10571 exists to kill. Head identity, not just
		// the fingerprint: a tombstone prune between attempts keeps the fingerprint but changes content.
		if (chain && isChainHead(chain, snapshot)) return
		let pending: PendingDelta[] = []
		let noChainReason: 'segment-lost' | undefined
		if (chain) {
			const rehydrated = await this.getPendingDeltas(chain)
			// The chain said a segment was open but R2 no longer has it. Appending would rewrite the
			// segment without the deltas its metadata still promises, so start a fresh chain instead.
			// The keys go to the log, not the metric: analytics blobs carry no R2 keys.
			if (rehydrated === null) {
				console.error(
					`Version chain lost its open segment; cutting a keyframe. room=${key} segment=${chain.openSegment?.key}`
				)
				noChainReason = 'segment-lost'
				chain = null
			} else {
				pending = rehydrated
			}
		}
		// One idempotent PUT for a fixed iso, so retrying the whole call is safe. The retry wraps the
		// queued operation so a wait between attempts does not hold one of the two R2 slots.
		const result = await retry(
			() =>
				this.addR2Operation('version_chain_write', () =>
					writeVersionChainEntry({
						bucket: this.r2.versionChain,
						roomKey: key,
						iso,
						chain,
						noChainReason,
						pending,
						previous: this._lastPersistedSnapshot,
						previousHeadHash: this._lastPersistedHeadHash ?? undefined,
						next: snapshot,
						now: Date.now(),
					})
				),
			VERSION_CHAIN_R2_RETRY
		)
		this._versionChain = result.chain
		this._pendingDeltas = result.pending
		await this.storage.put(VERSION_CHAIN_STORAGE_KEY, result.chain)
		const previous = this._lastPersistedSnapshot
		this._lastPersistedSnapshot = snapshot
		this._lastPersistedHeadHash = result.chain.headHash
		this.logEvent({
			type: 'version_chain_write',
			bytes: result.bytes,
			depth: result.chain.deltaCount,
			...(result.wrote === 'keyframe'
				? { wrote: result.wrote, reason: result.reason }
				: { wrote: result.wrote }),
		})
		// A cadence keyframe retires a complete chain that should reproduce `previous` exactly.
		// Prove it while both sides are cheap to compare — this keeps the bake's verification
		// running for the life of the system, not just the rollout. Off the persist path, and a
		// failure is a metric, never an error: the keyframe just cut already healed the chain.
		if (
			result.wrote === 'keyframe' &&
			(result.reason === 'delta-count' || result.reason === 'chain-age') &&
			chain &&
			previous &&
			pending.length > 0
		) {
			// Skipped, not deferred: reconstructing a big chain is the one thing on this path that can
			// take the live room down with it (see MAX_VERIFY_KEYFRAME_BYTES), and there is no later
			// moment where the object holds fewer copies of the board.
			if (chain.keyframeBytes > MAX_VERIFY_KEYFRAME_BYTES) {
				this.logEvent({
					type: 'version_chain_verify',
					outcome: 'skipped',
					reason: 'keyframe-size',
					keyframeBytes: chain.keyframeBytes,
				})
			} else {
				this.ctx.waitUntil(this._verifyRetiredChain(pending[pending.length - 1].t, previous))
			}
		}
	}

	private async _verifyRetiredChain(lastDeltaTimestamp: string, expected: RoomSnapshot) {
		try {
			// Each read is its own queued operation rather than the whole reconstruction holding one
			// slot: a slot is sized for an asset copy's two connections, and reconstruction fans out to
			// the keyframe plus every segment — five beside a copy is over the six.
			const reconstruction = await reconstructVersion({
				chainBucket: this.r2.versionChain,
				roomKey: getR2KeyForRoom(this.documentInfo),
				timestamp: lastDeltaTimestamp,
				schedule: (read) => this.addR2Operation('version_chain_verify', read),
			})
			// Compared on the head hash, not the envelope hash: `expected` may be the wake seed, whose
			// documentClock a comment write moved past the clock the chain head was written at — a
			// chain-age keyframe on an idle commented board is exactly that case, and it would fail
			// here on a correct chain.
			const reason = !reconstruction
				? 'missing'
				: chainHeadHash(reconstruction.snapshot) !== chainHeadHash(expected)
					? 'head-mismatch'
					: null
			this.logEvent(
				reason === null
					? { type: 'version_chain_verify', outcome: 'ok' }
					: { type: 'version_chain_verify', outcome: 'fail', reason }
			)
		} catch (error) {
			this.logEvent({ type: 'version_chain_verify', outcome: 'fail', reason: 'error' })
			this.reportError(error)
		}
	}

	private async _uploadSnapshotToBucket(
		bucket: R2Bucket,
		snapshot: RoomSnapshot,
		key: string,
		customMetadata: Record<string, string>
	): Promise<number | null> {
		// Funnel through the shared connection budget so the upload can't contend with a concurrent
		// asset-association pass (or a version chain write) and exhaust Cloudflare's connections.
		const result = await this.addR2Operation('snapshot_upload', async () => {
			try {
				// Try multipart upload first, retrying transient connection drops before falling back.
				// Only connection-type errors are worth retrying; anything else fails fast to the PUT
				// fallback rather than sleeping between attempts.
				return await retry(
					() => this._uploadSnapshotToBucketMultipart(bucket, snapshot, key, customMetadata),
					{
						attempts: 3,
						waitDuration: 500,
						matchError: isTransientConnectionError,
					}
				)
			} catch (multipartError) {
				// Falling back to a simple PUT is the designed recovery path, so it's a breadcrumb
				// rather than a captured exception — only a failure of the fallback itself is reported.
				// eslint-disable-next-line @typescript-eslint/no-deprecated
				this.sentry?.addBreadcrumb({
					message: `Multipart upload failed, falling back to simple PUT: ${multipartError}`,
				})
				try {
					return await this._uploadSnapshotToBucketSimple(bucket, snapshot, key, customMetadata)
				} catch (putError) {
					this.reportError(putError)
					throw putError
				}
			}
		})
		return result ?? null
	}

	private async _uploadSnapshotToBucketMultipart(
		bucket: R2Bucket,
		snapshot: RoomSnapshot,
		key: string,
		customMetadata: Record<string, string>
	) {
		const out = await bucket.createMultipartUpload(key, { customMetadata })

		try {
			// 5MB buffer
			const fiveMB = 5 * MB
			const buffer = new Uint8Array(fiveMB)
			const parts: R2UploadedPart[] = []
			let partNumber = 1
			let offset = 0

			const uploadBuffer = async (data: Uint8Array) => {
				const part = await out.uploadPart(partNumber, data)
				parts.push(part)
				partNumber++
			}

			for (const chunk of generateSnapshotChunks(snapshot)) {
				let remainingChunk = chunk

				while (remainingChunk.byteLength > 0) {
					const spaceLeft = fiveMB - offset
					const chunkToAdd = remainingChunk.subarray(
						0,
						Math.min(spaceLeft, remainingChunk.byteLength)
					)

					buffer.set(chunkToAdd, offset)
					offset += chunkToAdd.byteLength

					// If buffer is full, upload it
					if (offset >= fiveMB) {
						await uploadBuffer(buffer.subarray(0, offset))
						offset = 0
					}

					remainingChunk = remainingChunk.subarray(chunkToAdd.byteLength)
				}
			}
			if (offset > 0) {
				await uploadBuffer(buffer.subarray(0, offset))
			}

			const result = await out.complete(parts)
			if (result) {
				return result.size / MB
			}
			return null
		} catch (e) {
			await out.abort()
			throw e
		}
	}

	private async _uploadSnapshotToBucketSimple(
		bucket: R2Bucket,
		snapshot: RoomSnapshot,
		key: string,
		customMetadata: Record<string, string>
	) {
		const serialized = JSON.stringify(snapshot)
		const result = await bucket.put(key, serialized, { customMetadata })
		if (result) {
			return result.size / MB
		}

		return null
	}

	/**
	 * Durable outbox for comment persistence. Postgres is the sole durable store for comment
	 * records; the DO's SQLite is the room's working copy. Each committed diff appends the touched
	 * comment record ids (comment, thread, or reaction) here (same-task with the commit, so the output gate
	 * flushes them together), and the drain pushes the records' current state to Postgres. The
	 * drain itself also appends: when the author-cascade prune (below) empties a thread, the
	 * pruned thread's id is outboxed so a follow-up drain deletes its Postgres row through this
	 * same acked path.
	 * Delivery is at-least-once: an entry's outbox row is only removed once its push to Postgres
	 * has actually succeeded, so a row that fails (including its row-by-row retry) stays queued
	 * and is retried on the next commit, the next throttled persist, or the drain kicked when
	 * storage loads on DO wake (see getStorage). A row that keeps failing stays queued
	 * indefinitely and keeps reporting via reportError on every drain — that's the visibility
	 * mechanism for a stuck row. Two exceptions clear without a successful push: a comment whose
	 * author's account was deleted (authorId FK violation — Postgres already cascaded the row
	 * away, so the drain prunes the record from the room instead of retrying; see
	 * drainCommentOutbox), and malformed/unknown outbox ids, where retrying can't help.
	 */
	private ensureCommentOutbox() {
		this.ctx.storage.sql.exec(
			'CREATE TABLE IF NOT EXISTS comment_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, recordId TEXT NOT NULL)'
		)
	}

	private enqueueCommentChanges(diff: TLSyncForwardDiff<TLRecord>) {
		const ids: string[] = []
		for (const put of Object.values(diff.puts)) {
			const record = (Array.isArray(put) ? put[1] : put) as { id: string }
			if (isCommentRecordId(record.id)) ids.push(record.id)
		}
		for (const id of diff.deletes) {
			if (isCommentRecordId(id)) ids.push(id)
		}
		this.enqueueCommentRecordIds(ids)
	}

	private enqueueCommentRecordIds(ids: string[]): Promise<void> {
		if (ids.length === 0) return Promise.resolve()
		this.ensureCommentOutbox()
		for (const id of ids) {
			this.ctx.storage.sql.exec('INSERT INTO comment_outbox (recordId) VALUES (?)', id)
		}
		return this.drainCommentOutbox()
	}

	/**
	 * Of a drain's planned mention reconciles, the ones whose comment this file actually owns.
	 *
	 * The comment upserts are fileId-guarded, so a record pushed under an id Postgres attributes to
	 * another file updates nothing — but it does so without erroring, so it still arrives here as a
	 * reconcile target. comment_mention is keyed on commentId alone, so reconciling one of those
	 * would rewrite the owning file's mention rows: the very thing the guard prevented on the comment
	 * row itself. A clock-guarded no-op replay still owns its comment, so filtering here can't strand
	 * a reconcile that an earlier crashed drain left undone.
	 */
	private async keepOwnedMentionReconciles<T extends { commentId: string }>(
		reconciles: T[],
		fileId: string
	): Promise<T[]> {
		if (reconciles.length === 0) return reconciles
		const owned = new Set(
			(
				await this.db
					.selectFrom('comment')
					.select('id')
					.where(
						'id',
						'in',
						reconciles.map((r) => r.commentId)
					)
					.where('fileId', '=', fileId)
					.execute()
			).map((row) => row.id)
		)
		return reconciles.filter((r) => owned.has(r.commentId))
	}

	/**
	 * Push every outboxed record's current state to Postgres. The outbox stores only ids; whether
	 * an id is an upsert or a delete is decided by its presence in the object lane at drain time
	 * (see planCommentDrain), so multiple edits coalesce and a create-then-delete nets out to a
	 * delete. Upserts are clock-guarded: a replayed push (same lastChangedClock) updates nothing,
	 * producing no WAL entry and therefore no Zero replication churn.
	 *
	 * Each drain is bounded to the outbox high-water mark captured synchronously at SCHEDULE time,
	 * not at execution time: entries enqueued while the drain sat in the queue are left for their
	 * own drain (scheduled at enqueue, so its bound covers them). This is what lets the restore
	 * handler wipe the lane and delete the file's Postgres rows without a stale queued drain
	 * upserting — and clearing the outbox entry of — a comment committed after the wipe, which
	 * the restore's fileId-wide delete would then remove from Postgres with no retry left.
	 */
	private drainCommentOutbox(): Promise<void> {
		this.ensureCommentOutbox()
		// sql.exec is synchronous, so the bound is captured before anything else can enqueue.
		const drainBound = Number(
			this.ctx.storage.sql
				.exec('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM comment_outbox')
				.toArray()[0].maxSeq
		)
		return this._objectPushQueue
			.push(async () => {
				const entries = this.ctx.storage.sql
					.exec('SELECT seq, recordId FROM comment_outbox WHERE seq <= ? ORDER BY seq', drainBound)
					.toArray() as { seq: number; recordId: string }[]
				if (entries.length === 0) return

				const storage = await this.getStorage()
				assert(storage instanceof SQLiteSyncStorage, 'storage must be a SQLiteSyncStorage')
				// Targeted reads, not a full snapshot: each lane read is a SELECT + JSON.parse, so
				// snapshotting would make every drain O(all comments). Both reads run synchronously
				// here, before any await, so `lane` keeps its snapshot semantics.
				const lane = new Map(
					storage
						.getObjectsByIds(entries.map((e) => e.recordId))
						.map((doc) => [doc.state.id as string, doc])
				)
				const fileId = this.documentInfo.slug
				// planCommentDrain checks each outboxed reaction's parent comment against the lane, and
				// a parent needn't be outboxed itself (reacting doesn't touch the comment) — so fetch
				// those too, still before any await.
				const parentCommentIds = new Set<string>()
				for (const doc of lane.values()) {
					if (!isCommentReactionId(doc.state.id as string)) continue
					const { commentId } = doc.state as TLCommentReaction
					if (commentId && !lane.has(commentId)) parentCommentIds.add(commentId)
				}
				for (const doc of storage.getObjectsByIds(parentCommentIds)) {
					lane.set(doc.state.id as string, doc)
				}

				const {
					threadUpserts,
					commentUpserts,
					reactionUpserts,
					threadDeletes,
					commentDeletes,
					reactionDeletes,
					unknownIds,
					orphanedReactionIds,
				} = planCommentDrain(entries, lane, fileId)
				// The prune predicate below asks `lane.has(threadId)`, and a parent thread needn't be
				// outboxed itself — so fetch those too, still before any await.
				const parentThreadIds = new Set<string>()
				for (const row of commentUpserts) {
					if (!lane.has(row.threadId)) parentThreadIds.add(row.threadId)
				}
				for (const doc of storage.getObjectsByIds(parentThreadIds)) {
					lane.set(doc.state.id as string, doc)
				}
				if (orphanedReactionIds.length > 0) {
					// The parent comment isn't in this room, so the reaction can never render here — and
					// must not reach Postgres under this file's id, because comment_reaction is joined to
					// a comment by commentId, so the row would surface on whichever file does own that
					// comment. Prune it from the lane the way an FK-violating reaction prunes below; its
					// outbox entry clears normally, since neither a deleted parent nor a forged one
					// resolves on a retry.
					storage.transaction((txn) => {
						for (const id of orphanedReactionIds) txn.delete(id as TLRecord['id'])
					})
				}
				for (const id of unknownIds) {
					// enqueueCommentChanges only writes comment record ids, so an unknown
					// id means a bug or a corrupted outbox row. Skip it — its entry still clears
					// below (retrying can't help) — and report for visibility.
					this.reportError(new Error(`comment outbox: unknown record id ${JSON.stringify(id)}`))
				}

				// The upsert builders live in commentRows.ts, where the fileId conflict guard they all
				// carry is documented and unit-tested against the compiled SQL.
				const insertThreadRows = (rows: DB['comment_thread'][]) =>
					upsertCommentThreadRows(this.db, rows).execute()
				const insertCommentRows = (rows: DB['comment'][]) =>
					upsertCommentRows(this.db, rows).execute()
				const insertReactionRows = (rows: DB['comment_reaction'][]) =>
					upsertCommentReactionRows(this.db, rows).execute()

				// Thread upserts before comment upserts (comment.threadId FK); comment deletes
				// before thread deletes is not required (thread deletes cascade), but keep the
				// batch → row-by-row fallback so one bad row doesn't drop the whole batch. Rows that fail both the
				// batch insert and their individual retry are reported back (by record id) so the
				// caller can keep their outbox entries queued instead of deleting them. Rows whose
				// error matches `shouldPrune` are returned separately instead: they are not
				// reported as failures and their outbox entries clear normally.
				const runBatchWithFallback = async <R extends { id: string }>(
					rows: R[],
					insert: (rows: R[]) => Promise<unknown>,
					// Called with the offending row on the row-by-row pass, and without one for the
					// batch error (where it only decides whether to report — the per-row pass
					// attributes the failure properly). Taking the row lets a predicate that can't
					// judge an error in isolation — see the comment thread-FK case — look at what
					// was actually being written.
					shouldPrune?: (error: unknown, row?: R) => boolean
				): Promise<{ failedIds: string[]; prunedIds: string[] }> => {
					const failedIds: string[] = []
					const prunedIds: string[] = []
					if (rows.length === 0) return { failedIds, prunedIds }
					try {
						await insert(rows)
						return { failedIds, prunedIds }
					} catch (batchError) {
						// A prunable batch error isn't a generic failure — the row-by-row pass below
						// attributes it to the specific rows.
						if (!shouldPrune?.(batchError)) {
							this.reportError(batchError)
						}
						for (const row of rows) {
							try {
								await insert([row])
							} catch (rowError) {
								if (shouldPrune?.(rowError, row)) {
									prunedIds.push(row.id)
									continue
								}
								failedIds.push(row.id)
								this.logEvent({ type: 'room', name: 'failed_persist_comments_to_db' })
								this.reportError(rowError)
							}
						}
						return { failedIds, prunedIds }
					}
				}
				// The drain never hard-deletes comment-lane rows — the only hard deletes are
				// Postgres-side cascades (user-account deletion via /admin, file deletion, version
				// restore). Clients never hard-delete either (deletion is the isDeleted flag), so
				// a lane-absent comment here is a stale outbox entry for a record a prune already
				// removed from the lane; stamp its row soft-deleted. Idempotent, so at-least-once
				// replays and already-stamped rows are no-ops.
				// The stamped rows' thread ids feed the emptied-thread prune below: a thread whose
				// last comment just went has no surface left and must not linger in the lane.
				let deletedCommentThreadIds = new Set<string>()
				if (commentDeletes.length > 0) {
					const deletedRows = await this.db
						.updateTable('comment')
						.set({ isDeleted: true })
						.where('id', 'in', commentDeletes)
						.where('fileId', '=', fileId)
						.returning('threadId')
						.execute()
					deletedCommentThreadIds = new Set(deletedRows.map((row) => row.threadId))
				}
				const failedIds = new Set<string>()
				// A thread upsert failing its file FK can never succeed on retry — the file is gone,
				// or the room's slug was never a file row at all. Prune it like an author cascade
				// rather than leaving the entry to fail on every drain for the life of the room.
				const threadResult = await runBatchWithFallback(
					threadUpserts,
					insertThreadRows,
					isCommentThreadFkViolation
				)
				for (const id of threadResult.failedIds) {
					failedIds.add(id)
				}
				// A comment upsert failing the authorId FK means the author's user account was
				// deleted: Postgres cascaded their comment rows away (ON DELETE CASCADE) while this
				// warm room still holds the records. Retrying can never succeed, so mirror the
				// cascade into the room instead: prune the records below and let their outbox
				// entries clear normally (the Postgres row being absent is already the desired end
				// state). Threads the prune leaves without any comments are pruned too — an
				// emptied thread never renders (clients hide threads with no comments), so an
				// author-cascade must not leave ghost records behind. Thread rows in
				// Postgres are not touched here: comment_thread has no user FK (by design, so the
				// cascade can't race the room), so the pruned thread ids are re-outboxed and a
				// follow-up drain stamps the rows soft-deleted through the normal at-least-once
				// acked path.
				// Also prune a comment whose parent can never exist: its file is gone, or its thread
				// was vetoed by the authorizer / forged by a client, so retrying is an unbounded
				// loop rather than eventual consistency.
				//
				// A thread-FK failure alone doesn't prove that, though. Threads upsert before
				// comments in this same drain, so a thread whose own upsert just failed
				// transiently (timeout, serialization failure) also fails its comments' FK — and
				// that thread is still queued to retry. Pruning there would delete a live comment
				// moments before its parent lands, and the retry would then have nothing to attach.
				// So only prune when the thread is absent from the room's lane, which is what
				// "vetoed or never existed" actually looks like. `lane` is a snapshot taken at the
				// top of the drain, so the later prunes below can't shift this decision.
				const commentResult = await runBatchWithFallback(
					commentUpserts,
					insertCommentRows,
					(error, row) => {
						if (isCommentAuthorFkViolation(error) || isCommentFileFkViolation(error)) return true
						if (!isCommentThreadIdFkViolation(error)) return false
						// No row: the batch-level call, which only suppresses the duplicate report.
						if (!row) return true
						return !lane.has(row.threadId)
					}
				)
				for (const id of commentResult.failedIds) {
					failedIds.add(id)
				}
				// Reactions after comments (comment_reaction.commentId FK). A reaction whose comment
				// or reacting user has since been deleted can never insert, so it prunes like an
				// author-cascaded comment rather than retrying forever.
				const reactionResult = await runBatchWithFallback(
					reactionUpserts,
					insertReactionRows,
					isCommentReactionFkViolation
				)
				for (const id of reactionResult.failedIds) {
					failedIds.add(id)
				}
				// A reaction pruned by an FK violation (its comment/thread/user was deleted and
				// Postgres cascaded the row away) must also leave the warm room's SQLite, or it
				// lingers as a ghost the way an author-cascaded comment would (see the comment prune
				// below). Reactions have no dependent records, so this needs no thread-emptying pass.
				if (reactionResult.prunedIds.length > 0) {
					storage.transaction((txn) => {
						for (const id of reactionResult.prunedIds) txn.delete(id as TLRecord['id'])
					})
				}
				// Same for a thread pruned by its file FK: the file is gone, so Postgres has already
				// cascaded the thread (and its comments) away. Without this the lane keeps records
				// for a file that no longer exists, which is exactly the ghost state the reaction
				// and comment prunes exist to avoid. Its comments fail `comment_file_id_fkey` in
				// the same drain and prune through their own path, so no dependent sweep is needed
				// here.
				if (threadResult.prunedIds.length > 0) {
					storage.transaction((txn) => {
						for (const id of threadResult.prunedIds) txn.delete(id as TLRecord['id'])
					})
				}
				// Un-reacting removes the record, so a lane-absent reaction is a real delete — unlike
				// comments and threads, reactions have no soft-delete recovery story of their own.
				if (reactionDeletes.length > 0) {
					await this.db
						.deleteFrom('comment_reaction')
						.where('id', 'in', reactionDeletes)
						.where('fileId', '=', fileId)
						.execute()
				}
				// Lane-absent threads get the stamp treatment: stamp, never delete — a hard delete
				// would FK-cascade any soft-deleted comment rows still hanging off the thread,
				// destroying the recovery rows. Order vs the upserts doesn't matter here: an id
				// can't be planned as both an upsert (lane-present) and a delete (lane-absent) in
				// one drain.
				if (threadDeletes.length > 0) {
					await this.db
						.updateTable('comment_thread')
						.set({ isDeleted: true })
						.where('id', 'in', threadDeletes)
						.where('fileId', '=', fileId)
						.execute()
				}

				// Reconcile @-mention rows for every comment row that made it to Postgres, so the
				// notifications query can filter "comments that mention me" server-side (mentions
				// live inside the body JSON, out of ZQL's reach). The write is idempotent — delete
				// rows the body no longer mentions, insert the rest with ON CONFLICT DO NOTHING —
				// so clock-guarded no-op replays cause no WAL churn. A mention insert failing its
				// user FK (mentioned account deleted, or a bogus id) is skipped for good; any other
				// failure marks the comment failed so its outbox entry stays queued and the next
				// drain retries the reconcile. Soft-deleted comments keep their mention rows; the
				// rows are inert because every query filters the comment itself on isDeleted.
				//
				// On top of the idempotency, the reconciles share one multi-comment delete and one
				// multi-row insert per drain instead of paying 1-2 sequential statements per comment.
				const plannedReconciles = planMentionReconciles(
					commentUpserts.filter(
						(row) => !failedIds.has(row.id) && !commentResult.prunedIds.includes(row.id)
					)
				)
				if (plannedReconciles.length > 0) {
					// What the catch below marks failed. Resolving ownership is itself fallible, so this
					// has to name every planned comment, not just the ones that turn out to be ours.
					const changedCommentIds = plannedReconciles.map((r) => r.commentId)
					const mentionFailedIds = new Set<string>()
					try {
						// Inside the try: a transient failure here fails these comments and lets the next
						// drain retry them. Outside it, it would throw past the prunes, the emptied-thread
						// re-outboxing and the outbox clear below, stranding a whole drain's bookkeeping
						// over one record's worth of trouble.
						const mentionReconciles = await this.keepOwnedMentionReconciles(
							plannedReconciles,
							fileId
						)
						const ownedCommentIds = mentionReconciles.map((r) => r.commentId)
						const desiredRows = mentionReconciles.flatMap(({ commentId, userIds }) =>
							userIds.map((userId) => ({ commentId, userId }))
						)
						if (ownedCommentIds.length > 0) {
							// One statement drops every stale row across the batch: rows belonging to a
							// reconciling comment whose desired set no longer contains them. Comments whose
							// set emptied contribute no desired pair, so all their rows qualify.
							let deleteStale = this.db
								.deleteFrom('comment_mention')
								.where('commentId', 'in', ownedCommentIds)
							if (desiredRows.length > 0) {
								deleteStale = deleteStale.where((eb) =>
									eb(
										eb.refTuple('commentId', 'userId'),
										'not in',
										desiredRows.map((row) => eb.tuple(row.commentId, row.userId))
									)
								)
							}
							await deleteStale.execute()
							if (desiredRows.length > 0) {
								try {
									await this.db
										.insertInto('comment_mention')
										.values(desiredRows)
										.onConflict((oc) => oc.columns(['commentId', 'userId']).doNothing())
										.execute()
								} catch (batchError) {
									if (!isCommentMentionFkViolation(batchError)) throw batchError
									// One row's FK failure aborts the whole batch insert; retry row-by-row so
									// the valid mentions land and only the FK-violating ones are skipped.
									for (const row of desiredRows) {
										try {
											await this.db
												.insertInto('comment_mention')
												.values(row)
												.onConflict((oc) => oc.columns(['commentId', 'userId']).doNothing())
												.execute()
										} catch (rowError) {
											if (!isCommentMentionFkViolation(rowError)) {
												// A non-FK row failure fails only its own comment — the rest of
												// the batch keeps its at-least-once progress.
												mentionFailedIds.add(row.commentId)
												this.reportError(rowError)
											}
										}
									}
								}
							}
						}
					} catch (error) {
						// The shared delete (or a non-FK batch-insert error) failed: every comment in
						// the batch retries on the next drain, exactly as the per-comment path did.
						for (const commentId of changedCommentIds) {
							mentionFailedIds.add(commentId)
						}
						this.reportError(error)
					}
					for (const commentId of mentionFailedIds) {
						failedIds.add(commentId)
						this.logEvent({ type: 'room', name: 'failed_persist_comments_to_db' })
					}
				}

				// Only once the comment is in Postgres, which is where the agent's read_page_comments
				// will look for it. Not awaited: a slow endpoint must not hold up the drain.
				const deliverable = commentUpserts.filter(
					(row) => !failedIds.has(row.id) && !commentResult.prunedIds.includes(row.id)
				)
				this.ctx.waitUntil(
					this.deliverCommentMentionEvents(deliverable).catch((error) => this.reportError(error))
				)

				let didPruneThreads = false
				if (commentResult.prunedIds.length > 0) {
					this.logEvent({ type: 'room', name: 'comment_author_deleted_prune' })
				}
				if (commentResult.prunedIds.length > 0 || deletedCommentThreadIds.size > 0) {
					// Remove the author-cascade-pruned records from the room's storage so it stops
					// carrying rows Postgres already cascaded away. Deleting through the shared
					// storage handle is the sanctioned server-side mutation path: a live room
					// subscribes to storage.onChange and broadcasts external transactions to its
					// sessions, so connected clients see the records disappear; a closed room needs
					// no broadcast, but the prune must still run — the warm DO SQLite outlives the
					// room, and loadStorage short-circuits Postgres rehydration when SQLite is
					// already initialized, so skipping it would keep the deleted author's comments
					// alive forever. The delete does not re-enqueue outbox entries
					// (onCommittedChanges only fires for client pushes), so this can't loop; a
					// crash between here and the outbox clear below just replays the prune on the
					// next drain (the ids are then lane-absent, taking the no-op Postgres delete
					// path).
					const { prunedThreadIds, prunedReactionIds } = storage.transaction((txn) => {
						// Emptied-thread candidates: threads whose comments this drain stamped
						// deleted, plus each cascade-pruned comment's threadId (collected, with the
						// comment ids themselves, from the transaction's own reads before deleting it
						// — prunedIds are comment ids, not thread ids). Never all lane threads: a
						// brand-new thread whose first comment hasn't been pushed yet is also
						// comment-less, and must survive.
						const candidateThreadIds = new Set<string>(deletedCommentThreadIds)
						const prunedCommentIds = new Set<string>()
						for (const id of commentResult.prunedIds) {
							const record = txn.get(id as TLRecord['id'])
							if (record?.typeName === 'comment') {
								candidateThreadIds.add(record.threadId)
								prunedCommentIds.add(id)
							}
							txn.delete(id as TLRecord['id'])
						}
						// Threads left without any comments have no surface (clients hide them), so
						// prune them rather than leaking a hidden record to every future session.
						// The emptiness check runs on this transaction's own read surface, not the
						// drain's earlier lane snapshot, so a reply committed after that snapshot
						// keeps its thread alive.
						const deletedThreadIds: string[] = []
						for (const threadId of findEmptiedCommentThreads(candidateThreadIds, txn)) {
							// A lane-absent thread was already pruned (soft-delete or an earlier
							// drain); whatever pruned it owns its Postgres row.
							if (txn.get(threadId as TLRecord['id']) === undefined) continue
							txn.delete(threadId as TLRecord['id'])
							deletedThreadIds.push(threadId)
						}
						// Reactions on a pruned comment must go too, or they ghost in the warm room
						// pointing at a comment that no longer exists. Unlike threads we do NOT outbox
						// these or issue a Postgres delete: comment_reaction.commentId is ON DELETE
						// CASCADE, so Postgres already dropped the rows when the comment row went — this
						// only catches the room's SQLite up.
						const deletedReactionIds = findOrphanedReactions(prunedCommentIds, txn)
						for (const id of deletedReactionIds) {
							txn.delete(id as TLRecord['id'])
						}
						return { prunedThreadIds: deletedThreadIds, prunedReactionIds: deletedReactionIds }
					}).result
					if (prunedReactionIds.length > 0) {
						this.logEvent({ type: 'room', name: 'comment_reaction_orphan_prune' })
					}
					if (prunedThreadIds.length > 0) {
						this.logEvent({ type: 'room', name: 'comment_thread_emptied_prune' })
						// Outbox the pruned thread ids instead of stamping their Postgres rows
						// directly: the follow-up drain (kicked below, after this drain's
						// bookkeeping) sees them lane-absent and stamps them soft-deleted through
						// the normal crash-safe at-least-once path. These inserts get seqs above
						// this drain's bound, so the outbox clear below can't remove them.
						for (const id of prunedThreadIds) {
							this.ctx.storage.sql.exec('INSERT INTO comment_outbox (recordId) VALUES (?)', id)
						}
						didPruneThreads = true
					}
				}

				// Records whose soft-delete flag just reached Postgres are pruned from the room's
				// lane: a thread takes its comments with it, a comment goes alone — and a thread
				// left without any comments follows (see below). Postgres keeps the rows
				// (recovery, and the Zero queries filter on isDeleted); the room and its clients
				// drop the records for real — the warm DO SQLite outlives every reload, so without
				// this prune a deleted record would keep syncing to new sessions (hidden only by
				// client-side filtering) until the SQLite is lost. Lane deletes here don't
				// re-enqueue outbox entries (onCommittedChanges only fires for client pushes), so
				// the Postgres rows survive. A crash before this prune just leaves the flagged
				// records in the lane — harmless (clients hide them) and cleaned up by the next
				// drain that touches the record or the next cold load's filter.
				const softDeletedThreadIds = threadUpserts
					.filter((row) => row.isDeleted && !failedIds.has(row.id))
					.map((row) => row.id)
				const softDeletedCommentIds = commentUpserts
					.filter(
						(row) =>
							row.isDeleted && !failedIds.has(row.id) && !commentResult.prunedIds.includes(row.id)
					)
					.map((row) => row.id)
				if (softDeletedThreadIds.length > 0 || softDeletedCommentIds.length > 0) {
					this.logEvent({ type: 'room', name: 'comment_soft_delete_prune' })
					// Records this drain has NOT accounted for must survive the cascade sweep: a
					// reply committed after this drain's bound (during the awaits above) has an
					// outbox entry a later drain owns, and its row may not be in Postgres yet.
					// Sweeping it from the lane would turn that entry into a no-op stamp of a row
					// that was never inserted, losing the reply's recovery row. Left in the lane,
					// the next drain upserts it — the stamped thread row still exists as its FK
					// parent — and the cold load's thread filter keeps it out of future rooms.
					const inFlightIds = new Set(
						this.ctx.storage.sql
							.exec('SELECT DISTINCT recordId FROM comment_outbox WHERE seq > ?', drainBound)
							.toArray()
							.map((row) => row.recordId as string)
					)
					const { emptiedThreadIds, orphanedReactionIds } = storage.transaction((txn) => {
						const prunedThreadIds = new Set<string>()
						for (const id of softDeletedThreadIds) {
							if (txn.get(id as TLRecord['id']) === undefined) continue // already pruned
							if (inFlightIds.has(id)) continue // updated mid-drain; the next drain re-prunes
							txn.delete(id as TLRecord['id'])
							prunedThreadIds.add(id)
						}
						// Each pruned comment's threadId (read before deleting it) is an
						// emptied-thread candidate below. Candidates come only from threads that
						// just lost a comment, so a brand-new thread awaiting its first comment is
						// never touched — same protection as the author-cascade prune.
						const candidateThreadIds = new Set<string>()
						const prunedCommentIds = new Set<string>()
						for (const id of softDeletedCommentIds) {
							const record = txn.get(id as TLRecord['id']) as unknown as TLComment | undefined
							if (record === undefined) continue // already pruned
							if (inFlightIds.has(id)) continue // updated mid-drain; the next drain re-prunes
							if (record.typeName === 'comment') {
								candidateThreadIds.add(record.threadId)
							}
							txn.delete(id as TLRecord['id'])
							prunedCommentIds.add(id)
						}
						if (prunedThreadIds.size > 0) {
							// Materialize the id scan before deleting: comment ids are typeName-prefixed,
							// so non-comment records are skipped without being read.
							for (const key of [...txn.keys()]) {
								if (!isCommentId(key)) continue
								if (inFlightIds.has(key)) continue // committed mid-drain; a later drain owns it
								const id = key as string as TLRecord['id']
								const record = txn.get(id) as unknown as TLComment | undefined
								if (record?.threadId !== undefined && prunedThreadIds.has(record.threadId)) {
									txn.delete(id)
									prunedCommentIds.add(id)
								}
							}
						}
						// A thread whose last live comment just stamped away has no surface left and
						// nobody who could ever delete it (clients hide comment-less threads, menu
						// included), so prune it here rather than leaking a hidden record to every
						// future session. The emptiness check runs on this transaction's read
						// surface: an in-flight reply, a failed upsert, or a stamped comment
						// deferred above is still in the lane and keeps its thread alive — that
						// drain re-prunes and re-checks, so the cleanup converges instead of racing.
						const emptied: string[] = []
						for (const threadId of findEmptiedCommentThreads(candidateThreadIds, txn)) {
							// Lane-absent thread: already pruned (stamped above, or an earlier
							// drain); whatever pruned it owns its Postgres row.
							if (txn.get(threadId as TLRecord['id']) === undefined) continue
							txn.delete(threadId as TLRecord['id'])
							emptied.push(threadId)
						}
						// Reactions on a pruned comment leave the lane with it, or they ghost in the
						// warm room pointing at a comment that's gone. Their Postgres rows stay put:
						// the comment row still exists (soft-deleted, no cascade fired), the cold
						// load only seeds reactions whose comment seeds, and if the comment is ever
						// recovered its reactions come back with it.
						const orphaned = findOrphanedReactions(prunedCommentIds, txn)
						for (const id of orphaned) {
							txn.delete(id as TLRecord['id'])
						}
						return { emptiedThreadIds: emptied, orphanedReactionIds: orphaned }
					}).result
					if (orphanedReactionIds.length > 0) {
						this.logEvent({ type: 'room', name: 'comment_reaction_orphan_prune' })
					}
					if (emptiedThreadIds.length > 0) {
						this.logEvent({ type: 'room', name: 'comment_thread_emptied_prune' })
						// Re-outbox the emptied thread ids: the follow-up drain sees them lane-absent
						// and stamps their rows soft-deleted through the normal crash-safe
						// at-least-once path, so the rows stop re-seeding future rooms as live
						// threads. These inserts get seqs above this drain's bound, so the outbox
						// clear below can't remove them.
						for (const id of emptiedThreadIds) {
							this.ctx.storage.sql.exec('INSERT INTO comment_outbox (recordId) VALUES (?)', id)
						}
						didPruneThreads = true
					}
				}

				// Keep entries queued for any record that failed to push (they'll be retried on the
				// next drain); only the entries that made it to Postgres are removed. Only entries
				// within this drain's bound are touched — later entries belong to their own drain.
				const toClear = outboxEntriesToClear(entries, failedIds)
				if (toClear.clearAll) {
					this.ctx.storage.sql.exec('DELETE FROM comment_outbox WHERE seq <= ?', drainBound)
				} else {
					for (const seq of toClear.seqs) {
						this.ctx.storage.sql.exec('DELETE FROM comment_outbox WHERE seq = ?', seq)
					}
				}

				if (didPruneThreads) {
					// Kick a follow-up drain for the thread ids outboxed by the prune above (their
					// seqs are past this drain's bound, so this drain never touches them). Calling
					// from inside the currently-running queue task is safe: ExecutionQueue.push only
					// appends while a task is executing (run() early-returns on `running`), so the
					// follow-up starts after this task returns — never synchronously re-entering it.
					this.drainCommentOutbox()
				}
			})
			.catch((e) => {
				this.logEvent({ type: 'room', name: 'failed_persist_comments_to_db' })
				this.reportError(e)
			})
	}

	protected reportError(e: unknown, extras?: Record<string, unknown>) {
		try {
			// eslint-disable-next-line @typescript-eslint/no-deprecated
			this.sentry?.withScope((scope) => {
				scope.setExtra('slug', this._documentInfo?.slug)
				if (extras) scope.setExtras(extras)
				// eslint-disable-next-line @typescript-eslint/no-deprecated
				this.sentry?.captureException(e)
			})
		} catch (_e) {
			// Callers report from cleanup paths and from outside their own try blocks, so reporting
			// must never be the thing that throws and skip the cleanup it was added to protect.
		}
		console.error(e)
	}

	async appFileRecordCreated(file: TlaFile) {
		// Seed the cache for a cold DO but never clobber a fresher row, and never null it on
		// failure: loadFromDatabase's createSource check reads it across an async gap, and a
		// mid-flight null would seed a from-source duplicate as an empty room. Retries stay
		// honest without a cache reset because getRoom() never caches a rejection.
		if (!this._fileRecordCache) this._fileRecordCache = file

		if (!this._documentInfo) {
			this.setDocumentInfo({ slug: file.id, isApp: true, deleted: false })
		}
		try {
			await this.reportIfEffectStalls(this.getRoom(), file, 'insert')
		} catch (e) {
			if (shouldSkipMissingRoomEffect(e, file)) {
				console.error('appFileRecordCreated: room not found for deleted file, skipping', e)
				return
			}
			throw e
		}
	}

	async appFileRecordDidUpdate(file: TlaFile) {
		if (!file) {
			console.error('file record updated but no file found')
			return
		}
		this._fileRecordCache = file
		if (!this._documentInfo) {
			this.setDocumentInfo({ slug: file.id, isApp: true, deleted: false })
		}

		try {
			await this.reportIfEffectStalls(this.updateRoomForFileRecord(file), file, 'update')
		} catch (e) {
			if (shouldSkipMissingRoomEffect(e, file)) {
				console.error('appFileRecordDidUpdate: room not found for deleted file, skipping', e)
				return
			}
			throw e
		}
	}

	private async updateRoomForFileRecord(file: TlaFile) {
		const storage = await this.getStorage()
		// if the app file record updated, it might mean that the file name changed
		storage.transaction((txn) => {
			const documentRecord = txn.get(TLDOCUMENT_ID) as TLDocument
			if (documentRecord.name !== file.name) {
				txn.set(TLDOCUMENT_ID, { ...documentRecord, name: file.name })
			}
		})

		const room = await this.getRoom()

		// if the app file record updated, it might mean that the sharing state was updated
		// in which case we should kick people out or change their permissions
		//
		// Only `edit` links grant guests canvas write; anything else fails closed. A tier change
		// flips `isReadonly`, and the reconnect refreshes the session state the comment
		// authorizers gate on — so comparing the readonly lane alone covers both.
		const roomIsReadOnlyForGuests = file.shared && file.sharedLinkType !== 'edit'

		for (const session of room.getSessions()) {
			if (file.isDeleted) {
				room.closeSession(session.sessionId, TLSyncErrorCloseEventReason.NOT_FOUND)
				continue
			}

			const canAccessFiles = async () => {
				const role = await getRole(this.db, session.meta.userId, file.owningGroupId)
				return can(role, 'accessFiles')
			}

			if (!file.shared) {
				if (!(await canAccessFiles())) {
					room.closeSession(session.sessionId, TLSyncErrorCloseEventReason.FORBIDDEN)
				}
			} else if (session.isReadonly !== roomIsReadOnlyForGuests) {
				if (!(await canAccessFiles())) {
					// not passing a reason means they will try to reconnect
					room.closeSession(session.sessionId)
				}
			}
		}
	}

	async appFileRecordDidDelete({ id, publishedSlug }: Pick<TlaFile, 'id' | 'publishedSlug'>) {
		if (this._documentInfo?.deleted) return

		this._fileRecordCache = null

		// prevent new connections while we clean everything up. Fall back to the argument for the
		// slug (an app file's slug is its id): a never-initialized room has no documentInfo, and
		// delete must stay terminal for any DO state instead of tripping the asserting getter.
		this.setDocumentInfo({ slug: this._documentInfo?.slug ?? id, isApp: true, deleted: true })

		await this.executionQueue.push(async () => {
			await this.closeAllSocketsForDelete()
			// setting _room to null will prevent any further persists from going through
			this._room = null
			this.dropBootTimings()
			// The cached storage handle points at SQLite that deleteAll() drops below.
			this._storage = null
			// delete should be handled by the delete endpoint now

			// A row from a partially-created file can lack a publishedSlug; there are no
			// published artifacts to clean up in that case.
			if (publishedSlug) {
				// Delete published slug mapping
				await this.env.SNAPSHOT_SLUG_TO_PARENT_SLUG.delete(publishedSlug)

				// remove published files
				const publishedPrefixKey = getR2KeyForRoom({
					slug: `${id}/${publishedSlug}`,
					isApp: true,
				})

				await deleteAllObjectsWithPrefix(this.env.ROOM_SNAPSHOTS, publishedPrefixKey)
			}

			// remove edit history
			const r2Key = getR2KeyForRoom({ slug: id, isApp: true })
			// Each list page and delete batch is its own queued operation: the sweep runs every
			// bucket concurrently, and unqueued beside two asset copies that is over the
			// six-connection budget.
			await deleteAllVersions({
				chainBucket: this.env.ROOMS_HISTORY,
				legacyBucket: this.env.ROOMS_HISTORY_EPHEMERAL,
				coldBucket: this.env.ROOMS_HISTORY_COLD,
				roomKey: r2Key,
				schedule: (op) => this.addR2Operation('version_chain_delete', op),
			})

			// remove main file
			await this.env.ROOMS.delete(r2Key)

			// The board's thumbnails go with it. Both keys, because they are kept for different reasons
			// and neither reason survives a hard delete: the file-keyed image is deliberately *not*
			// deleted when a board is unshared (it stays useful behind auth, and resharing makes it an
			// immediate hit), and the published-slug one only goes when the board is unpublished. Nothing
			// else would ever remove either — `og/…` keys carry no version, so each board owns exactly one
			// object, in a bucket with no lifecycle rule to sweep it. The render token record is dropped
			// for the same reason. MCP screenshots need no equivalent: their keys carry a content version
			// and their bucket has an expiration rule.
			await deleteBoardThumbnails(this.env, { fileId: id, publishedSlug })

			// finally clear storage so we don't keep the data around. deleteAll() leaves alarms
			// alone, and a pending og-render alarm would fire on an object whose documentInfo it
			// just erased.
			await this.ctx.storage.deleteAlarm()
			await this.ctx.storage.deleteAll()
		})
	}

	/**
	 * @internal
	 * Best-effort by default: a failed persist here just means callers fall back to the
	 * last-persisted snapshot, as before. Pass `{ throwOnFailure: true }` only for callers that
	 * must not act on stale data (e.g. publishSnapshot reads the R2 blob straight after this
	 * resolves, so a swallowed failure there would publish a stale snapshot).
	 */
	async awaitPersist(opts?: { throwOnFailure?: boolean }) {
		if (!this._documentInfo) return
		await this.persistToDatabase(opts?.throwOnFailure ? { throwOnFailure: true } : undefined)
	}

	// Report-only watchdog for outbox effect RPCs: fires just under the drain's 30s effect
	// timeout so Sentry gets the cause before the drain bumps the row as a bare timeout.
	// The outbox owns retry semantics — this never rejects or cancels the work.
	private async reportIfEffectStalls<T>(
		work: Promise<T>,
		file: TlaFile,
		command: 'insert' | 'update'
	): Promise<T> {
		const timer = setTimeout(() => {
			const bootStage = this._bootStage
			this.reportError(
				new FileEffectStallError(
					file.id,
					command,
					bootStage?.stage ?? null,
					bootStage ? Date.now() - bootStage.startedAt : null,
					EFFECT_STALL_REPORT_MS
				)
			)
		}, EFFECT_STALL_REPORT_MS)
		try {
			return await work
		} finally {
			clearTimeout(timer)
		}
	}

	private tabRenders = new TabRenderBroker()

	/**
	 * When each user's tab last left because the browser froze it, until one of their tabs connects
	 * again. In memory only: once the object is evicted, the agent hears the board isn't open, which
	 * is what it would have heard before this existed.
	 */
	private suspendedTabRenders = new Map<string, number>()

	/** No tab can take the job: say whether that's because the browser suspended the user's tab. */
	private noTabOutcome(userId: string, now: number): TabRenderResponse {
		const suspendedAt = this.suspendedTabRenders.get(userId)
		return suspendedAt !== undefined && now - suspendedAt < TAB_SUSPENDED_MEMORY_MS
			? { status: 'tab_suspended' }
			: { status: 'no_tab' }
	}

	/** The sockets that could run a tab job. Read off the runtime, so it wakes nothing. */
	private getTabRenderSockets() {
		const sockets: (TabRenderSocket & { isReadonly: boolean })[] = []
		for (const ws of this.ctx.getWebSockets()) {
			const attachment = this.getSocketAttachment(ws)
			if (!attachment?.sessionId || !attachment.tabRenderConnectedAt) continue
			sockets.push({
				sessionId: attachment.sessionId,
				userId: attachment.meta.userId,
				isReadonly: attachment.isReadonly,
				lastSeenAt:
					this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ??
					attachment.tabRenderConnectedAt,
			})
		}
		return sockets
	}

	/** The room, unless it takes too long: see TAB_RENDER_ROOM_TIMEOUT_MS. */
	private getRoomForTabRender() {
		return Promise.race([this.getRoom(), sleep(TAB_RENDER_ROOM_TIMEOUT_MS).then(() => null)])
	}

	/** The same rule `onRequest` applies when it decides whether a socket is read-only. */
	private async canWriteToFile(userId: string) {
		const access = await this.getAppFileRecordWithRole(userId)
		return !!access && getFileRoomAccess(access.file, access.role) === 'write'
	}

	/**
	 * Runs an MCP tool's work in this user's open tabs: a measure or screenshot that would otherwise
	 * start a browser, a batch of ops, or the user's own selection and page.
	 *
	 * Reads the sockets straight off the runtime, so the common answer — nobody has this board open —
	 * neither wakes the room nor loads the document. The room only boots once there is a tab to talk
	 * to, and the promise this returns is what keeps the object awake until the reply route gets here.
	 */
	async requestTabRender(
		userId: string,
		request: TabRenderRequest,
		jobIds: string[]
	): Promise<TabRenderResponse> {
		const batchKey = request.mode === 'apply_ops' ? request.attribution.batchKey : undefined
		if (!batchKey) return this.runTabRender(userId, request, jobIds)
		// Calls with one key run one at a time, from reading the claim to writing what came of it.
		// Otherwise a call acting on a claim it read before an await could send the batch to a tab
		// after another call had freed the claim and sent it to a second tab. In memory is enough: the
		// object can't hibernate while a call waits here.
		const lockKey = batchClaimStorageKey(userId, batchKey)
		const previous = this.batchKeyLocks.get(lockKey) ?? Promise.resolve()
		const run = previous.catch(() => {}).then(() => this.runTabRender(userId, request, jobIds))
		this.batchKeyLocks.set(lockKey, run)
		try {
			return await run
		} finally {
			if (this.batchKeyLocks.get(lockKey) === run) this.batchKeyLocks.delete(lockKey)
		}
	}

	private batchKeyLocks = new Map<string, Promise<TabRenderResponse>>()

	private async runTabRender(
		userId: string,
		request: TabRenderRequest,
		jobIds: string[]
	): Promise<TabRenderResponse> {
		if (!this._documentInfo || this._documentInfo.deleted) return { status: 'no_tab' }
		// Ahead of looking for a tab, so a view-only caller hears that rather than being sent to open one.
		if (request.mode === 'apply_ops' && !(await this.canWriteToFile(userId))) {
			return { status: 'declined', reason: 'read_only' }
		}
		// Ahead of looking for a tab too: a resend is answered from the claim, open tab or not.
		const keyed = request.mode === 'apply_ops' ? await this.getKeyedBatch(userId, request) : null
		let claimant: string | null = null
		if (keyed?.claim) {
			const plan = await this.planClaimedBatch(keyed.claim, keyed)
			if (plan.kind === 'answer') return plan.outcome
			if (plan.kind === 'ask_claimant') claimant = plan.sessionId
			else await this.ctx.storage.delete(keyed.storageKey)
		}

		const isWrite = request.mode === 'apply_ops'
		const sockets = this.getTabRenderSockets()
		const now = Date.now()
		if (claimant && !pickTabRenderSessions(sockets, userId, now).includes(claimant)) {
			return { status: 'declined', reason: 'batch_unresolved' }
		}
		if (pickTabRenderSessions(sockets, userId, now).length === 0) {
			return this.noTabOutcome(userId, now)
		}
		// The tab applies a write as its own session, which is what the room authorizes. The access
		// check above is current, but a session keeps the mode it connected with until it reconnects,
		// so a tab opened before the user could edit has to be reloaded.
		const sessionIds = isWrite
			? pickTabRenderSessions(
					sockets.filter((s) => !s.isReadonly),
					userId,
					now
				)
			: pickTabRenderSessions(sockets, userId, now)
		if (sessionIds.length === 0) return { status: 'reload_needed' }

		const roomStartedAt = Date.now()
		const room = await this.getRoomForTabRender()
		const stats: TabRenderStats = { tabs: 0, roomMs: Date.now() - roomStartedAt, ackMs: -1 }
		if (!room) return { status: 'room_timeout', stats }
		// Ahead of the ownership check below: an await after it would let a session change hands (an
		// account switch on a known session id) before the job and its reply token are sent.
		const hiddenTab = evaluateFlagForUser(
			await getFeatureFlagValue(this.env, 'mcp_hidden_tab'),
			'mcp_hidden_tab',
			userId
		)
		// Only now: sessionIdToWs is filled in as the room boots.
		const deliverable = keepDeliverableTabRenderSessions(sessionIds, userId, (sessionId) => {
			const ws = this.sessionIdToWs.get(sessionId)
			const attachment = ws ? this.getSocketAttachment(ws) : null
			if (!attachment) return null
			return {
				userId: attachment.meta.userId,
				canTabRender: !!attachment.tabRenderConnectedAt && !(isWrite && attachment.isReadonly),
			}
		})
		if (claimant && !deliverable.includes(claimant)) {
			return { status: 'declined', reason: 'batch_unresolved', stats }
		}
		if (deliverable.length === 0) return { ...this.noTabOutcome(userId, now), stats }

		// A ping only says a tab is alive. The user's last pointer activity, from their own tabs'
		// presence, says which one they're in.
		const targets = claimant
			? [claimant]
			: pickTabRenderTargets(request.mode, deliverable, (sessionId) => {
					const presence = room.getSessionSnapshot(sessionId)?.presenceRecord
					return (presence as { lastActivityTimestamp?: number } | null)?.lastActivityTimestamp ?? 0
				}).slice(0, jobIds.length)

		stats.tabs = targets.length
		let claim: BatchClaim | undefined = claimant ? keyed?.claim : undefined
		if (keyed && !claimant) {
			claim = {
				opsHash: keyed.opsHash,
				sessionId: targets[0],
				metaEntry: keyed.landedEntry,
				at: Date.now(),
			}
			await this.ctx.storage.put(keyed.storageKey, claim)
		}
		const sentAt = Date.now()
		const outcome = await this.tabRenders.dispatch(
			targets,
			request,
			jobIds,
			(sessionId, jobId) => {
				const event: TLCustomServerEvent = {
					type: 'mcp_tab_render',
					jobId,
					request,
					hiddenTab,
				}
				room.sendCustomMessage(sessionId, event)
			},
			() => (stats.ackMs = Date.now() - sentAt)
		)
		if (keyed && claim) {
			const kept = batchClaimAfter(claim, outcome, { resend: !!claimant, now: Date.now() })
			if (kept) await this.ctx.storage.put(keyed.storageKey, kept)
			else await this.ctx.storage.delete(keyed.storageKey)
		}
		return { ...outcome, stats }
	}

	/** A batch's key, its stored claim if it has one, and what identifies its ops. */
	private async getKeyedBatch(
		userId: string,
		request: Extract<TabRenderRequest, { mode: 'apply_ops' }>
	) {
		const { batchKey } = request.attribution
		if (!batchKey) return null
		const storageKey = batchClaimStorageKey(userId, batchKey)
		const digest = await crypto.subtle.digest(
			'SHA-256',
			new TextEncoder().encode(JSON.stringify([request.ops, request.page ?? null]))
		)
		const opsHash = btoa(String.fromCharCode(...new Uint8Array(digest)))
		await this.pruneBatchClaims()
		const claim = await this.ctx.storage.get<BatchClaim>(storageKey)
		return { storageKey, opsHash, claim, landedEntry: getBatchKeyMetaEntry(userId, batchKey) }
	}

	private async planClaimedBatch(
		claim: BatchClaim,
		{
			storageKey,
			opsHash,
			landedEntry,
		}: { storageKey: string; opsHash: string; landedEntry: string }
	): Promise<ClaimedBatchPlan> {
		// Only an unresolved claim for the same ops needs the document.
		const unresolved = claim.resolvedAt === undefined && claim.opsHash === opsHash
		const room = unresolved ? await this.getRoomForTabRender() : null
		if (unresolved && !room) return { kind: 'answer', outcome: { status: 'room_timeout' } }
		const document = room?.getRecord(TLDOCUMENT_ID) as TLDocument | undefined
		const landed = !!document && Object.hasOwn(document.meta, landedEntry)
		const now = Date.now()
		if (unresolved && landed) await this.ctx.storage.put(storageKey, { ...claim, resolvedAt: now })
		return planClaimedBatch(claim, opsHash, landed, now)
	}

	private async pruneBatchClaims() {
		const now = Date.now()
		const claims = await this.ctx.storage.list<BatchClaim>({ prefix: BATCH_CLAIM_PREFIX })
		const expired = [...claims].filter(([, claim]) => isExpiredBatchClaim(claim, now))
		if (!expired.length) return
		await this.ctx.storage.delete(expired.map(([key]) => key))
		// The object, not the tabs, clears the keys from the document: a tab can replay an old batch
		// long after it was made, and its key must still be there when the object looks for it.
		const storage = await this.getStorage()
		storage.transaction((txn) => {
			const document = txn.get(TLDOCUMENT_ID) as TLDocument
			const meta = { ...document.meta }
			for (const [, claim] of expired) delete meta[claim.metaEntry]
			txn.set(TLDOCUMENT_ID, { ...document, meta })
		})
	}

	/**
	 * Who is on the board. Identity comes from the session, which the server verified. A session's
	 * presence is whatever its client sent, so it's joined on rather than trusted: anyone with a share
	 * link can claim any `userId` there.
	 */
	async getMcpBoardUsers(): Promise<
		{ status: 'room_timeout' } | ({ status: 'ok' } & ReturnType<typeof getBoardUsers>)
	> {
		if (!this._documentInfo || this._documentInfo.deleted || !this.ctx.getWebSockets().length) {
			return { status: 'ok', users: [], anonymousViewers: 0 }
		}
		const room = await this.getRoomForTabRender()
		if (!room) return { status: 'room_timeout' }

		const presences = room.getPresenceRecords()
		const sessions = room
			.getSessions()
			.filter((session) => session.isConnected)
			.map(({ sessionId, meta }) => {
				const presenceId = room.getSessionSnapshot(sessionId)?.presenceId
				return { userId: meta.userId, presence: presenceId ? presences[presenceId] : undefined }
			})
		return { status: 'ok', ...getBoardUsers(sessions) }
	}

	async hasTabRenderJob(jobId: string): Promise<boolean> {
		return this.tabRenders.has(jobId)
	}

	async receiveTabRenderReply(jobId: string, reply: TabRenderReply): Promise<boolean> {
		return this.tabRenders.receive(jobId, reply)
	}

	/**
	 * Posts a comment from the MCP server as `userId` (see `planMcpComment`), gated by the same
	 * `getFileRoomAccess` rule as a socket connect. That check runs before a never-opened object's
	 * documentInfo is initialized, so an id the caller cannot see leaves nothing behind.
	 *
	 * Mentions in `text` are checked after that gate (see `resolveCommentMentions`): which ids pass
	 * says who is on the board, so a caller who can't see it hears not_found, and one who can't
	 * comment hears comment_forbidden, before anything about its people.
	 *
	 * Storage writes do not fire `onCommittedChanges`, so the records are outboxed here, in the same
	 * synchronous block as the write, as the restore handler's invariants require. The drain is
	 * awaited so a read_page_comments straight after sees the comment.
	 *
	 * `queued` says the drain left the comment in the outbox: a failed row is kept for a later drain
	 * rather than thrown, so the drain resolving says nothing about this comment. read_page_comments
	 * reads Postgres only, so without this an agent that reads back and misses its comment posts it
	 * again.
	 */
	async writeMcpComment({
		fileId,
		userId,
		agentName,
		agentClient,
		text,
		target,
	}: {
		fileId: string
		userId: string
		/** Who the comment is from; see `getOrCreateAgent`. */
		agentName: string
		/** The app behind the agent, from its OAuth client; drawn as its logo. */
		agentClient: McpAgentClient | null
		/** Plain text, with mentions as `@[name](id)`. */
		text: string
		target: CommentTarget
	}): Promise<
		| {
				ok: true
				threadId: string
				commentId: string
				pageId: string
				newThread: boolean
				queued: boolean
		  }
		| ({ ok: false } & CommentWriteRefusal)
	> {
		const access = await this.checkMcpAccess(fileId, userId)
		if (!access.ok) return access
		const { file } = access
		// planMcpComment refuses this too, but by then the agent would be registered on a board it
		// can't comment on.
		if (access.readOnly) return { ok: false, reason: 'comment_forbidden' }

		const resolved = await resolveCommentMentions(this.db, { fileId: file.id, userId, text })
		if (!resolved.ok) return resolved
		const { body } = resolved

		const opened = await this.openMcpStorage(file, 'write')
		if (!opened.ok) return opened
		const { storage } = opened

		this.ensureMcpAgents()
		const agent = getOrCreateAgent(this.ctx.storage.sql, {
			ownerUserId: userId,
			name: agentName,
			now: Date.now(),
		})

		const planned = storage.transaction((txn) => {
			const plan = planMcpComment({
				room: txn,
				userId,
				isReadonly: false,
				body,
				target,
				agent,
				agentClient,
			})
			if (plan.ok) {
				for (const record of plan.records) txn.set(record.id, record as unknown as TLRecord)
			}
			return plan
		}).result
		if (!planned.ok) return planned

		const { records, ...written } = planned
		const recordIds = records.map((record) => record.id)
		await this.enqueueCommentRecordIds(recordIds).catch((error) => {
			this.reportError(error)
		})
		// A later edit to the same thread can re-queue its id, which reads as queued here too. That
		// only errs towards telling the agent not to retry.
		const queued =
			this.ctx.storage.sql
				.exec(
					`SELECT 1 FROM comment_outbox WHERE recordId IN (${recordIds.map(() => '?').join(', ')}) LIMIT 1`,
					...recordIds
				)
				.toArray().length > 0
		return { ...written, queued }
	}

	/**
	 * Puts a stored image on a page, for the MCP server's add_image. A storage write like
	 * writeMcpComment's, so it works with nobody on the board, and tabs that are on it see the image
	 * arrive.
	 */
	async writeMcpImage({
		fileId,
		userId,
		image,
		pageId,
		position,
		w,
		altText,
	}: {
		fileId: string
		userId: string
		image: StoredImage
		pageId: string | null
		position: { x: number; y: number } | null
		w: number | null
		altText: string | null
	}): Promise<
		| {
				ok: true
				shapeId: string
				pageId: string
				pageName: string
				x: number
				y: number
				w: number
				h: number
		  }
		| ({ ok: false } & AddImageRefusal)
	> {
		const access = await this.checkMcpAccess(fileId, userId)
		if (!access.ok) return access
		if (access.readOnly) return { ok: false, reason: 'image_forbidden' }

		const opened = await this.openMcpStorage(access.file, 'write')
		if (!opened.ok) return opened
		const { storage } = opened

		const planned = storage.transaction((txn) => {
			const plan = planMcpImage({
				records: txn.values(),
				fileId: access.file.id,
				userId,
				image,
				pageId,
				position,
				w,
				altText,
				now: Date.now(),
			})
			if (plan.ok) {
				for (const record of plan.records) txn.set(record.id, record as TLRecord)
			}
			return plan
		}).result
		if (!planned.ok) return planned

		const { records: _records, ...written } = planned
		return written
	}

	/**
	 * Creates, renames, deletes or moves a page, for the MCP server's page tools. A storage write like
	 * writeMcpImage's, so it works with nobody on the board, and tabs that are on it see the change.
	 */
	async writeMcpPageEdit({
		fileId,
		userId,
		edit,
	}: {
		fileId: string
		userId: string
		edit: PageEdit
	}): Promise<({ ok: true } & PageEditOutcome) | ({ ok: false } & PageEditRefusal)> {
		const access = await this.checkMcpAccess(fileId, userId)
		if (!access.ok) return access
		if (access.readOnly) return { ok: false, reason: 'pages_forbidden' }

		const opened = await this.openMcpStorage(access.file, 'write')
		if (!opened.ok) return opened
		const { storage } = opened

		const planned = storage.transaction((txn) => {
			const plan = planMcpPageEdit({ records: txn.values(), edit })
			if (plan.ok) {
				for (const id of plan.deletes) txn.delete(id as TLRecord['id'])
				for (const record of plan.puts) txn.set(record.id, record as TLRecord)
			}
			return plan
		}).result
		if (!planned.ok) return planned

		const { puts: _puts, deletes: _deletes, ...written } = planned
		return written
	}

	/**
	 * The board's pages, and the shapes on `page`, from live storage, for get_board_info and
	 * read_page_comments. The R2 snapshot is persisted on a throttle, so reading it right after a
	 * page edit can miss the edit. Reading storage doesn't start the room.
	 */
	async readMcpBoardOutline({
		fileId,
		userId,
		page,
	}: {
		fileId: string
		userId: string
		page: PageSelector | null
	}): Promise<
		{ ok: true; outline: BoardOutline } | { ok: false; reason: 'not_found' | 'board_empty' }
	> {
		const access = await this.checkMcpAccess(fileId, userId)
		if (!access.ok) return access
		const opened = await this.openMcpStorage(access.file, 'read')
		if (!opened.ok) return opened
		const outline = opened.storage.transaction((txn) =>
			getBoardOutline([...txn.values()], page)
		).result
		return { ok: true, outline }
	}

	/**
	 * Whether `userId` may use this board through an MCP tool. Every MCP read and write of the room
	 * checks this first; `readOnly` is left to writers so each can refuse with its own reason. One
	 * refusal for missing, deleted and inaccessible boards: a board id is something the caller types,
	 * so telling them apart would say which ids exist.
	 */
	private async checkMcpAccess(
		fileId: string,
		userId: string
	): Promise<{ ok: true; file: TlaFile; readOnly: boolean } | { ok: false; reason: 'not_found' }> {
		if (this._documentInfo) {
			const info = this._documentInfo
			if (info.deleted || !info.isApp || info.slug !== fileId) {
				return { ok: false, reason: 'not_found' }
			}
		}

		const fileWithRole = this._documentInfo
			? await this.getAppFileRecordWithRole(userId)
			: await getFileRecordWithRole(this.db, fileId, userId)
		if (!fileWithRole || fileWithRole.file.isDeleted) return { ok: false, reason: 'not_found' }
		const { file, role } = fileWithRole
		if (isTestFile(file.id) && !(await canAccessTestProductionFile(this.env, { userId }))) {
			return { ok: false, reason: 'not_found' }
		}
		const access = getFileRoomAccess(file, role)
		if (access === 'none') return { ok: false, reason: 'not_found' }
		return { ok: true, file, readOnly: access === 'read' }
	}

	/**
	 * The room's storage, for an MCP tool to read or write directly, so it works with nobody on the
	 * board, and a write reaches the tabs that are.
	 */
	private async openMcpStorage(
		file: TlaFile,
		use: 'read' | 'write'
	): Promise<
		{ ok: true; storage: TLSyncStorage<TLRecord> } | { ok: false; reason: 'board_empty' }
	> {
		// As appFileRecordCreated does for an object that has never been opened.
		if (!this._documentInfo) {
			this._fileRecordCache = file
			this.setDocumentInfo({ slug: file.id, isApp: true, deleted: false })
		}

		try {
			// With tabs connected, the room has to be running before the write: it is what broadcasts a
			// storage change to them, and a hibernated object has none — the sockets survive, the room
			// doesn't. Writing without one, the tabs never hear of the change: the room that boots
			// later starts from a clock that already includes it, so nothing replays it until they
			// reconnect.
			if (use === 'write' && this.state.getWebSockets().length > 0) await this.getRoom()
			return { ok: true, storage: await this.getStorage() }
		} catch (error) {
			if (error instanceof RoomNotFoundError) return { ok: false, reason: 'board_empty' }
			throw error
		}
	}

	// Created on first use: most boards never see an agent.
	private mcpAgentsReady = false
	private ensureMcpAgents() {
		if (this.mcpAgentsReady) return
		ensureMcpAgentTables(this.ctx.storage.sql)
		this.mcpAgentsReady = true
	}

	// Whether this board has ever had an event subscription. Asked before anything else touches the
	// tables, so reads and comment drains create nothing on the boards that never have one.
	private mcpEventTablesExist: boolean | undefined
	private hasMcpEventTables() {
		this.mcpEventTablesExist ??=
			this.ctx.storage.sql
				.exec(
					"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mcp_event_subscription'"
				)
				.toArray().length > 0
		return this.mcpEventTablesExist
	}

	/**
	 * Creates or refreshes a `comment.mention` webhook subscription for the MCP server's
	 * events/subscribe. While it lives, the board's @-picker offers the agent to its owner, and a
	 * comment that mentions it is POSTed to `url`.
	 *
	 * A board the caller can't see and one they can only view answer alike: mentioning the agent
	 * takes a comment, which a viewer can't write.
	 */
	async subscribeMcpEvents({
		fileId,
		userId,
		id,
		url,
		secret,
		label,
		agentName,
		agentClient,
		ttlMs,
	}: {
		fileId: string
		userId: string
		/** See `deriveSubscriptionId`. */
		id: string
		url: string
		secret: string
		label: string
		agentName: string
		agentClient: McpAgentClient | null
		ttlMs: number
	}): Promise<
		| {
				ok: true
				expiresAt: number
				/** How deliveries were going before this refresh; null for a new subscription. */
				deliveryStatus: {
					lastDeliveryAt: number | null
					lastError: WebhookDeliveryError | null
					failedSince: number | null
				} | null
		  }
		| { ok: false; reason: 'forbidden' }
		| { ok: false; reason: 'too_many_subscriptions'; max: number }
		| { ok: false; reason: 'endpoint_error'; error: WebhookDeliveryError }
	> {
		const access = await this.checkMcpAccess(fileId, userId)
		if (!access.ok || access.readOnly) return { ok: false, reason: 'forbidden' }

		const sql = this.ctx.storage.sql
		ensureMcpEventTables(sql)
		this.mcpEventTablesExist = true
		deleteExpiredSubscriptions(sql, Date.now())

		const existing = getSubscription(sql, id, Date.now())
		if (existing) {
			const expiresAt = Date.now() + ttlMs
			refreshSubscription(sql, id, { secret, expiresAt, agentClient })
			const { lastDeliveryAt, lastError, failedSince } = existing
			return { ok: true, expiresAt, deliveryStatus: { lastDeliveryAt, lastError, failedSince } }
		}

		if (countSubscriptionsForOwner(sql, userId, Date.now()) >= MAX_SUBSCRIPTIONS_PER_OWNER) {
			return { ok: false, reason: 'too_many_subscriptions', max: MAX_SUBSCRIPTIONS_PER_OWNER }
		}
		const verified = await verifyWebhookEndpoint({ subscriptionId: id, url, secret })
		if (!verified.ok) return { ok: false, reason: 'endpoint_error', error: verified.error }

		// Asked again: other subscribes ran while the endpoint was answering.
		const now = Date.now()
		if (
			!getSubscription(sql, id, now) &&
			countSubscriptionsForOwner(sql, userId, now) >= MAX_SUBSCRIPTIONS_PER_OWNER
		) {
			return { ok: false, reason: 'too_many_subscriptions', max: MAX_SUBSCRIPTIONS_PER_OWNER }
		}
		insertSubscription(sql, {
			id,
			ownerUserId: userId,
			url,
			secret,
			label,
			agentName,
			agentClient,
			createdAt: now,
			expiresAt: now + ttlMs,
			lastDeliveryAt: null,
			lastError: null,
			failedSince: null,
		})
		return { ok: true, expiresAt: now + ttlMs, deliveryStatus: null }
	}

	/** Ends a subscription, for events/unsubscribe. The id is derived from the caller, so it is theirs. */
	async unsubscribeMcpEvents({ id }: { id: string }): Promise<boolean> {
		if (!this.hasMcpEventTables()) return false
		const sql = this.ctx.storage.sql
		if (!getSubscription(sql, id, Date.now())) return false
		deleteSubscription(sql, id)
		return true
	}

	/**
	 * The agents `userId` can mention in a comment here: their own live subscriptions, and with the
	 * `mcp_mention_any_agent` flag everyone's.
	 */
	async listMcpMentionableAgents({
		fileId,
		userId,
	}: {
		fileId: string
		userId: string
	}): Promise<McpMentionableAgent[]> {
		if (!this.hasMcpEventTables()) return []
		const access = await this.checkMcpAccess(fileId, userId)
		if (!access.ok || access.readOnly) return []

		const all = listSubscriptions(this.ctx.storage.sql, Date.now())
		if (!all.length) return []
		const labels = getDisplayLabels(all)
		const seesEveryone =
			all.some((s) => s.ownerUserId !== userId) &&
			(await isFeatureFlagEnabledForUser(this.env, 'mcp_mention_any_agent', userId))
		const visible = all.filter((s) => seesEveryone || s.ownerUserId === userId)

		const otherOwnerIds = [...new Set(visible.map((s) => s.ownerUserId))].filter(
			(id) => id !== userId
		)
		const ownerNames = new Map<string, string>()
		if (otherOwnerIds.length) {
			const owners = await this.db
				.selectFrom('user')
				.select(['id', 'name'])
				.where('id', 'in', otherOwnerIds)
				.execute()
			for (const owner of owners) ownerNames.set(owner.id, owner.name)
		}
		return visible.map((s) => ({
			id: subscriptionMentionId(s.id),
			name: s.agentName,
			label: labels.get(s.id) ?? s.label,
			client: s.agentClient,
			mine: s.ownerUserId === userId,
			ownerName: s.ownerUserId === userId ? null : (ownerNames.get(s.ownerUserId) ?? null),
		}))
	}

	/**
	 * Sends a `comment.mention` event for each agent subscription these comments mention. An agent is
	 * mentioned by its owner alone, unless the comment's author has the `mcp_mention_any_agent` flag:
	 * the mention id is in the body a client wrote, so it proves nothing about who may use it.
	 */
	private async deliverCommentMentionEvents(comments: DB['comment'][]) {
		if (!comments.length || !this.hasMcpEventTables()) return
		const byId = new Map(comments.map((comment) => [comment.id, comment]))
		const claimed = claimCommentMentions(this.ctx.storage.sql, comments, Date.now())
		await Promise.all(
			claimed.map(({ subscription, commentId }) =>
				this.deliverCommentMentionEvent(subscription, byId.get(commentId)!)
			)
		)
	}

	private async deliverCommentMentionEvent(
		subscription: McpEventSubscription,
		comment: DB['comment']
	) {
		const sql = this.ctx.storage.sql
		const fileId = this.documentInfo.slug
		if (
			subscription.ownerUserId !== comment.authorId &&
			!(await isFeatureFlagEnabledForUser(this.env, 'mcp_mention_any_agent', comment.authorId))
		) {
			return
		}

		const target = {
			subscriptionId: subscription.id,
			url: subscription.url,
			secret: subscription.secret,
		}
		// The owner may have lost the board since subscribing. The spec ends the subscription then,
		// and says so to the endpoint.
		const access = await this.checkMcpAccess(fileId, subscription.ownerUserId)
		if (!access.ok || access.readOnly) {
			deleteSubscription(sql, subscription.id)
			await deliverWebhook(
				target,
				createWebhookId('terminated'),
				JSON.stringify({
					type: 'terminated',
					error: { code: -32024, message: 'Forbidden', data: { reason: 'Access revoked' } },
				})
			)
			return
		}

		const author = await this.db
			.selectFrom('user')
			.select('name')
			.where('id', '=', comment.authorId)
			.executeTakeFirst()
		const body = JSON.stringify({
			eventId: comment.id,
			name: COMMENT_MENTION_EVENT_NAME,
			timestamp: new Date().toISOString(),
			// Enough to decide whether to act; read_page_comments has the rest of the thread.
			data: {
				boardId: fileId,
				pageId: comment.pageId,
				threadId: comment.threadId,
				commentId: comment.id,
				author: { id: comment.authorId, name: author?.name || 'Someone' },
				text: commentBodyToPlainText(comment.body, { mentionIds: true }).slice(0, 2000),
			},
			cursor: null,
		})
		const result = await deliverWebhook(target, createWebhookId(), body)
		recordDeliveryOutcome(
			sql,
			subscription.id,
			result.ok ? { ok: true, at: Date.now() } : { ok: false, at: Date.now(), error: result.error }
		)
	}

	/**
	 * Reports this object's stored identity and liveness without booting the room. Reads raw
	 * storage so rooms with a stale documentInfo version still resolve; null for a
	 * never-initialized object. `connectedSockets` counts hibernation-API sockets, so it is
	 * accurate even while the room itself is not loaded.
	 */
	async __admin__getDocumentInfo() {
		const info = (await this.storage.get('documentInfo')) as DocumentInfo | null
		if (!info) return null
		return {
			slug: info.slug,
			isApp: !!info.isApp,
			deleted: !!info.deleted,
			connectedSockets: this.ctx.getWebSockets().length,
			roomLoaded: this._room !== null,
			bootStage: this._bootStage?.stage ?? null,
			bootStageAgeMs: this._bootStage ? Date.now() - this._bootStage.startedAt : null,
		}
	}

	/**
	 * Force-closes every connected session with CLIENT_TOO_OLD, which shipped clients treat as
	 * terminal: they stop reconnecting and show a "please reload" screen. This is the admin drain
	 * for rooms held awake around the clock by parked background tabs reconnect-looping on stale
	 * bundles — clients that predate the background-tab fix can only be stopped from the server.
	 *
	 * Boots the room (a one-time cost per drain), because rejection must run the protocol-aware
	 * path: legacy-protocol clients need an incompatibility_error message rather than a close
	 * code, and a hibernated session must be resumed into the room first so presence removal is
	 * broadcast and the leave is logged.
	 */
	async __admin__closeAllSessions() {
		const sockets = this.ctx.getWebSockets()
		if (sockets.length === 0) return { closedSockets: 0 }

		// A room that can't boot (a hard-deleted legacy room with tabs still attached, a transient
		// storage error) must not abort the drain — the raw close below suffices on its own for
		// every non-legacy-protocol client.
		let room: TLSocketRoom<TLRecord, SessionMeta> | null = null
		if (this._documentInfo) {
			try {
				room = await this.getRoom()
			} catch (e) {
				this.log.debug('closeAllSessions: room failed to boot, falling back to raw closes', e)
			}
		}
		this.closeSockets(sockets, room, TLSyncErrorCloseEventReason.CLIENT_TOO_OLD)
		return { closedSockets: sockets.length }
	}

	/**
	 * Reject every socket the object holds with `reason`. Sockets the room never saw (mid-handshake,
	 * room not booted) get a raw close with the same terminal code; closing twice is a no-op.
	 */
	private closeSockets(
		sockets: WebSocket[],
		room: TLSocketRoom<TLRecord, SessionMeta> | null,
		reason: TLSyncErrorCloseEventReason
	) {
		for (const ws of sockets) {
			const attachment = this.getSocketAttachment(ws)
			const sessionId = attachment?.sessionId
			// If the DO was hibernating, this session was never re-added to the room; resume it
			// so closeSession can reject it with the session's negotiated protocol.
			if (room && sessionId && attachment.snapshot && !room.getSessionSnapshot(sessionId)) {
				room.handleSocketResume({
					sessionId,
					socket: ws,
					snapshot: attachment.snapshot,
					meta: attachment.meta,
				})
			}
			// Drop the stored snapshot before closing: the close handshake queues a
			// webSocketClose event, and handleWebSocketEnd would otherwise resume the
			// just-rejected session into the room again (duplicate leave, possible room re-boot).
			if (attachment?.snapshot) {
				ws.serializeAttachment({ ...attachment, snapshot: undefined })
			}
			if (room && sessionId) {
				room.closeSession(sessionId, reason)
			}
			try {
				ws.close(TLSyncErrorCloseEventCode, reason)
			} catch {
				// an already-closed socket is fine
			}
		}
	}

	// Uses the room only if it is already loaded: booting one here would read storage the delete
	// is about to wipe.
	private async closeAllSocketsForDelete() {
		const room = this._room ? await this._room.catch(() => null) : null
		this.closeSockets(this.ctx.getWebSockets(), room, TLSyncErrorCloseEventReason.NOT_FOUND)
		room?.close()
	}

	async __admin__hardDeleteIfLegacy() {
		if (!this._documentInfo || this.documentInfo.deleted || this.documentInfo.isApp) return false
		this.setDocumentInfo({ slug: this.documentInfo.slug, isApp: false, deleted: true })
		// Queued so an in-flight persist finishes before the R2 deletes rather than re-uploading
		// the snapshot after them.
		await this.executionQueue.push(async () => {
			await this.closeAllSocketsForDelete()
			// Without this the closing sessions' last-out persist re-uploads the snapshot to the keys
			// deleted below.
			this._room = null
			this.dropBootTimings()
			const slug = this.documentInfo.slug
			const roomKey = getR2KeyForRoom({ slug, isApp: false })

			// remove edit history
			await deleteAllVersions({
				chainBucket: this.env.ROOMS_HISTORY,
				legacyBucket: this.env.ROOMS_HISTORY_EPHEMERAL,
				coldBucket: this.env.ROOMS_HISTORY_COLD,
				roomKey,
				schedule: (op) => this.addR2Operation('version_chain_delete', op),
			})

			// remove main file
			await this.env.ROOMS.delete(roomKey)
		})

		return true
	}

	async __admin__createLegacyRoom(id: string) {
		this.setDocumentInfo({ slug: id, isApp: false, deleted: false })
		const key = getR2KeyForRoom({ slug: id, isApp: false })
		await this.r2.rooms.put(key, JSON.stringify(DEFAULT_INITIAL_SNAPSHOT))
		await this.getRoom()
	}
}

const PERSIST_RETRIES_NOTIFY_THRESHOLD = 10
const PERSIST_RETRIES_MAX = 100
// ~10 attempts * 2s = ~20s of own retries, sized for the 30s outbox effect timeout (see
// persistToDatabase for why this is not a hard bound).
const PERSIST_RETRIES_MAX_THROWING = 10
// Both sized against the outbox drain's 30s EFFECT_TIMEOUT_MS: the persist wait must leave
// room for the rest of the from-source boot, and the stall report must land before the
// drain gives up on the attempt.
const SOURCE_PERSIST_WAIT_TIMEOUT_MS = 10_000
const EFFECT_STALL_REPORT_MS = 25_000
