import { Signal, react, transact } from '@tldraw/state'
import {
	IdOf,
	RecordId,
	RecordsDiff,
	Store,
	UnknownRecord,
	createEmptyRecordsDiff,
	reverseRecordsDiff,
	squashRecordDiffsMutable,
} from '@tldraw/store'
import { FpsScheduler, exhaustiveSwitchError, isEqual, uniqueId } from '@tldraw/utils'
import {
	NetworkDiff,
	ObjectDiff,
	RecordOp,
	RecordOpType,
	ValueOpType,
	applyObjectDiff,
	diffRecord,
	getNetworkDiff,
} from './diff'
import { interval } from './interval'
import {
	TLObjectStoreAccess,
	TLPushRequest,
	TLSocketClientSentEvent,
	TLSocketServerSentDataEvent,
	TLSocketServerSentEvent,
	getTlsyncProtocolVersion,
} from './protocol'

/**
 * Function type for subscribing to events with a callback.
 * Returns an unsubscribe function to clean up the listener.
 *
 * @param cb - Callback function that receives the event value
 * @returns Function to call when you want to unsubscribe from the events
 *
 * @public
 */
export type SubscribingFn<T> = (cb: (val: T) => void) => () => void

/** Network sync frame rate when in solo mode (no collaborators) @internal */
const SOLO_MODE_FPS = 1

/** Network sync frame rate when in collaborative mode (with collaborators) @internal */
const COLLABORATIVE_MODE_FPS = 30

/**
 * WebSocket close code used by the server to signal a non-recoverable sync error.
 * This close code indicates that the connection is being terminated due to an error
 * that cannot be automatically recovered from, such as authentication failures,
 * incompatible client versions, or invalid data.
 *
 * @example
 * ```ts
 * // Server-side: Close connection with specific error reason
 * socket.close(TLSyncErrorCloseEventCode, TLSyncErrorCloseEventReason.NOT_FOUND)
 *
 * // Client-side: Handle the error in your sync error handler
 * const syncClient = new TLSyncClient({
 *   // ... other config
 *   onSyncError: (reason) => {
 *     console.error('Sync failed:', reason) // Will receive 'NOT_FOUND'
 *   }
 * })
 * ```
 *
 * @public
 */
export const TLSyncErrorCloseEventCode = 4099 as const

/**
 * Predefined reasons for server-initiated connection closures.
 * These constants represent different error conditions that can cause
 * the sync server to terminate a WebSocket connection.
 *
 * @example
 * ```ts
 * // Server usage
 * if (!user.hasPermission(roomId)) {
 *   socket.close(TLSyncErrorCloseEventCode, TLSyncErrorCloseEventReason.FORBIDDEN)
 * }
 *
 * // Client error handling
 * syncClient.onSyncError((reason) => {
 *   switch (reason) {
 *     case TLSyncErrorCloseEventReason.NOT_FOUND:
 *       showError('Room does not exist')
 *       break
 *     case TLSyncErrorCloseEventReason.FORBIDDEN:
 *       showError('Access denied')
 *       break
 *     case TLSyncErrorCloseEventReason.CLIENT_TOO_OLD:
 *       showError('Please update your app')
 *       break
 *   }
 * })
 * ```
 *
 * @public
 */
export const TLSyncErrorCloseEventReason = {
	/** Room or resource not found */
	NOT_FOUND: 'NOT_FOUND',
	/** User lacks permission to access the room */
	FORBIDDEN: 'FORBIDDEN',
	/** User authentication required or invalid */
	NOT_AUTHENTICATED: 'NOT_AUTHENTICATED',
	/** Unexpected server error occurred */
	UNKNOWN_ERROR: 'UNKNOWN_ERROR',
	/** Client protocol version too old */
	CLIENT_TOO_OLD: 'CLIENT_TOO_OLD',
	/** Server protocol version too old */
	SERVER_TOO_OLD: 'SERVER_TOO_OLD',
	/** Client sent invalid or corrupted record data */
	INVALID_RECORD: 'INVALID_RECORD',
	/** Client exceeded rate limits */
	RATE_LIMITED: 'RATE_LIMITED',
	/** Room has reached maximum capacity */
	ROOM_FULL: 'ROOM_FULL',
	/** A single message exceeded the size the server will assemble */
	MESSAGE_TOO_LARGE: 'MESSAGE_TOO_LARGE',
} as const

/**
 * @internal
 */
export class TLSyncError extends Error {
	constructor(
		message: string,
		public reason: TLSyncErrorCloseEventReason
	) {
		super(message)
	}
}
/**
 * Union type of all possible server connection close reasons.
 * Represents the string values that can be passed when a server closes
 * a sync connection due to an error condition.
 *
 * @public
 */
export type TLSyncErrorCloseEventReason =
	(typeof TLSyncErrorCloseEventReason)[keyof typeof TLSyncErrorCloseEventReason]

/**
 * Handler function for custom application messages sent through the sync protocol.
 * These are user-defined messages that can be sent between clients via the sync server,
 * separate from the standard document synchronization messages.
 *
 * @param data - Custom message payload (application-defined structure)
 *
 * @example
 * ```ts
 * const customMessageHandler: TLCustomMessageHandler = (data) => {
 *   if (data.type === 'user_joined') {
 *     console.log(`${data.username} joined the session`)
 *     showToast(`${data.username} is now collaborating`)
 *   }
 * }
 *
 * const syncClient = new TLSyncClient({
 *   // ... other config
 *   onCustomMessageReceived: customMessageHandler
 * })
 * ```
 *
 * @public
 */
export type TLCustomMessageHandler = (this: null, data: any) => void

/**
 * Event object describing changes in socket connection status.
 * Contains either a basic status change or an error with details.
 *
 * @public
 */
export type TLSocketStatusChangeEvent =
	| {
			/** Connection came online or went offline */
			status: 'online' | 'offline'
	  }
	| {
			/** Connection encountered an error */
			status: 'error'
			/** Description of the error that occurred */
			reason: string
	  }
/**
 * Callback function type for listening to socket status changes.
 *
 * @param params - Event object containing the new status and optional error details
 *
 * @internal
 */
export type TLSocketStatusListener = (params: TLSocketStatusChangeEvent) => void

/**
 * Possible connection states for a persistent client socket.
 * Represents the current connectivity status between client and server.
 *
 * @internal
 */
export type TLPersistentClientSocketStatus = 'online' | 'offline' | 'error'

/**
 * Mode for handling presence information in sync sessions.
 * Controls whether presence data (cursors, selections) is shared with other clients.
 *
 * @public
 */
