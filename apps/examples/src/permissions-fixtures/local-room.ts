import { TLPersistentClientSocket, TLSocketRoom } from '@tldraw/sync'
import { TLOnBeforeCommit, TLRecord, TLSchema, uniqueId } from 'tldraw'

/**
 * A sync room that runs in the browser, so that one page can show several users side by side. In
 * your app, the room runs on your server and each user connects from their own browser. The room
 * code is the same.
 */
export class LocalRoom {
	readonly room: TLSocketRoom<TLRecord, void>
	private readonly userIds = new Map<string, string>()

	constructor(opts: { onBeforeCommit?: TLOnBeforeCommit; schema?: TLSchema } = {}) {
		this.room = new TLSocketRoom<TLRecord, void>({
			schema: opts.schema,
			onBeforeCommit: opts.onBeforeCommit,
			onSessionRemoved: (_room, { sessionId }) => {
				this.userIds.delete(sessionId)
			},
		})
	}

	/** Send a custom message to each open session of a user. */
	sendToUser(userId: string, message: unknown) {
		for (const [sessionId, sessionUserId] of this.userIds) {
			if (sessionUserId === userId) {
				this.room.sendCustomMessage(sessionId, message)
			}
		}
	}

	/** Connect a client as `userId`. `useSync` calls it through its `connect` option. */
	connect(userId: string): TLPersistentClientSocket {
		const sessionId = uniqueId()
		this.userIds.set(sessionId, userId)

		const toServer = new Set<(event: { data: string }) => void>()
		const toClient = new Set<(message: any) => void>()
		const statusListeners = new Set<(event: { status: 'online' | 'offline' }) => void>()

		const client: TLPersistentClientSocket = {
			connectionStatus: 'offline',
			sendMessage(message) {
				const data = JSON.stringify(message)
				setTimeout(() => toServer.forEach((listener) => listener({ data })))
			},
			onReceiveMessage(listener) {
				toClient.add(listener)
				return () => toClient.delete(listener)
			},
			onStatusChange(listener) {
				statusListeners.add(listener)
				return () => statusListeners.delete(listener)
			},
			restart() {},
			close: () => {
				client.connectionStatus = 'offline'
				toServer.clear()
				toClient.clear()
				this.room.handleSocketClose(sessionId)
			},
		}

		this.room.handleSocketConnect({
			sessionId,
			userId,
			socket: {
				readyState: 1,
				addEventListener(type, listener) {
					if (type === 'message') {
						toServer.add(listener)
					}
				},
				removeEventListener(_type, listener) {
					toServer.delete(listener)
				},
				send(data) {
					setTimeout(() => toClient.forEach((listener) => listener(JSON.parse(data))))
				},
				close() {},
			},
		})

		setTimeout(() => {
			client.connectionStatus = 'online'
			statusListeners.forEach((listener) => listener({ status: 'online' }))
		})
		return client
	}
}