export type TLPresenceMode =
	/** No presence sharing - client operates independently */
	| 'solo'
	/** Full presence sharing - cursors and selections visible to others */
	| 'full'
/**
 * Interface for persistent WebSocket-like connections used by TLSyncClient.
 * Handles automatic reconnection and provides event-based communication with the sync server.
 * Implementations should maintain connection resilience and handle network interruptions gracefully.
 *
 * @example
 * ```ts
 * class MySocketAdapter implements TLPersistentClientSocket {
 *   connectionStatus: 'offline' | 'online' | 'error' = 'offline'
 *
 *   sendMessage(msg: TLSocketClientSentEvent) {
 *     if (this.ws && this.ws.readyState === WebSocket.OPEN) {
 *       this.ws.send(JSON.stringify(msg))
 *     }
 *   }
 *
 *   onReceiveMessage = (callback) => {
 *     // Set up message listener and return cleanup function
 *   }
 *
 *   restart() {
 *     this.disconnect()
 *     this.connect()
 *   }
 * }
 * ```
 *
 * @public
 */
export interface TLPersistentClientSocket<
	ClientSentMessage extends object = object,
	ServerSentMessage extends object = object,
> {
	/** Current connection state - online means actively connected and ready */
	connectionStatus: 'online' | 'offline' | 'error'

	/**
	 * Send a protocol message to the sync server
	 * @param msg - Message to send (connect, push, ping, etc.)
	 */
	sendMessage(msg: ClientSentMessage): void

	/**
	 * Subscribe to messages received from the server
	 * @param callback - Function called for each received message
	 * @returns Cleanup function to remove the listener
	 */
	onReceiveMessage: SubscribingFn<ServerSentMessage>

	/**
	 * Subscribe to connection status changes
	 * @param callback - Function called when connection status changes
	 * @returns Cleanup function to remove the listener
	 */
	onStatusChange: SubscribingFn<TLSocketStatusChangeEvent>

	/**
	 * Force a connection restart (disconnect then reconnect)
	 * Used for error recovery or when connection health checks fail
	 */
	restart(): void

	/**
	 * Close the connection
	 */
	close(): void
}

const PING_INTERVAL = 5000
const MAX_TRACKED_PUSHES = 8
const MAX_TIME_TO_WAIT_FOR_SERVER_INTERACTION_BEFORE_RESETTING_CONNECTION = PING_INTERVAL * 2
/**
 * How long an unanswered ping may stay outstanding before the connection is considered dead.
 * Tuned together with MAX_TIME_TO_WAIT_FOR_SERVER_INTERACTION_BEFORE_RESETTING_CONNECTION:
 * a reset needs both stale interaction and a ping overdue by this much.
 */
const PONG_TIMEOUT = PING_INTERVAL * 2

// A patch preserves the old key order and can omit fields that compare equal.
// Keeping the optimistic record in either case can give a different result
// from applying the patch, even within a record that has other edits.
function canKeepUpdate<T extends object>(before: T, after: T, patch: ObjectDiff): boolean {
	const keys = Object.keys(before)
	const nextKeys = Object.keys(after)
	if (keys.length !== nextKeys.length) return false
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i]
		if (key !== nextKeys[i]) return false
		const from = before[key as keyof T]
		const to = after[key as keyof T]
		if (Object.is(from, to)) continue
		if (!Object.hasOwn(patch, key)) return false
		const op = patch[key]
		if (op[0] === ValueOpType.Put || (op[0] === ValueOpType.Append && typeof to === 'string')) {
			continue
		}
		if (op[0] !== ValueOpType.Patch || !canKeepUpdate(from as object, to as object, op[1])) {
			return false
		}
	}
	return true
}

function applyRecordOp<R extends UnknownRecord>(record: R | undefined, op: RecordOp<R>) {
	if (op[0] === RecordOpType.Put) return op[1]
	if (op[0] === RecordOpType.Patch && record) return applyObjectDiff(record, op[1])
	return undefined
}

function getPresenceOp<R extends UnknownRecord>(
	lastPushedPresenceState: R | null,
	nextPresence: R | null
): [typeof RecordOpType.Patch, ObjectDiff] | [typeof RecordOpType.Put, R] | undefined {
	if (!lastPushedPresenceState && nextPresence) {
		return [RecordOpType.Put, nextPresence]
	}
	if (lastPushedPresenceState && nextPresence) {
		const diff = diffRecord(lastPushedPresenceState, nextPresence)
		if (!diff) return undefined
		return [RecordOpType.Patch, diff]
	}
	return undefined
}

/**
 * Main client-side synchronization engine for collaborative tldraw applications.
 *
 * TLSyncClient manages bidirectional synchronization between a local tldraw Store
 * and a remote sync server. It uses an optimistic update model where local changes
 * are immediately applied for responsive UI, then sent to the server for validation
 * and distribution to other clients.
 *
 * The synchronization follows a git-like push/pull/rebase model:
 * - **Push**: Local changes are sent to server as diff operations
 * - **Pull**: Server changes are received and applied locally
 * - **Rebase**: Conflicting changes are resolved by undoing local changes,
 *   applying server changes, then re-applying local changes on top
 *
 * @example
 * ```ts
 * import { TLSyncClient, ClientWebSocketAdapter } from '@tldraw/sync-core'
 * import { createTLStore } from '@tldraw/store'
 *
 * // Create store and socket
 * const store = createTLStore({ schema: mySchema })
 * const socket = new ClientWebSocketAdapter('ws://localhost:3000/sync')
 *
 * // Create sync client
 * const syncClient = new TLSyncClient({
 *   store,
 *   socket,
 *   presence: atom(null),
 *   onLoad: () => console.log('Connected and loaded'),
 *   onSyncError: (reason) => console.error('Sync failed:', reason)
 * })
 *
 * // Changes to store are now automatically synchronized
 * store.put([{ id: 'shape1', type: 'geo', x: 100, y: 100 }])
 * ```
 *
 * @example
 * ```ts
 * // Advanced usage with presence and custom messages
 * const syncClient = new TLSyncClient({
 *   store,
 *   socket,
 *   presence: atom({ cursor: { x: 0, y: 0 }, userName: 'Alice' }),
 *   presenceMode: atom('full'),
 *   onCustomMessageReceived: (data) => {
 *     if (data.type === 'chat') {
 *       showChatMessage(data.message, data.from)
 *     }
 *   },
 *   onAfterConnect: (client, { isReadonly }) => {
 *     if (isReadonly) {
 *       showNotification('Connected in read-only mode')
 *     }
 *   }
 * })
 * ```
 *
 * @public
 */
export class TLSyncClient<R extends UnknownRecord, S extends Store<R> = Store<R>> {
	/** The last clock time from the most recent server update */
	private lastServerClock = -1
	private lastServerInteractionTimestamp = Date.now()
	/**
	 * Send time of the oldest outstanding ping; answered iff `lastServerInteractionTimestamp >= it`
	 * (any server message counts). Null until the first ping after (re)connect.
	 */
	private firstUnansweredPingAt: number | null = null

	/** The queue of in-flight push requests that have not yet been acknowledged by the server */
	private pendingPushRequests: TLPushRequest<R>[] = []
	private connectedRequestId: string | null = null
	private queuedBases?: Map<IdOf<R>, R | null>
	private pendingCorrections?: WeakMap<RecordOp<R>, R>
	private interrupted: {
		connectRequestId: string
		firstPendingClientClock: number
		pushes: Array<{ clientClock: number; diff: NetworkDiff<R> }> | null
		unsent: RecordsDiff<R>
	} | null = null
	// Keep local changes in push order. Null means they may be stale or the
	// backlog exceeded MAX_TRACKED_PUSHES.
	private pendingLocalDiffs: (RecordsDiff<R> | undefined)[] | null = []
	private unsentChanges: {
		nextDiff?: RecordsDiff<R>
		nextPresence?: R | null
		corrections?: Map<string, R>
	} = { nextDiff: undefined, nextPresence: undefined }

	/**
	 * The diff of 'unconfirmed', 'optimistic' changes that have been made locally by the user if we
	 * take this diff, reverse it, and apply that to the store, our store will match exactly the most
	 * recent state of the server that we know about
	 */
	private speculativeChanges: RecordsDiff<R> = {
		added: {} as any,
		updated: {} as any,
		removed: {} as any,
	}

	private disposables: Array<() => void> = []

	/** Separate scheduler instance for network sync operations */
	private readonly fpsScheduler: FpsScheduler

	/** Send any unsent push requests to the server, bypassing the throttle */
	private readonly sendUnsentChangesNow: () => void

	/** Send any unsent push requests to the server */
	private readonly sendUnsentChanges: {
		(): void
		cancel?(): void
	}

	/** Schedule a rebase operation */
	private readonly scheduleRebase: {
		(): void
		cancel?(): void
	}

	/** @internal */
	readonly store: S
	/** @internal */
	readonly socket: TLPersistentClientSocket<TLSocketClientSentEvent<R>, TLSocketServerSentEvent<R>>

	/** @internal */
	readonly presenceState: Signal<R | null> | undefined
	/** @internal */
	readonly presenceMode: Signal<TLPresenceMode> | undefined

	// isOnline is true when we have an open socket connection and we have
	// established a connection with the server room (i.e. we have received a 'connect' message)
	/** @internal */
	isConnectedToRoom = false

	/** Pushes get consecutive clocks, including across reconnects. */
	private clientClock = 0

	/**
	 * Callback executed immediately after successful connection to sync room.
	 * Use this to perform any post-connection setup required for your application,
	 * such as initializing default content or updating UI state.
	 *
	 * @param self - The TLSyncClient instance that connected
	 * @param details - Connection details
	 *   - isReadonly - Whether the connection is in read-only mode
	 *   - objectAccess - Write access for object-store lane record types (defaults to 'write'
	 *     when the server doesn't send it, e.g. older servers or rooms with no object lane)
	 */
	private readonly onAfterConnect?: (
		self: this,
		details: { isReadonly: boolean; objectAccess: TLObjectStoreAccess }
	) => void

	private readonly onCustomMessageReceived?: TLCustomMessageHandler

	private isDebugging = false
	private debug(...args: any[]) {
		if (this.isDebugging) {
			// eslint-disable-next-line no-console
			console.debug(...args)
		}
	}

	private readonly presenceType: R['typeName'] | null
	private readonly presenceIds: Signal<Set<IdOf<R>>> | null

	private didCancel?: () => boolean

	private isClosing = false

	/**
	 * Creates a new TLSyncClient instance to manage synchronization with a remote server.
	 *
	 * @param config - Configuration object for the sync client
	 *   - store - The local tldraw store to synchronize
	 *   - socket - WebSocket adapter for server communication
	 *   - presence - Reactive signal containing current user's presence data
	 *   - presenceMode - Optional signal controlling presence sharing (defaults to 'full')
	 *   - onLoad - Callback fired when initial sync completes successfully
	 *   - onSyncError - Callback fired when sync fails with error reason
	 *   - onCustomMessageReceived - Optional handler for custom messages
	 *   - onAfterConnect - Optional callback fired after successful connection
	 *   - self - The TLSyncClient instance
	 *   - details - Connection details including readonly status
	 *   - didCancel - Optional function to check if sync should be cancelled
	 */
	constructor(config: {
		store: S
		socket: TLPersistentClientSocket<any, any>
		presence: Signal<R | null>
		presenceMode?: Signal<TLPresenceMode>
		onLoad(self: TLSyncClient<R, S>): void
		onSyncError(reason: string): void
		onCustomMessageReceived?: TLCustomMessageHandler
		onAfterConnect?(
			self: TLSyncClient<R, S>,
			details: { isReadonly: boolean; objectAccess: TLObjectStoreAccess }
		): void
		didCancel?(): boolean
	}) {
		this.didCancel = config.didCancel

		this.presenceType = config.store.scopedTypes.presence.values().next().value ?? null
		this.presenceIds = this.presenceType ? config.store.query.ids(this.presenceType) : null

		// Create a separate throttle instance for network sync operations
		// This ensures sync operations have their own queue separate from UI operations
		this.fpsScheduler = new FpsScheduler(COLLABORATIVE_MODE_FPS)

		this.sendUnsentChangesNow = () => {
			this.debug('sending unsent changes', {
				isConnectedToRoom: this.isConnectedToRoom,
				unsentChanges: this.unsentChanges,
			})
			if (!this.isConnectedToRoom || this.store.isPossiblyCorrupted()) {
				return
			}
			if (!this.unsentChanges.nextDiff && !this.unsentChanges.nextPresence) {
				return
			}
			const diff = this.unsentChanges.nextDiff
				? (getNetworkDiff(this.unsentChanges.nextDiff) ?? undefined)
				: undefined
			const presence = this.unsentChanges.nextPresence
				? getPresenceOp<R>(this.lastPushedPresenceState, this.unsentChanges.nextPresence)
				: undefined

			if (!diff && !presence) {
				return
			}

			if (diff && this.unsentChanges.corrections) {
				this.pendingCorrections ??= new WeakMap()
				for (const [id, record] of this.unsentChanges.corrections) {
					if (diff[id]) this.pendingCorrections.set(diff[id], record)
				}
			}
			const pushRequest: TLPushRequest<R> = {
				type: 'push',
				clientClock: this.clientClock,
				diff,
				presence,
			}

			this.debug('sending push request', pushRequest)
			this.socket.sendMessage(pushRequest)

			if (this.unsentChanges.nextPresence) {
				this.lastPushedPresenceState = this.unsentChanges.nextPresence
			}
			this.clientClock++
			if (this.pendingPushRequests.length >= MAX_TRACKED_PUSHES) this.pendingLocalDiffs = null
			if (this.pendingLocalDiffs && !this.canKeepUnsentUpdates(diff)) {
				this.pendingLocalDiffs = null
			}
			this.pendingLocalDiffs?.push(this.unsentChanges.nextDiff)
			this.pendingPushRequests.push(pushRequest)
			this.queuedBases = undefined
			this.unsentChanges.corrections = undefined
			this.unsentChanges.nextDiff = undefined
			this.unsentChanges.nextPresence = undefined
		}
		this.sendUnsentChanges = this.fpsScheduler.fpsThrottle(this.sendUnsentChangesNow)

		this.scheduleRebase = this.fpsScheduler.fpsThrottle(this.rebase)

		if (typeof window !== 'undefined') {
			;(window as any).tlsync = this
		}
		this.store = config.store
		this.socket = config.socket
		this.onAfterConnect = config.onAfterConnect
		this.onCustomMessageReceived = config.onCustomMessageReceived

		let didLoad = false

		this.presenceState = config.presence
		this.presenceMode = config.presenceMode

		// Pushes wait for an animation frame, and in solo mode for up to a second, so edits made just
		// before the tab closes would be lost. `pagehide` is the last reliable event before unload on
		// desktop; mobile can discard a page without firing it, so we also flush when the tab is hidden.
		// See #10679.
		if (typeof window !== 'undefined' && typeof document !== 'undefined') {
			const onPageHide = () => this.flushUnsentChanges()
			const onVisibilityChange = () => {
				if (document.visibilityState === 'hidden') this.flushUnsentChanges()
			}
			window.addEventListener('pagehide', onPageHide)
			document.addEventListener('visibilitychange', onVisibilityChange)
			this.disposables.push(() => {
				window.removeEventListener('pagehide', onPageHide)
				document.removeEventListener('visibilitychange', onVisibilityChange)
			})
		}

		this.disposables.push(
			// when local 'user' changes are made, send them to the server
			// or stash them locally in offline mode
			this.store.listen(
				({ changes }) => {
					// close() flushes the store through this listener to collect the last edits, and
					// useSync sets didCancel before calling close(), so closing must not drop them.
					if (this.didCancel?.() && !this.isClosing) return this.close()
					this.debug('received store changes', { changes })
					this.push(changes)
				},
				{ source: 'user', scope: 'document' }
			),
			// when the server sends us events, handle them
			this.socket.onReceiveMessage((msg) => {
				if (this.didCancel?.()) return this.close()
				this.debug('received message from server', msg)
				this.handleServerEvent(msg)
				// the first time we receive a message from the server, we should trigger

				// one of the load callbacks
				if (!didLoad) {
					didLoad = true
					config.onLoad(this)
				}
			}),
			// handle switching between online and offline
			this.socket.onStatusChange((ev) => {
				if (this.didCancel?.()) return this.close()
				this.debug('socket status changed', ev.status)
				if (ev.status === 'online') {
					this.sendConnectMessage()
				} else if (ev.status === 'error') {
					this.resetConnection()
					didLoad = true
					config.onSyncError(ev.reason)
					this.close()
				} else {
					this.disconnect()
				}
			}),
			// Send a ping every PING_INTERVAL ms while online
			interval(() => {
				if (this.didCancel?.()) return this.close()
				this.debug('ping loop', { isConnectedToRoom: this.isConnectedToRoom })
				if (!this.isConnectedToRoom) return
				try {
					// advance the marker only when the previous ping was answered: a half-open socket
					// that accepts sends but returns nothing must not keep refreshing its own alibi
					if (
						this.firstUnansweredPingAt === null ||
						this.lastServerInteractionTimestamp >= this.firstUnansweredPingAt
					) {
						this.firstUnansweredPingAt = Date.now()
					}
					this.socket.sendMessage({ type: 'ping' })
				} catch (error) {
					console.warn('ping failed, resetting', error)
					this.disconnect()
				}
			}, PING_INTERVAL),
			// Check the server connection health, reset the connection if needed
			interval(() => {
				if (this.didCancel?.()) return this.close()
				this.debug('health check loop', { isConnectedToRoom: this.isConnectedToRoom })
				if (!this.isConnectedToRoom) return
				const timeSinceLastServerInteraction = Date.now() - this.lastServerInteractionTimestamp

				if (
					timeSinceLastServerInteraction <
					MAX_TIME_TO_WAIT_FOR_SERVER_INTERACTION_BEFORE_RESETTING_CONNECTION
				) {
					this.debug('health check passed', { timeSinceLastServerInteraction })
					return
				}

				// Silence alone is not evidence of a dead socket: in a throttled hidden tab our own ping
				// loop stops, so the server had nothing to answer. Only reset on an unanswered ping.
				const firstUnansweredPingAt = this.firstUnansweredPingAt
				const pingOverdue =
					firstUnansweredPingAt !== null &&
					this.lastServerInteractionTimestamp < firstUnansweredPingAt &&
					Date.now() - firstUnansweredPingAt >= PONG_TIMEOUT
				if (!pingOverdue) {
					this.debug('health check stale but no overdue ping', { timeSinceLastServerInteraction })
					return
				}

				// A frozen tab can deliver a queued pong only after these catch-up ticks run, so one
				// spurious reset on unfreeze is still possible — rare, and the reconnect is clean.
				console.warn(`Haven't heard from the server in a while, resetting connection...`, {
					timeSinceLastServerInteraction,
					pingOutstandingMs: Date.now() - firstUnansweredPingAt!,
				})
				this.disconnect()
			}, PING_INTERVAL * 2)
		)

		if (this.presenceState) {
			this.disposables.push(
				react('pushPresence', () => {
					if (this.didCancel?.()) return this.close()
					const mode = this.presenceMode?.get()
					this.fpsScheduler.updateTargetFps(this.getSyncFps())
					if (mode !== 'full') return
					this.pushPresence(this.presenceState!.get())
				})
			)
		}

		// if the socket is already online before this client was instantiated
		// then we should send a connect message right away
		if (this.socket.connectionStatus === 'online') {
			this.sendConnectMessage()
		}
	}

	/** @internal */
	latestConnectRequestId: string | null = null

	/**
	 * This is the first message that is sent over a newly established socket connection. And we need
	 * to wait for the response before this client can be used.
	 */
	private sendConnectMessage() {
		if (this.isConnectedToRoom) {
			console.error('sendConnectMessage called while already connected')
			return
		}
		this.debug('sending connect message')
		this.latestConnectRequestId = uniqueId()
		this.socket.sendMessage({
			type: 'connect',
			connectRequestId: this.latestConnectRequestId,
			...(this.interrupted && {
				previousConnection: {
					connectRequestId: this.interrupted.connectRequestId,
					firstPendingClientClock: this.interrupted.firstPendingClientClock,
				},
			}),
			schema: this.store.schema.serialize(),
			protocolVersion: getTlsyncProtocolVersion(),
			lastServerClock: this.lastServerClock,
		})
	}

	private disconnect() {
		// A hidden tab can receive a commit without getting another frame.
		// Dropping it would replay the whole create over a peer's newer edit.
		if (this.incomingDiffBuffer.length) this.rebase()
		if (this.connectedRequestId) {
			const pushes = []
			for (const { diff, clientClock } of this.pendingPushRequests) {
				if (diff) pushes.push({ diff, clientClock })
			}
			this.interrupted = pushes.length
				? {
						connectRequestId: this.connectedRequestId,
						firstPendingClientClock: pushes[0].clientClock,
						// A single push can't be partially acknowledged. Only keep
						// the payloads when a reply might split the queue.
						pushes: pushes.length > 1 ? pushes : null,
						unsent: this.unsentChanges.nextDiff ?? createEmptyRecordsDiff<R>(),
					}
				: null
		}
		this.resetConnection()
	}

	/** Switch to offline mode */
	private resetConnection(hard = false) {
		this.debug('resetting connection')
		if (hard) {
			this.lastServerClock = 0
		}
		// kill all presence state
		const keys = this.presenceIds?.get()
		if (keys?.size) {
			this.store.mergeRemoteChanges(() => {
				this.store.remove([...keys])
			})
		}
		this.lastPushedPresenceState = null
		this.isConnectedToRoom = false
		this.connectedRequestId = null
		this.latestConnectRequestId = null
		this.firstUnansweredPingAt = null
		this.pendingPushRequests = []
		if (!this.interrupted) this.queuedBases = undefined
		this.pendingLocalDiffs = []
		this.incomingDiffBuffer = []
		this.unsentChanges.corrections = undefined
		this.unsentChanges.nextDiff = undefined
		this.unsentChanges.nextPresence = undefined
		if (this.socket.connectionStatus === 'online') {
			this.socket.restart()
		}
	}

	private getReconnectDiff(lastProcessed: number | undefined): NetworkDiff<R> | null {
		const stash = this.speculativeChanges
		const previous = this.interrupted
		if (
			!previous ||
			lastProcessed === undefined ||
			!Number.isSafeInteger(lastProcessed) ||
			lastProcessed < previous.firstPendingClientClock ||
			lastProcessed >= this.clientClock
		) {
			return getNetworkDiff(stash)
		}

		// An offline delete can cancel a pending create in the stash. If the room
		// already processed the create, we still need to send the delete.
		const unsent = getNetworkDiff(previous.unsent)
		if (!previous.pushes || lastProcessed >= previous.pushes.at(-1)!.clientClock) return unsent

		// Some pushes never arrived. Compose their operations with the offline
		// edits so that changes that cancel out don't overwrite a peer's work.
		const records = new Map<IdOf<R>, { before: R | undefined; after: R | undefined }>()
		for (const { clientClock, diff } of previous.pushes) {
			for (const id in diff) {
				const key = id as IdOf<R>
				let record = records.get(key)
				if (!record) {
					const base = stash.added[key]
						? undefined
						: (stash.updated[key]?.[0] ??
							stash.removed[key] ??
							(this.store.unsafeGetWithoutCapture(key) as R | undefined))
					record = { before: base, after: base }
					records.set(key, record)
				}
				const op = diff[id]
				record.after = this.pendingCorrections?.get(op) ?? applyRecordOp(record.after, op)
				if (clientClock <= lastProcessed) record.before = record.after
			}
		}

		const replay = unsent ?? {}
		for (const [id, { before, after }] of records) {
			if (before === after) continue
			const next = replay[id] ? applyRecordOp(after, replay[id]) : after
			if (before && next) {
				const patch = diffRecord(before, next)
				if (patch) replay[id] = [RecordOpType.Patch, patch]
				else delete replay[id]
			} else if (next) replay[id] = [RecordOpType.Put, next]
			else if (before) replay[id] = [RecordOpType.Remove]
			else delete replay[id]
		}
		return replay
	}

	/**
	 * Invoked when the socket connection comes online, either for the first time or as the result of
	 * a reconnect. The goal is to rebase on the server's state and fire off a new push request for
	 * any local changes that were made while offline.
	 */
	private didReconnect(event: Extract<TLSocketServerSentEvent<R>, { type: 'connect' }>) {
		this.debug('did reconnect', event)
		if (event.connectRequestId !== this.latestConnectRequestId) {
			// ignore connect events for old connect requests
			return
		}
		this.latestConnectRequestId = null

		if (this.isConnectedToRoom) {
			console.error('didReconnect called while already connected')
			this.resetConnection(true)
			return
		}
		if (this.pendingPushRequests.length > 0) {
			console.error('pendingPushRequests should already be empty when we reconnect')
			this.resetConnection(true)
			return
		}
		// Local changes reach `push` (and so `speculativeChanges`) on the store's frame-throttled
		// history flush. Anything still queued there would be neither reverted below nor
		// re-applied on top of the server state, so bring speculativeChanges up to date first.
		try {
			this.store._flushHistory()
		} catch (e) {
			console.error(e)
		}

		// at the end of this process we want to have at most one pending push request
		// based on anything inside this.speculativeChanges
		transact(() => {
			// Now our goal is to rebase on the server's state.
			// This means wiping away any peer presence data, which the server will replace in full on every connect.
			// If the server does not have enough history to give us a partial document state hydration we will
			// also need to wipe away all of our document state before hydrating with the server's state from scratch.
			const stashedChanges = this.speculativeChanges
			const networkDiff = this.getReconnectDiff(event.lastProcessedClientClock)
			this.interrupted = null
			this.pendingCorrections = undefined
			this.queuedBases = undefined
			this.connectedRequestId = event.connectRequestId
			this.speculativeChanges = { added: {} as any, updated: {} as any, removed: {} as any }

			this.store.mergeRemoteChanges(() => {
				// gather records to delete in a NetworkDiff
				const wipeDiff: NetworkDiff<R> = {}
				const wipeAll = event.hydrationType === 'wipe_all'
				if (wipeAll) {
					for (const record of this.store.allRecords()) {
						if (
							this.store.scopedTypes.document.has(record.typeName) ||
							record.typeName === this.presenceType
						) {
							wipeDiff[record.id] = [RecordOpType.Remove]
						}
					}
				} else {
					this.store.applyDiff(reverseRecordsDiff(stashedChanges), { runCallbacks: false })
					for (const id of this.presenceIds?.get() ?? []) {
						wipeDiff[id] = [RecordOpType.Remove]
					}
				}

				// then apply the upstream changes
				this.applyNetworkDiff({ ...wipeDiff, ...event.diff })

				this.isConnectedToRoom = true

				// now re-apply the speculative changes creating a new push request with the
				// appropriate diff
				if (!networkDiff) return
				const speculativeChanges = this.store.filterChangesByScope(
					this.store.extractingChanges(() => {
						this.applyNetworkDiff(networkDiff)
					}),
					'document'
				)
				if (speculativeChanges) this.push(speculativeChanges)
			})

			this.onAfterConnect?.(this, {
				isReadonly: event.isReadonly,
				objectAccess: event.objectAccess ?? 'write',
			})
		})

		this.lastServerClock = event.serverClock

		// After the transaction, not inside it: `pushPresence` flushes document changes so that
		// they are sent before presence, and a flush cannot deliver an operation that is still open.
		const presence = this.presenceState?.get()
		if (presence) {
			this.pushPresence(presence)
		}
	}

	private incomingDiffBuffer: TLSocketServerSentDataEvent<R>[] = []

	/** Handle events received from the server */
	private handleServerEvent(event: TLSocketServerSentEvent<R>) {
		this.debug('received server event', event)
		this.lastServerInteractionTimestamp = Date.now()
		// always update the lastServerClock when it is present
		switch (event.type) {
			case 'connect':
				this.didReconnect(event)
				break
			// legacy v4 events
			case 'patch':
			case 'push_result':
				if (!this.isConnectedToRoom) break
				this.incomingDiffBuffer.push(event)
				this.scheduleRebase()
				break
			case 'data':
				// wait for a connect to succeed before processing more events
				if (!this.isConnectedToRoom) break
				this.incomingDiffBuffer.push(...event.data)
				this.scheduleRebase()
				break
			case 'incompatibility_error':
				// legacy unrecoverable errors
				console.error('incompatibility error is legacy and should no longer be sent by the server')
				break
			case 'pong':
				// noop, we only use ping/pong to set lastSeverInteractionTimestamp
				break
			case 'custom':
				this.onCustomMessageReceived?.call(null, event.data)
				break

			default:
				exhaustiveSwitchError(event)
		}
	}

	/**
	 * Closes the sync client and cleans up all resources.
	 *
	 * Call this method when you no longer need the sync client to prevent
	 * memory leaks and close the WebSocket connection. After calling close(),
	 * the client cannot be reused.
	 *
	 * If the socket is still online, any local changes not yet sent are pushed first, so
	 * close the client before the socket to avoid losing recent edits.
	 *
	 * @example
	 * ```ts
	 * // Clean shutdown
	 * syncClient.close()
	 * ```
	 */
	close() {
		if (this.isClosing) return
		this.isClosing = true
		this.debug('closing')
		try {
			// Must run before the disposables: it relies on the store listener to hand over changes
			// that haven't reached the client yet. Cancelling the throttle alone would drop them.
			this.flushUnsentChanges()
		} catch (error) {
			// The flush is best effort; a failure must not leave the client's listeners and timers
			// running.
			console.warn('failed to send unsent changes while closing', error)
		}
		this.disposables.forEach((dispose) => dispose())
		this.interrupted = null
		this.pendingCorrections = undefined
		this.queuedBases = undefined
		this.unsentChanges.corrections = undefined
		this.sendUnsentChanges.cancel?.()
		this.scheduleRebase.cancel?.()
		if (typeof window !== 'undefined' && (window as any).tlsync === this) {
			delete (window as any).tlsync
		}
	}

	/** Send unsent changes now instead of waiting for the throttle's next frame. */
	private flushUnsentChanges() {
		// Closing the socket emits no status event, so `isConnectedToRoom` can still be true for a
		// disposed socket, whose `sendMessage` throws.
		if (this.socket.connectionStatus !== 'online') return
		// The store also hands changes over on a frame, so without this an edit made a moment ago
		// hasn't reached `unsentChanges` yet.
		this.store._flushHistory()
		this.sendUnsentChangesNow()
	}

	private lastPushedPresenceState: R | null = null

	private pushPresence(nextPresence: R | null) {
		// make sure we push any document changes first
		this.store._flushHistory()

		if (!this.isConnectedToRoom) {
			// if we're offline, don't do anything
			return
		}

		this.unsentChanges.nextPresence = nextPresence
		this.sendUnsentChanges()
	}

	/** Push a change to the server, or stash it locally if we're offline */
	private push(change: RecordsDiff<any>) {
		this.debug('push', change)
		// Removing and recreating a record can change where it falls in
		// the order of updates when the client squashes pushes for replay.
		for (const id in change.added) {
			const key = id as IdOf<R>
			if (this.speculativeChanges.removed[key] || this.unsentChanges.nextDiff?.removed[key]) {
				this.pendingLocalDiffs = null
				break
			}
		}
		if (this.queuedBases || this.unsentChanges.corrections) this.refreshQueuedChanges(change)
		squashRecordDiffsMutable(this.speculativeChanges, [change])
		if (!this.isConnectedToRoom) {
			if (this.interrupted) squashRecordDiffsMutable(this.interrupted.unsent, [change])
			return
		}
		if (!this.unsentChanges.nextDiff) {
			this.unsentChanges.nextDiff = { added: {} as any, updated: {} as any, removed: {} as any }
		}
		// records are immutable, so sharing their references with `change` is fine — the
		// squash gives nextDiff its own containers and tuples without deep-cloning records
		squashRecordDiffsMutable(this.unsentChanges.nextDiff, [change])
		this.sendUnsentChanges()
	}

	/** Get the target FPS for network operations based on presence mode */
	private getSyncFps(): number {
		return this.presenceMode?.get() === 'solo' ? SOLO_MODE_FPS : COLLABORATIVE_MODE_FPS
	}

	private mayRunBeforeHandler(typeName: R['typeName'], op: RecordOpType): boolean {
		const effects = this.store.sideEffects
		if (op === RecordOpType.Remove) return effects.hasBeforeHandler(typeName, 'delete')
		return (
			effects.hasBeforeHandler(typeName, 'change') ||
			(op === RecordOpType.Put && effects.hasBeforeHandler(typeName, 'create'))
		)
	}

	// A squashed update can be absent from the wire diff. Keeping it in the
	// optimistic diff would change the order of after-handlers during a later rebase.
	private canKeepUnsentUpdates(diff: NetworkDiff<R> | null | undefined) {
		const updated = this.unsentChanges.nextDiff?.updated
		for (const id in updated) {
			const op = diff?.[id]
			if (!op || op[0] !== RecordOpType.Patch) return false
			const [before, after] = updated[id as IdOf<R>]
			if (!canKeepUpdate(before, after, op[1])) return false
		}
		return true
	}

	private needsFullReplay(diff: NetworkDiff<R>, source: 'local' | 'remote') {
		for (const id in diff) {
			const op = diff[id]
			// Undoing a create or delete can change record iteration order and
			// which record a new query returns first, even without a conflict.
			if (source === 'local' && op[0] !== RecordOpType.Patch) return true
			const key = id as IdOf<R>
			const record =
				op[0] === RecordOpType.Put
					? op[1]
					: (this.speculativeChanges.updated[key]?.[0] ??
						this.speculativeChanges.removed[key] ??
						this.store.unsafeGetWithoutCapture(key))
			if (!record || this.mayRunBeforeHandler(record.typeName, op[0])) return true
		}
		return false
	}

	private applyNetworkDiff(diff: NetworkDiff<R>, replay?: 'pending' | 'unsent') {
		this.debug('applyNetworkDiff', diff)
		const added: R[] = []
		const updated: R[] = []
		const removed: IdOf<R>[] = []
		for (const id of Object.keys(diff)) {
			const op = diff[id]
			if (op[0] === RecordOpType.Put) {
				const existing = this.store.get(id as RecordId<any>)
				if (existing && !isEqual(existing, op[1])) {
					updated.push(op[1])
				} else {
					added.push(op[1])
				}
			} else if (op[0] === RecordOpType.Patch) {
				const record = this.store.get(id as RecordId<any>)
				if (record) updated.push(applyObjectDiff(record, op[1]))
				else if (replay === 'pending') this.pendingCorrections?.delete(op)
			} else if (op[0] === RecordOpType.Remove && this.store.has(id as RecordId<any>)) {
				removed.push(id as IdOf<R>)
			}
		}
		// The caller already holds a remote change batch. Preserve the order and
		// single put that before-change handlers see in Store.applyDiff.
		if (added.length) this.store.put(updated.length ? added.concat(updated) : added)
		else if (updated.length) this.store.put(updated)
		if (replay) {
			this.rememberCorrections(diff, added, replay)
			this.rememberCorrections(diff, updated, replay)
		}
		if (removed.length) this.store.remove(removed)
	}

	// Later appends use offsets into the corrected value. Rebuilding outstanding
	// edits from the wire operations alone can drop those appends on reconnect.
	private rememberCorrections(diff: NetworkDiff<R>, proposed: R[], replay: 'pending' | 'unsent') {
		for (const record of proposed) {
			const stored = this.store.unsafeGetWithoutCapture(record.id as IdOf<R>) as R | undefined
			const op = diff[record.id]
			if (stored && stored !== record && !isEqual(stored, record)) {
				if (replay === 'unsent') {
					this.unsentChanges.corrections ??= new Map()
					this.unsentChanges.corrections.set(record.id, stored)
				} else {
					this.pendingCorrections ??= new WeakMap()
					this.pendingCorrections.set(op, stored)
				}
			} else this.pendingCorrections?.delete(op)
		}
	}

	private replayUnsent() {
		const unsent = this.unsentChanges.nextDiff
		if (!unsent) return
		this.queuedBases = undefined
		this.unsentChanges.corrections = undefined
		for (const entries of [unsent.added, unsent.updated, unsent.removed]) {
			for (const id in entries) {
				const key = id as IdOf<R>
				const before = this.store.unsafeGetWithoutCapture(key) as R | undefined
				if (before === (unsent.updated[key]?.[0] ?? unsent.removed[key])) continue
				this.queuedBases ??= new Map()
				this.queuedBases.set(key, before ?? null)
			}
		}
		const diff = getNetworkDiff(unsent)
		if (diff) this.applyNetworkDiff(diff, 'unsent')
	}

	// Keep the original wire operation until a later edit touches this record.
	// Squashing that edit against the old base can erase it or copy peer changes.
	private refreshQueuedChanges(change: RecordsDiff<R>) {
		const unsent = this.unsentChanges.nextDiff ?? this.interrupted?.unsent
		if (!unsent) return
		for (const entries of [change.added, change.updated, change.removed]) {
			for (const id in entries) {
				this.unsentChanges.corrections?.delete(id)
				const key = id as IdOf<R>
				const before = this.queuedBases?.get(key)
				if (before === undefined) continue
				this.queuedBases?.delete(key)
				if (!before) {
					delete unsent.updated[key]
					delete unsent.removed[key]
				} else if (unsent.removed[key]) {
					unsent.removed[key] = before
				} else if (unsent.added[key]) {
					unsent.updated[key] = [before, unsent.added[key]]
					delete unsent.added[key]
				} else {
					unsent.updated[key][0] = before
				}
			}
		}
	}

	private tryRebaseConfirmed(events: TLSocketServerSentDataEvent<R>[]) {
		const pending = this.pendingPushRequests
		const unsent = this.unsentChanges.nextDiff
		if (!this.pendingLocalDiffs || (!pending.length && !unsent)) return false

		// A before-handler can read or write other records. It needs the confirmed
		// store at its turn in the replay, even if its own record is uncontested.
		for (const { diff } of pending) {
			if (diff && this.needsFullReplay(diff, 'local')) return false
		}
		const unsentDiff = unsent && getNetworkDiff(unsent)
		if (unsent && !this.canKeepUnsentUpdates(unsentDiff)) return false
		if (unsentDiff && this.needsFullReplay(unsentDiff, 'local')) return false
		let commits = 0
		let conflicts: Set<IdOf<R>> | undefined
		for (const event of events) {
			if (event.type === 'patch') {
				if (this.needsFullReplay(event.diff, 'remote')) return false
				for (const id in event.diff) {
					if (unsentDiff?.[id]) return false
					const key = id as IdOf<R>
					// Edits can cancel in the speculative diff. Include pushes confirmed
					// earlier in this batch to preserve the order of after-handlers.
					for (let i = 0; i < pending.length; i++) {
						const local = this.pendingLocalDiffs[i]
						const op = pending[i].diff?.[id]
						if (!op) continue
						const peer = event.diff[id]
						// A create, delete or write to the same field can turn a later
						// edit into a no-op and change its position in the speculative diff.
						if (op[0] !== RecordOpType.Patch || peer[0] !== RecordOpType.Patch) return false
						if (!local?.updated[key] || !this.speculativeChanges.updated[key]) return false
						for (const field in op[1]) if (Object.hasOwn(peer[1], field)) return false
						conflicts ??= new Set()
						conflicts.add(key)
						// Bound the work of rebuilding each push's partial diff.
						if (conflicts.size > 64) return false
					}
				}
			} else {
				const request = pending[commits]
				if (!request || event.action !== 'commit' || event.clientClock !== request.clientClock) {
					return false
				}
				commits++
			}
		}

		if (conflicts) {
			const changed = createEmptyRecordsDiff<R>()
			const { updated } = this.speculativeChanges
			// The first write to each ID determines when its after-handler runs.
			const ids = conflicts.size === 1 ? conflicts : (Object.keys(updated) as IdOf<R>[])
			for (const id of ids) {
				if (conflicts.has(id)) changed.updated[id] = updated[id]
			}
			this.store.applyDiff(reverseRecordsDiff(changed), { runCallbacks: false })
		}
		if (commits < events.length) {
			let index = 0
			for (const event of events) {
				if (event.type === 'patch') this.applyNetworkDiff(event.diff)
				else if (conflicts) this.replayConflicts(pending[index++], conflicts)
			}
		}

		if (commits) {
			pending.splice(0, commits)
			this.pendingLocalDiffs.splice(0, commits)
		}
		if (conflicts) {
			for (let i = 0; i < pending.length; i++) {
				const local = this.pendingLocalDiffs[i]
				if (!local) continue
				const replayed = this.store.extractingChanges(() =>
					this.replayConflicts(pending[i], conflicts, 'pending')
				)
				for (const id of conflicts) {
					const tuple = replayed.updated[id]
					if (tuple) local.updated[id] = tuple
					else delete local.updated[id]
				}
			}
		}
		if (commits || conflicts) {
			// Validation may cancel an edit during replay. The first surviving edit
			// determines that record's callback order if a later push is discarded.
			this.speculativeChanges = createEmptyRecordsDiff()
			for (const local of this.pendingLocalDiffs) {
				if (local) squashRecordDiffsMutable(this.speculativeChanges, [local])
			}
			if (unsent) squashRecordDiffsMutable(this.speculativeChanges, [unsent])
		}
		return true
	}

	private replayConflicts(request: TLPushRequest<R>, conflicts: Set<IdOf<R>>, mode?: 'pending') {
		if (!request.diff) return
		const replay: NetworkDiff<R> = {}
		const ids = conflicts.size === 1 ? conflicts : Object.keys(request.diff)
		for (const id of ids)
			if (conflicts.has(id as IdOf<R>) && request.diff[id]) replay[id] = request.diff[id]
		this.applyNetworkDiff(replay, mode)
	}

	// eslint-disable-next-line tldraw/prefer-class-methods
	private rebase = () => {
		// need to make sure that our speculative changes are in sync with the actual store instance before
		// proceeding, to avoid inconsistency bugs.
		this.store._flushHistory()
		if (this.incomingDiffBuffer.length === 0) return

		const diffs = this.incomingDiffBuffer
		this.incomingDiffBuffer = []

		try {
			this.store.mergeRemoteChanges(() => {
				if (this.tryRebaseConfirmed(diffs)) return

				// first undo speculative changes
				this.store.applyDiff(reverseRecordsDiff(this.speculativeChanges), { runCallbacks: false })

				// then apply network diffs on top of known-to-be-synced data
				for (const diff of diffs) {
					if (diff.type === 'patch') {
						this.applyNetworkDiff(diff.diff)
						continue
					}
					// handling push_result
					if (this.pendingPushRequests.length === 0) {
						throw new Error('Received push_result but there are no pending push requests')
					}
					if (this.pendingPushRequests[0].clientClock !== diff.clientClock) {
						throw new Error(
							'Received push_result for a push request that is not at the front of the queue'
						)
					}
					if (diff.action === 'discard') {
						this.pendingPushRequests.shift()
					} else if (diff.action === 'commit') {
						const request = this.pendingPushRequests.shift()!
						if ('diff' in request && request.diff) {
							this.applyNetworkDiff(request.diff)
						}
					} else {
						this.applyNetworkDiff(diff.action.rebaseWithDiff)
						this.pendingPushRequests.shift()
					}
				}
				// One full rebase needn't force every later drag step to rebase too.
				// Save what each push actually changes on the new base. An unsent
				// diff can still contain stale records, so wait until it is sent.
				const pending = this.pendingPushRequests
				this.pendingLocalDiffs =
					pending.length <= MAX_TRACKED_PUSHES && !this.unsentChanges.nextDiff
						? new Array(pending.length)
						: null
				try {
					this.speculativeChanges = this.store.extractingChanges(() => {
						for (let i = 0; i < pending.length; i++) {
							const diff = pending[i].diff
							if (!diff) continue
							// Replaying with a handler can change records outside the push.
							// Its result may be stale even if the handler is later removed.
							if (this.pendingLocalDiffs && this.needsFullReplay(diff, 'local')) {
								this.pendingLocalDiffs = null
							}
							if (this.pendingLocalDiffs) {
								this.pendingLocalDiffs[i] = this.store.extractingChanges(() =>
									this.applyNetworkDiff(diff, 'pending')
								)
							} else {
								this.applyNetworkDiff(diff, 'pending')
							}
						}
						this.replayUnsent()
					})
				} catch (e) {
					console.error(e)
					// throw away the speculative changes and start over
					this.speculativeChanges = { added: {} as any, updated: {} as any, removed: {} as any }
					this.resetConnection()
				}
			})
			this.lastServerClock = diffs.at(-1)?.serverClock ?? this.lastServerClock
		} catch (e) {
			console.error(e)
			this.store.ensureStoreIsUsable()
			this.resetConnection()
		}
	}
}
