import { Atom, Signal, atom, computed } from '@tldraw/state'
import {
	BaseRecord,
	RecordId,
	Store,
	StoreSchema,
	StoreValidator,
	createRecordType,
} from '@tldraw/store'
import {
	CameraRecordType,
	DocumentRecordType,
	InstancePresenceRecordType,
	PageRecordType,
	TLDOCUMENT_ID,
	TLPage,
	TLRecord,
	createTLSchema,
} from '@tldraw/tlschema'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TestServer } from '../test/TestServer'
import { TestSocketPair } from '../test/TestSocketPair'
import { applyObjectDiff, NetworkDiff, RecordOpType, ValueOpType } from './diff'
import {
	TLConnectRequest,
	TLPushRequest,
	TLSocketClientSentEvent,
	TLSocketServerSentEvent,
	getTlsyncProtocolVersion,
} from './protocol'
import {
	TLPersistentClientSocket,
	TLPresenceMode,
	TLSocketStatusChangeEvent,
	TLSyncClient,
} from './TLSyncClient'

// These tests express the rules in SPEC.md sections 19 (CL), 20 (CP), and 21 (CR).
// Each test name cites the rule(s) it expresses.

const schema = createTLSchema()
const protocolVersion = getTlsyncProtocolVersion()
type TestRecord = TLRecord

// Mock socket implementation for testing
class MockSocket implements TLPersistentClientSocket<
	TLSocketClientSentEvent<TestRecord>,
	TLSocketServerSentEvent<TestRecord>
> {
	connectionStatus: 'online' | 'offline' | 'error' = 'offline'
	private messageListeners: Array<(msg: TLSocketServerSentEvent<TestRecord>) => void> = []
	private statusListeners: Array<(event: TLSocketStatusChangeEvent) => void> = []
	private sentMessages: TLSocketClientSentEvent<TestRecord>[] = []

	sendMessage(msg: TLSocketClientSentEvent<TestRecord>) {
		if (this.connectionStatus !== 'online') {
			throw new Error('Cannot send message when not online')
		}
		this.sentMessages.push(msg)
	}

	onReceiveMessage(callback: (val: TLSocketServerSentEvent<TestRecord>) => void) {
		this.messageListeners.push(callback)
		return () => {
			const index = this.messageListeners.indexOf(callback)
			if (index >= 0) this.messageListeners.splice(index, 1)
		}
	}

	onStatusChange(callback: (event: TLSocketStatusChangeEvent) => void) {
		this.statusListeners.push(callback)
		return () => {
			const index = this.statusListeners.indexOf(callback)
			if (index >= 0) this.statusListeners.splice(index, 1)
		}
	}

	restart(): void {
		this.connectionStatus = 'offline'
		this._notifyStatus({ status: 'offline' })
		// Simulate reconnection
		setTimeout(() => {
			this.connectionStatus = 'online'
			this._notifyStatus({ status: 'online' })
		}, 0)
	}

	close(): void {
		this.connectionStatus = 'offline'
		this._notifyStatus({ status: 'offline' })
	}

	// Test helpers
	mockServerMessage(message: TLSocketServerSentEvent<TestRecord>) {
		this.messageListeners.forEach((listener) => listener(message))
	}

	mockConnectionStatus(status: 'online' | 'offline' | 'error', reason?: string) {
		this.connectionStatus = status
		if (status === 'error') {
			this._notifyStatus({ status: 'error', reason: reason || 'Unknown error' })
		} else {
			this._notifyStatus({ status: status as 'online' | 'offline' })
		}
	}

	getSentMessages() {
		return [...this.sentMessages]
	}

	getLastSentMessage() {
		return this.sentMessages[this.sentMessages.length - 1]
	}

	clearSentMessages() {
		this.sentMessages = []
	}

	private _notifyStatus(event: TLSocketStatusChangeEvent) {
		this.statusListeners.forEach((listener) => listener(event))
	}
}

function makePage(name = 'Test Page', index = 'a1') {
	return PageRecordType.create({
		id: PageRecordType.createId(),
		name,
		index: index as any,
	})
}

function makePeerPresence() {
	return InstancePresenceRecordType.create({
		id: InstancePresenceRecordType.createId('peer'),
		userId: 'user:peer' as any,
		userName: 'Peer',
		currentPageId: 'page:main' as any,
	})
}

describe('TLSyncClient', () => {
	let store: Store<TestRecord, any>
	let socket: MockSocket
	let presence: Atom<TestRecord | null>
	let presenceMode: Atom<TLPresenceMode>
	let onLoad: (client: TLSyncClient<TestRecord, Store<TestRecord, any>>) => void
	let onSyncError: (reason: string) => void
	let onCustomMessageReceived: (data: any) => void
	let onAfterConnect: (
		client: TLSyncClient<TestRecord, Store<TestRecord, any>>,
		details: { isReadonly: boolean }
	) => void
	let client: TLSyncClient<TestRecord, Store<TestRecord, any>>

	beforeEach(() => {
		vi.useFakeTimers()

		// Create fresh store for each test
		store = new Store<TestRecord, any>({
			schema,
			props: {
				defaultName: 'test',
				assets: {
					upload: async () => ({ src: 'mock://test' }),
					resolve: (asset: any) => asset.src || 'mock://resolved',
					remove: async () => {},
				},
				onMount: () => {},
			},
		})

		// Add basic document and page records so the tldraw schema's integrity checker
		// has nothing to create on its own
		store.put([
			DocumentRecordType.create({
				id: TLDOCUMENT_ID,
				gridSize: 10,
			}),
			PageRecordType.create({
				id: PageRecordType.createId('page'),
				name: 'Page 1',
				index: 'a1' as any,
			}),
		])

		socket = new MockSocket() as MockSocket & TLPersistentClientSocket<TestRecord>
		presence = atom<TestRecord | null>('presence', null)
		presenceMode = atom<TLPresenceMode>('presenceMode', 'full')

		onLoad = vi.fn()
		onSyncError = vi.fn()
		onCustomMessageReceived = vi.fn()
		onAfterConnect = vi.fn()

		// Start socket as online by default
		socket.connectionStatus = 'online'
	})

	afterEach(() => {
		client?.close()
		client = undefined as any
		vi.useRealTimers()
		vi.clearAllMocks()
	})

	/**
	 * A server diff that mirrors the store's current document records. Using this as the default
	 * connect diff means a wipe_all hydration round-trips to no change, keeping the tldraw schema's
	 * integrity checker quiet (it would otherwise recreate the document/page records as new local
	 * changes).
	 */
	function documentScopeDiff(): NetworkDiff<TestRecord> {
		const diff: NetworkDiff<TestRecord> = {}
		for (const [id, record] of Object.entries(store.serialize('document'))) {
			diff[id] = [RecordOpType.Put, record as TestRecord]
		}
		return diff
	}

	function createConnectMessage(
		overrides: Partial<Extract<TLSocketServerSentEvent<TestRecord>, { type: 'connect' }>> = {}
	): Extract<TLSocketServerSentEvent<TestRecord>, { type: 'connect' }> {
		return {
			type: 'connect',
			connectRequestId: client.latestConnectRequestId!,
			hydrationType: 'wipe_all',
			protocolVersion,
			schema: schema.serialize(),
			isReadonly: false,
			serverClock: 1,
			diff: documentScopeDiff(),
			...overrides,
		}
	}

	function createClient(
		overrides: Partial<{
			store: Store<TestRecord, any>
			socket: TLPersistentClientSocket<
				TLSocketClientSentEvent<TestRecord>,
				TLSocketServerSentEvent<TestRecord>
			>
			presence: Atom<TestRecord | null>
			presenceMode?: Atom<TLPresenceMode>
			onLoad(self: TLSyncClient<TestRecord, Store<TestRecord, any>>): void
			onSyncError(reason: string): void
			onCustomMessageReceived?(data: any): void
			onAfterConnect?(
				self: TLSyncClient<TestRecord, Store<TestRecord, any>>,
				details: { isReadonly: boolean }
			): void
			didCancel?(): boolean
		}> = {}
	): TLSyncClient<TestRecord, Store<TestRecord, any>> {
		return new TLSyncClient<TestRecord, Store<TestRecord, any>>({
			store,
			socket,
			presence,
			presenceMode,
			onLoad,
			onSyncError,
			onCustomMessageReceived,
			onAfterConnect,
			...overrides,
		})
	}

	/** Create a client, complete the connect handshake, and clear the sent messages. */
	function connectClient(
		overrides: Partial<Extract<TLSocketServerSentEvent<TestRecord>, { type: 'connect' }>> = {}
	) {
		client = createClient()
		socket.mockServerMessage(createConnectMessage(overrides))
		socket.clearSentMessages()
	}

	function getSentPushes() {
		return socket.getSentMessages().filter((m): m is TLPushRequest<TestRecord> => m.type === 'push')
	}

	function connectWithPageValidator(validator: StoreValidator<TLPage>) {
		store = new Store<TestRecord, any>({
			props: store.props,
			schema: StoreSchema.create<TestRecord>({
				...schema.types,
				page: createRecordType<TLPage>('page', { scope: 'document', validator }),
			}),
		})
		connectClient({ schema: store.schema.serialize() })
	}

	function discardPushes(pushes: TLPushRequest<TestRecord>[]) {
		socket.mockServerMessage({
			type: 'data',
			data: pushes.map(({ clientClock }) => ({
				type: 'push_result',
				action: 'discard',
				clientClock,
				serverClock: 3,
			})),
		})
		vi.advanceTimersByTime(100)
	}

	describe('19. connection lifecycle (CL)', () => {
		it('[CL1] sends a connect message immediately when the socket is already online at construction', () => {
			client = createClient()
			expect(socket.getSentMessages()).toHaveLength(1)
			expect(socket.getLastSentMessage().type).toBe('connect')
		})

		it('[CL1] sends the connect message when the socket first reports online', () => {
			socket.connectionStatus = 'offline'
			client = createClient()
			expect(socket.getSentMessages()).toHaveLength(0)

			socket.mockConnectionStatus('online')
			expect(socket.getSentMessages()).toHaveLength(1)
			expect(socket.getLastSentMessage().type).toBe('connect')
		})

		it('[CL2] the initial handshake carries the current request ID, schema, protocol version 8 and lastServerClock -1', () => {
			client = createClient()
			const msg = socket.getLastSentMessage() as TLConnectRequest
			expect(msg.type).toBe('connect')
			expect(msg.connectRequestId).toBe(client.latestConnectRequestId)
			expect(msg.schema).toEqual(schema.serialize())
			expect(msg.protocolVersion).toBe(8)
			expect(msg.protocolVersion).toBe(getTlsyncProtocolVersion())
			expect(msg.lastServerClock).toBe(-1)
		})

		it('[CL2] generates a new unique connectRequestId for each connection attempt', () => {
			client = createClient()
			const first = (socket.getLastSentMessage() as TLConnectRequest).connectRequestId

			socket.mockConnectionStatus('offline')
			socket.mockConnectionStatus('online')

			const second = (socket.getLastSentMessage() as TLConnectRequest).connectRequestId
			expect(second).toBeDefined()
			expect(second).not.toBe(first)
			expect(second).toBe(client.latestConnectRequestId)
		})

		it('[CL3] a pong before connect fires onLoad exactly once', () => {
			client = createClient()
			expect(onLoad).not.toHaveBeenCalled()

			// even a pong counts as the first server message
			socket.mockServerMessage({ type: 'pong' })
			expect(onLoad).toHaveBeenCalledTimes(1)
			expect(onLoad).toHaveBeenCalledWith(client)

			// it only fires once
			socket.mockServerMessage(createConnectMessage())
			expect(onLoad).toHaveBeenCalledTimes(1)
		})

		it('[CL4] ignores a connect response with a stale connectRequestId', () => {
			client = createClient()

			socket.mockServerMessage(createConnectMessage({ connectRequestId: 'stale-request-id' }))
			expect(client.isConnectedToRoom).toBe(false)
			expect(onAfterConnect).not.toHaveBeenCalled()

			// the matching response still works afterwards
			socket.mockServerMessage(createConnectMessage())
			expect(client.isConnectedToRoom).toBe(true)
			expect(onAfterConnect).toHaveBeenCalledTimes(1)
		})

		it('[CL5][CP3] wipe_presence reconnect keeps confirmed documents and re-pushes speculative changes', () => {
			connectClient()

			// a server-confirmed document record
			const serverPage = makePage('Server Page', 'a2')
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'patch',
						serverClock: 2,
						diff: { [serverPage.id]: [RecordOpType.Put, serverPage] },
					},
				],
			})
			vi.advanceTimersByTime(100)

			// speculative change made while offline
			socket.mockConnectionStatus('offline')
			const localPage = makePage('Offline Page')
			store.put([localPage])
			vi.advanceTimersByTime(100)

			socket.mockConnectionStatus('online')
			socket.clearSentMessages()
			socket.mockServerMessage(
				createConnectMessage({ hydrationType: 'wipe_presence', serverClock: 2, diff: {} })
			)
			vi.advanceTimersByTime(100)

			// confirmed server data is kept (not wiped, unlike wipe_all)
			expect(store.get(serverPage.id)).toEqual(serverPage)
			// the speculative change is re-applied on top
			expect(store.get(localPage.id)?.name).toBe('Offline Page')
			// and pushed as a new push request
			const pushWithPage = getSentPushes().find((msg) => msg.diff?.[localPage.id])
			expect(pushWithPage).toBeDefined()
			expect(pushWithPage!.diff![localPage.id][0]).toBe(RecordOpType.Put)
		})

		it('[CL5] a reconnect flushes pending store history first, so a change queued behind the frame throttle is neither lost nor resurrected', () => {
			connectClient()

			socket.mockConnectionStatus('offline')
			const localPage = makePage('Offline Page')
			store.put([localPage]) // reaches speculativeChanges

			// In the browser the store delivers history on the next animation frame, so the client's
			// view of speculative changes can lag the store. Hold the next flush back the same way.
			const flushHistory = store._flushHistory
			store._flushHistory = () => {}
			store.remove([localPage.id]) // ...so this delete is still queued when we reconnect
			store._flushHistory = flushHistory

			socket.mockConnectionStatus('online')
			socket.mockServerMessage(
				createConnectMessage({ hydrationType: 'wipe_presence', serverClock: 2, diff: {} })
			)
			vi.advanceTimersByTime(100)

			// the user deleted the page: it must not come back, and must not be pushed as a put
			expect(store.get(localPage.id)).toBeUndefined()
			expect(
				getSentPushes().some((msg) => msg.diff?.[localPage.id]?.[0] === RecordOpType.Put)
			).toBe(false)
		})

		it('[CL5] a store listener that throws during the reconnect flush does not stall the connect', () => {
			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
			try {
				client = createClient()
				let listenerThrown = false
				store.listen(() => {
					if (listenerThrown) return
					listenerThrown = true
					throw new Error('listener error')
				})

				// queue a local change behind the frame throttle so the connect flush delivers it
				const flushHistory = store._flushHistory
				store._flushHistory = () => {}
				const localPage = makePage('Local Page', 'a5')
				store.put([localPage])
				store._flushHistory = flushHistory

				const serverDiff = documentScopeDiff()
				delete serverDiff[localPage.id] // the server never saw it
				expect(listenerThrown).toBe(false)
				socket.mockServerMessage(createConnectMessage({ diff: serverDiff }))
				expect(listenerThrown).toBe(true)
				vi.advanceTimersByTime(100)

				expect(client.isConnectedToRoom).toBe(true)
				expect(onLoad).toHaveBeenCalled()
				expect(store.get(localPage.id)).toEqual(localPage)
				expect(
					getSentPushes().some((msg) => msg.diff?.[localPage.id]?.[0] === RecordOpType.Put)
				).toBe(true)
			} finally {
				consoleSpy.mockRestore()
			}
		})

		it('[CL6] wipe_all reconnect wipes document records before applying the server diff', () => {
			client = createClient()

			const serverDoc = DocumentRecordType.create({ id: TLDOCUMENT_ID, gridSize: 20 })
			const serverPage = makePage('Server Page')
			socket.mockServerMessage(
				createConnectMessage({
					diff: {
						[TLDOCUMENT_ID]: [RecordOpType.Put, serverDoc],
						[serverPage.id]: [RecordOpType.Put, serverPage],
					},
				})
			)
			// the wipe_all hydration replaced the local document state with the server's
			expect((store.get(TLDOCUMENT_ID) as any)?.gridSize).toBe(20)

			// another server-confirmed page arrives
			const extraPage = makePage('Extra Page', 'a2')
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'patch',
						serverClock: 2,
						diff: { [extraPage.id]: [RecordOpType.Put, extraPage] },
					},
				],
			})
			vi.advanceTimersByTime(100)
			expect(store.has(extraPage.id)).toBe(true)

			socket.mockConnectionStatus('offline')
			socket.mockConnectionStatus('online')
			socket.clearSentMessages()

			// the server's wipe_all diff no longer contains the extra page
			socket.mockServerMessage(
				createConnectMessage({
					hydrationType: 'wipe_all',
					serverClock: 3,
					diff: {
						[TLDOCUMENT_ID]: [RecordOpType.Put, serverDoc],
						[serverPage.id]: [RecordOpType.Put, serverPage],
					},
				})
			)
			vi.advanceTimersByTime(100)

			expect(store.has(extraPage.id)).toBe(false)
			expect(store.get(TLDOCUMENT_ID)).toEqual(serverDoc)
			expect(store.get(serverPage.id)).toEqual(serverPage)
		})

		it('[CL6][CP3] re-applies offline changes after a wipe_all reconnect and pushes them to the server', () => {
			client = createClient()
			socket.mockServerMessage(createConnectMessage())
			socket.clearSentMessages()

			// make a change while offline - this is a truly speculative change
			socket.mockConnectionStatus('offline')
			socket.clearSentMessages()

			const pageId = PageRecordType.createId()
			store.put([PageRecordType.create({ id: pageId, name: 'Offline Page', index: 'a1' as any })])
			vi.advanceTimersByTime(100)

			// page exists locally, no messages sent (offline)
			expect(store.has(pageId)).toBe(true)
			expect(socket.getSentMessages()).toHaveLength(0)

			// come back online
			socket.mockConnectionStatus('online')
			const connectMsg = socket.getSentMessages().find((m) => m.type === 'connect')
			expect(connectMsg).toBeDefined()
			socket.clearSentMessages()

			// server responds with wipe_all (simulating fresh sync)
			socket.mockServerMessage(
				createConnectMessage({
					connectRequestId: (connectMsg as TLConnectRequest).connectRequestId,
					hydrationType: 'wipe_all',
					diff: {}, // server has no pages
				})
			)
			vi.advanceTimersByTime(100)

			// the page should still exist locally
			expect(store.has(pageId)).toBe(true)
			expect(store.get(pageId)?.name).toBe('Offline Page')

			// the speculative change should have been pushed to the server
			const pushWithPage = getSentPushes().find((msg) => msg.diff?.[pageId])
			expect(pushWithPage).toBeDefined()
			expect(pushWithPage!.diff![pageId][0]).toBe(RecordOpType.Put)
			expect((pushWithPage!.diff![pageId][1] as any).name).toBe('Offline Page')
		})

		it('[CL7] calls onAfterConnect with the isReadonly flag from the connect message', () => {
			client = createClient()
			socket.mockServerMessage(createConnectMessage({ isReadonly: false }))
			expect(client.isConnectedToRoom).toBe(true)
			// objectAccess defaults to 'write' when the server doesn't send it
			expect(onAfterConnect).toHaveBeenCalledWith(client, {
				isReadonly: false,
				objectAccess: 'write',
			})

			// reconnect as readonly
			socket.mockConnectionStatus('offline')
			socket.mockConnectionStatus('online')
			socket.mockServerMessage(createConnectMessage({ isReadonly: true }))
			expect(onAfterConnect).toHaveBeenLastCalledWith(client, {
				isReadonly: true,
				objectAccess: 'write',
			})
		})

		it('[CL7] pushes the current presence state after connecting', () => {
			client = createClient()
			const presenceRecord = {
				id: 'presence:user1' as any,
				typeName: 'instance_presence',
				cursor: { x: 100, y: 200 },
			} as TestRecord
			presence.set(presenceRecord)
			socket.clearSentMessages()

			socket.mockServerMessage(createConnectMessage())

			const pushWithPresence = getSentPushes().find((msg) => msg.presence)
			expect(pushWithPresence).toBeDefined()
			expect(pushWithPresence!.presence).toEqual([RecordOpType.Put, presenceRecord])
		})

		it('[CL7] sends document changes made while connecting no later than presence', () => {
			const newPage = PageRecordType.create({
				id: PageRecordType.createId('made_on_connect'),
				name: 'Made on connect',
				index: 'a2' as any,
			})
			client = createClient({ onAfterConnect: () => store.put([newPage]) })
			presence.set({ id: 'presence:user1', typeName: 'instance_presence' } as any)
			socket.clearSentMessages()

			socket.mockServerMessage(createConnectMessage())

			const pushes = getSentPushes()
			const withPage = pushes.findIndex((push) => push.diff && newPage.id in push.diff)
			const withPresence = pushes.findIndex((push) => push.presence)
			expect(withPage).toBeGreaterThanOrEqual(0)
			expect(withPresence).toBeGreaterThanOrEqual(withPage)
		})

		it('[CL8] removes presence records from the store when the socket goes offline', () => {
			connectClient()

			const peerPresence = makePeerPresence()
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'patch',
						serverClock: 2,
						diff: { [peerPresence.id]: [RecordOpType.Put, peerPresence] },
					},
				],
			})
			vi.advanceTimersByTime(100)
			expect(store.has(peerPresence.id)).toBe(true)

			socket.mockConnectionStatus('offline')
			expect(client.isConnectedToRoom).toBe(false)
			expect(store.has(peerPresence.id)).toBe(false)
		})

		it('[CL8] drops pending pushes when going offline and re-pushes the speculative diff after reconnect', () => {
			connectClient()

			// an in-flight (pending, unacknowledged) push
			const page = makePage()
			store.put([page])
			vi.advanceTimersByTime(100)
			expect(getSentPushes()).toHaveLength(1)

			socket.mockConnectionStatus('offline')
			socket.mockConnectionStatus('online')
			socket.clearSentMessages()

			const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
			try {
				socket.mockServerMessage(
					createConnectMessage({ hydrationType: 'wipe_presence', serverClock: 2, diff: {} })
				)
				vi.advanceTimersByTime(100)

				const pushes = getSentPushes()
				expect(pushes).toHaveLength(1)
				expect(pushes[0].diff).toEqual({ [page.id]: [RecordOpType.Put, page] })
				socket.mockServerMessage({
					type: 'data',
					data: [
						{
							type: 'push_result',
							action: 'commit',
							clientClock: pushes[0].clientClock,
							serverClock: 3,
						},
					],
				})
				vi.advanceTimersByTime(100)
				expect(errorSpy).not.toHaveBeenCalled()
				expect(client.isConnectedToRoom).toBe(true)
				expect(store.get(page.id)).toEqual(page)
				expect(getSentPushes()).toHaveLength(1)
			} finally {
				errorSpy.mockRestore()
			}
		})

		it.each([
			{ append: '', roomName: 'peer', expected: 'peer' },
			{ append: '!', roomName: 'limited', expected: 'limited!' },
			{ append: '!', roomName: 'peer', expected: 'peer' },
		])(
			'[CL15] rebases "$append" after a validated edit onto "$roomName"',
			({ append, roomName, expected }) => {
				connectWithPageValidator({
					validate(record) {
						const page = record as TLPage
						return page.meta.limit && page.name === 'mine' ? { ...page, name: 'limited' } : page
					},
				})
				const page = makePage('original')
				store.mergeRemoteChanges(() => store.put([page]))
				store.put([{ ...page, name: 'mine' }])
				vi.advanceTimersByTime(100)
				const { clientClock } = getSentPushes()[0]
				socket.mockServerMessage({
					type: 'patch',
					serverClock: 2,
					diff: { [page.id]: ['patch', { meta: ['put', { limit: true }] }] },
				})
				vi.advanceTimersByTime(100)
				expect(store.get(page.id)?.name).toBe('limited')
				store.put([
					{ ...store.get(page.id)!, name: 'limited' + append, index: 'a2' as TLPage['index'] },
				])
				vi.advanceTimersByTime(100)
				socket.mockConnectionStatus('offline')
				socket.mockConnectionStatus('online')
				socket.mockServerMessage(
					createConnectMessage({
						serverClock: 4,
						hydrationType: 'wipe_presence',
						lastProcessedClientClock: clientClock,
						diff: { [page.id]: ['put', { ...page, name: roomName, meta: { limit: true } }] },
					})
				)
				vi.advanceTimersByTime(100)
				expect(store.get(page.id)).toMatchObject({ name: expected, index: 'a2' })
			}
		)

		it.each([0, -1, 1])(
			'[CL6][CL15] skips a missing create on a full reload only if its push was processed (clock %i)',
			(lastProcessedClientClock) => {
				connectClient()
				const confirmed = documentScopeDiff()
				const page = makePage()
				store.put([page])
				vi.advanceTimersByTime(100)
				expect(getSentPushes()[0].clientClock).toBe(0)
				socket.mockConnectionStatus('offline')
				socket.mockConnectionStatus('online')
				socket.clearSentMessages()
				socket.mockServerMessage(
					createConnectMessage({
						diff: confirmed,
						hydrationType: 'wipe_all',
						lastProcessedClientClock,
					})
				)
				vi.advanceTimersByTime(100)
				expect(store.has(page.id)).toBe(lastProcessedClientClock !== 0)
				expect(getSentPushes()).toHaveLength(lastProcessedClientClock === 0 ? 0 : 1)
			}
		)

		describe('lost push replies', () => {
			let server: TestServer<TLRecord>
			let pair: TestSocketPair<TLRecord>

			beforeEach(() => {
				server = new TestServer<TLRecord>(schema, {
					documentClock: 0,
					schema: schema.serialize(),
					documents: Object.values(store.serialize('document')).map((state) => ({
						state,
						lastChangedClock: 0,
					})),
				})
				pair = new TestSocketPair('author', server)
				client = createClient({ socket: pair.clientSocket })
				pair.connect()
				pair.flushClientSentEvents()
				pair.flushServerSentEvents()
			})

			afterEach(() => server.room.close())

			function send(page: TLPage) {
				store.put([page])
				vi.advanceTimersByTime(100)
				pair.flushClientSentEvents()
			}

			function reconnect() {
				pair.connect()
				pair.flushClientSentEvents()
				pair.flushServerSentEvents()
				vi.advanceTimersByTime(100)
			}

			it('[CL15][HS8] keeps the peer edit, outstanding push and offline edit after two lost replies', () => {
				const page = makePage('initial')
				send(page)
				send({ ...page, name: 'sent' })
				store.put([{ ...page, name: 'sent', meta: { pending: true } }])
				vi.advanceTimersByTime(100)
				expect(pair.clientSentEventQueue[0]).toMatchObject({ type: 'push', clientClock: 2 })
				pair.disconnect()
				server.storage.transaction((txn) => txn.set(page.id, { ...page, name: 'peer' }))
				store.put([{ ...store.get(page.id)!, meta: { pending: true, offline: true } }])

				// The room handles the first reconnect, but that reply is lost too.
				pair.connect()
				pair.flushClientSentEvents()
				pair.disconnect()
				vi.advanceTimersByTime(60_000)
				expect(server.room.sessions.size).toBe(0)
				reconnect()

				const expected = { ...page, name: 'peer', meta: { pending: true, offline: true } }
				expect(store.get(page.id)).toEqual(expected)
				pair.flushClientSentEvents()
				expect(server.storage.transaction((txn) => txn.get(page.id)).result).toEqual(expected)
			})

			it('[CL15] keeps a peer deletion after a lost create reply', () => {
				const page = makePage()
				send(page)
				pair.disconnect()
				server.storage.transaction((txn) => txn.delete(page.id))
				reconnect()
				expect(store.has(page.id)).toBe(false)
				expect(pair.clientSentEventQueue).toEqual([])
			})

			it('[CL15] sends an offline delete even when it canceled a pending create locally', () => {
				const page = makePage()
				send(page)
				pair.disconnect()
				store.remove([page.id])
				reconnect()
				expect(store.has(page.id)).toBe(false)
				expect(pair.clientSentEventQueue[0]).toMatchObject({ diff: { [page.id]: ['remove'] } })
			})

			it('[CL15] sends an offline undo of a processed edit', () => {
				const page = store.get(PageRecordType.createId('page'))!
				send({ ...page, name: 'renamed' })
				pair.disconnect()
				store.put([page])
				reconnect()
				expect(store.get(page.id)).toEqual(page)
				pair.flushClientSentEvents()
				expect(server.storage.transaction((txn) => txn.get(page.id)).result).toEqual(page)
			})
		})

		it('[CL8] fires onSyncError and closes permanently when the socket reports an error', () => {
			client = createClient()
			expect((globalThis as any).tlsync).toBe(client)

			socket.mockConnectionStatus('error', 'Connection failed')

			expect(onSyncError).toHaveBeenCalledWith('Connection failed')
			// the client closed itself
			expect((globalThis as any).tlsync).toBeUndefined()
			socket.clearSentMessages()
			socket.mockConnectionStatus('online')
			vi.advanceTimersByTime(30_000)
			expect(socket.getSentMessages()).toEqual([])
		})

		it('[CL8] handles rapid connection status changes ending in an error', () => {
			connectClient()
			socket.mockConnectionStatus('offline')
			socket.mockConnectionStatus('online')
			socket.mockConnectionStatus('error', 'Test error')
			expect(onSyncError).toHaveBeenCalledWith('Test error')
		})

		it('[CL9] sends a ping every 5 seconds while connected', () => {
			client = createClient()
			socket.clearSentMessages()

			// no pings before the room connection is established
			vi.advanceTimersByTime(5000)
			expect(socket.getSentMessages()).toHaveLength(0)

			socket.mockServerMessage(createConnectMessage())
			socket.clearSentMessages()

			vi.advanceTimersByTime(5000)
			expect(socket.getSentMessages().filter((m) => m.type === 'ping')).toHaveLength(1)

			// keep the connection healthy and observe the next ping
			socket.mockServerMessage({ type: 'pong' })
			vi.advanceTimersByTime(5000)
			expect(socket.getSentMessages().filter((m) => m.type === 'ping')).toHaveLength(2)
		})

		it('[CL9][CL14] resets when pings keep being sent but nothing comes back (half-open socket)', () => {
			const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
			client = createClient()
			socket.mockServerMessage(createConnectMessage())

			// pings at 5s/10s go unanswered but the sends still "succeed"
			vi.advanceTimersByTime(10_000)
			// health tick at 10s: the oldest unanswered ping (t=5s) is only 5s old — not yet overdue
			expect(client.isConnectedToRoom).toBe(true)

			vi.advanceTimersByTime(10_000)
			// health tick at 20s: the t=5s ping is 15s old, past PONG_TIMEOUT — evidence of a dead socket
			expect(client.isConnectedToRoom).toBe(false)
			expect(consoleSpy).toHaveBeenCalledWith(
				expect.stringContaining("Haven't heard from the server"),
				expect.objectContaining({ pingOutstandingMs: expect.any(Number) })
			)
			consoleSpy.mockRestore()
		})

		it('[CL14] a pong landing in the same millisecond as the ping still counts as an answer', () => {
			const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
			client = createClient()
			socket.mockServerMessage(createConnectMessage())

			// three ping/pong rounds where the pong arrives in the same ms as the ping send
			for (let i = 0; i < 3; i++) {
				vi.advanceTimersByTime(5000)
				socket.mockServerMessage({ type: 'pong' })
			}
			expect(client.isConnectedToRoom).toBe(true)

			// then the socket dies: the t=20s ping goes unanswered and must still convict.
			// Guards the >= in the marker-advance rule: with > the same-ms pongs above would
			// freeze the marker and the dead socket would never reset.
			vi.advanceTimersByTime(25_000)
			expect(client.isConnectedToRoom).toBe(false)
			consoleSpy.mockRestore()
		})

		it('[CL14] the unanswered-ping marker clears on connection reset', () => {
			const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
			client = createClient()
			socket.mockServerMessage(createConnectMessage())

			// drive a reset via a dead socket
			vi.advanceTimersByTime(20_000)
			expect(client.isConnectedToRoom).toBe(false)
			expect((client as any).firstUnansweredPingAt).toBeNull()
			consoleSpy.mockRestore()
		})

		it('[CL10] a pong refreshes the server interaction timestamp and defers the health reset', () => {
			const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
			client = createClient()
			socket.mockServerMessage(createConnectMessage())

			vi.advanceTimersByTime(6000)
			socket.mockServerMessage({ type: 'pong' })

			// at t=10s the health check passes because the pong was only 4s ago
			vi.advanceTimersByTime(4000)
			expect(client.isConnectedToRoom).toBe(true)

			// at t=15s the oldest unanswered ping (t=10s) is 5s old — not yet overdue
			vi.advanceTimersByTime(5000)
			expect(client.isConnectedToRoom).toBe(true)

			// at t=20s it is exactly PONG_TIMEOUT old — reset
			vi.advanceTimersByTime(5000)
			expect(client.isConnectedToRoom).toBe(false)

			consoleSpy.mockRestore()
		})

		it('[CL9] does not reset a healthy connection when timers wake infrequently (hidden-tab throttling)', () => {
			const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
			client = createClient()
			socket.mockServerMessage(createConnectMessage())

			// Chrome batches a hidden tab's timers to ~1/min wakes: the clock jumps, then the
			// delayed ping + health ticks fire together, and the pong arrives right after.
			for (let i = 0; i < 3; i++) {
				vi.setSystemTime(Date.now() + 60_000)
				vi.advanceTimersByTime(10_000)
				expect(client.isConnectedToRoom).toBe(true)
				socket.mockServerMessage({ type: 'pong' })
			}

			expect(consoleSpy).not.toHaveBeenCalled()
			consoleSpy.mockRestore()
		})

		it('[CL11] closes instead of processing the next event when didCancel returns true', () => {
			let cancelled = false
			client = createClient({ didCancel: () => cancelled })
			socket.mockServerMessage(createConnectMessage())
			expect((globalThis as any).tlsync).toBe(client)

			cancelled = true
			socket.mockServerMessage({ type: 'custom', data: { text: 'ignored' } })
			expect(onCustomMessageReceived).not.toHaveBeenCalled()

			// the client closed itself instead of processing the event
			expect((globalThis as any).tlsync).toBeUndefined()
		})

		it('[CL12] construction installs window.tlsync and close removes it', () => {
			client = createClient()
			expect((globalThis as any).tlsync).toBe(client)
			client.close()
			expect((globalThis as any).tlsync).toBeUndefined()
		})

		it('[CL12] close disposes store listeners and timers', () => {
			connectClient()
			client.close()

			// no pushes for store changes, and no pings, after close
			expect(() => {
				store.put([makePage()])
				vi.advanceTimersByTime(20000)
			}).not.toThrow()
			expect(socket.getSentMessages()).toHaveLength(0)
		})

		it('[CL13] logs incompatibility_error messages without closing or raising a sync error', () => {
			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
			connectClient()

			socket.mockServerMessage({ type: 'incompatibility_error', reason: 'clientTooOld' })

			expect(consoleSpy).toHaveBeenCalledWith(
				expect.stringContaining('incompatibility error is legacy')
			)
			expect(onSyncError).not.toHaveBeenCalled()
			expect(client.isConnectedToRoom).toBe(true)

			consoleSpy.mockRestore()
		})
	})

	describe('20. pushing changes (CP)', () => {
		it('[CP1] pushes user changes to document-scope records', () => {
			connectClient()

			const page = makePage()
			store.put([page])
			vi.advanceTimersByTime(100)

			const pushes = getSentPushes()
			expect(pushes).toHaveLength(1)
			expect(pushes[0].diff).toEqual({ [page.id]: [RecordOpType.Put, page] })
		})

		it('[CP1] does not push changes made with a remote source', () => {
			connectClient()

			const page = makePage()
			store.mergeRemoteChanges(() => {
				store.put([page])
			})
			vi.advanceTimersByTime(100)

			expect(store.has(page.id)).toBe(true)
			expect(socket.getSentMessages()).toHaveLength(0)
		})

		it('[CP1] does not push changes to non-document-scope records', () => {
			connectClient()

			// camera records are session-scoped
			store.put([CameraRecordType.create({ id: CameraRecordType.createId() })])
			vi.advanceTimersByTime(100)

			expect(socket.getSentMessages()).toHaveLength(0)
		})

		it('[CP4] increments the client clock by exactly one per sent push', () => {
			connectClient()

			store.put([makePage('One', 'a1')])
			vi.advanceTimersByTime(100)
			store.put([makePage('Two', 'a2')])
			vi.advanceTimersByTime(100)
			store.put([makePage('Three', 'a3')])
			vi.advanceTimersByTime(100)

			const pushes = getSentPushes()
			expect(pushes.map((p) => p.clientClock)).toEqual([0, 1, 2])
		})

		it('[CP5] sends the first presence as a put and subsequent presence as patches', () => {
			connectClient()
			const presenceRecord = {
				id: 'presence:user1' as any,
				typeName: 'instance_presence',
				cursor: { x: 100, y: 200 },
				userName: 'Test User',
			} as TestRecord

			presence.set(presenceRecord)
			vi.advanceTimersByTime(100)

			const firstPush = getSentPushes().find((msg) => msg.presence)
			expect(firstPush).toBeDefined()
			expect(firstPush!.presence).toEqual([RecordOpType.Put, presenceRecord])
			socket.clearSentMessages()

			const updatedPresence = { ...presenceRecord, cursor: { x: 150, y: 250 } } as TestRecord
			presence.set(updatedPresence)
			vi.advanceTimersByTime(100)

			const secondPush = getSentPushes().find((msg) => msg.presence)
			expect(secondPush).toBeDefined()
			// the patch is a diff against the last pushed state
			expect(secondPush!.presence![0]).toBe(RecordOpType.Patch)
			expect(secondPush!.presence![1]).toEqual({ cursor: [ValueOpType.Put, { x: 150, y: 250 }] })
		})

		it('[CP5] sends nothing when the presence state is unchanged', () => {
			connectClient()
			const presenceRecord = {
				id: 'presence:user1' as any,
				typeName: 'instance_presence',
				cursor: { x: 100, y: 200 },
			} as TestRecord

			presence.set(presenceRecord)
			vi.advanceTimersByTime(100)
			expect(getSentPushes()).toHaveLength(1)
			socket.clearSentMessages()

			// a deep-equal copy produces no diff and therefore no push
			presence.set({ ...presenceRecord, cursor: { x: 100, y: 200 } } as any)
			vi.advanceTimersByTime(100)
			expect(socket.getSentMessages()).toHaveLength(0)
		})

		it('[CP5] re-puts presence in full after a reconnect', () => {
			connectClient()
			const presenceRecord = {
				id: 'presence:user1' as any,
				typeName: 'instance_presence',
				cursor: { x: 1, y: 1 },
			} as TestRecord

			presence.set(presenceRecord)
			vi.advanceTimersByTime(100)
			const updatedPresence = { ...presenceRecord, cursor: { x: 2, y: 2 } } as TestRecord
			presence.set(updatedPresence)
			vi.advanceTimersByTime(100)
			// sanity: we are in patch mode by now
			expect(getSentPushes().at(-1)!.presence![0]).toBe(RecordOpType.Patch)

			socket.mockConnectionStatus('offline')
			socket.mockConnectionStatus('online')
			socket.clearSentMessages()
			socket.mockServerMessage(
				createConnectMessage({ hydrationType: 'wipe_presence', serverClock: 2, diff: {} })
			)
			vi.advanceTimersByTime(100)

			const pushWithPresence = getSentPushes().find((msg) => msg.presence)
			expect(pushWithPresence).toBeDefined()
			expect(pushWithPresence!.presence).toEqual([RecordOpType.Put, updatedPresence])
		})

		it('[CP6] does not push presence in solo mode', () => {
			presenceMode.set('solo')
			connectClient()

			presence.set({
				id: 'presence:user1' as any,
				typeName: 'instance_presence',
				cursor: { x: 100, y: 200 },
			} as TestRecord)
			vi.advanceTimersByTime(2000)

			expect(getSentPushes().filter((msg) => msg.presence)).toHaveLength(0)
		})

		it('[CP6] still pushes document changes in solo mode', () => {
			presenceMode.set('solo')
			connectClient()

			const page = makePage('Solo Page')
			store.put([page])
			vi.advanceTimersByTime(2000)

			expect(getSentPushes().map((msg) => msg.diff)).toEqual([
				{ [page.id]: [RecordOpType.Put, page] },
			])
		})

		it('[CP7] stops sending pushes when the store reports possible corruption', () => {
			connectClient()
			vi.spyOn(store, 'isPossiblyCorrupted').mockReturnValue(true)

			store.put([makePage()])
			vi.advanceTimersByTime(100)

			expect(socket.getSentMessages()).toHaveLength(0)
		})

		describe('push coalescing (multiple push() calls become a single network message)', () => {
			/**
			 * These tests verify that multiple store changes (each triggering push())
			 * get coalesced into a single TLPushRequest when the throttle fires.
			 *
			 * We enable RAF mode so the throttle actually delays execution,
			 * allowing changes to accumulate before sending.
			 */

			let rafCallbacks: Array<FrameRequestCallback>
			let rafId: number
			let startTime = 0

			function flushOneRaf() {
				if (rafCallbacks.length > 0) {
					const callbacks = rafCallbacks.splice(0, rafCallbacks.length)
					const now = performance.now()
					for (const callback of callbacks) {
						callback(now)
					}
				}
			}

			function flushThrottle() {
				// FpsScheduler needs: advance time + flush RAF (potentially twice for tick + flush)
				// Also need to clear any stale callbacks and keep flushing until stable
				for (let i = 0; i < 10 && rafCallbacks.length > 0; i++) {
					vi.advanceTimersByTime(100)
					flushOneRaf()
				}
			}

			function rebaseBeforeSend(rebased: () => boolean) {
				for (let i = 0; i < 10 && !rebased(); i++) {
					vi.advanceTimersByTime(100)
					flushOneRaf()
				}
				expect(rebased()).toBe(true)
				expect(getSentPushes()).toHaveLength(0)
			}

			beforeEach(() => {
				// The store's shared frame scheduler remembers the previous flush time.
				vi.setSystemTime(startTime)

				// Force RAF behavior so throttle actually delays
				// @ts-expect-error - testing flag
				globalThis.__FORCE_RAF_IN_TESTS__ = true

				rafCallbacks = []
				rafId = 0

				vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
					const id = ++rafId
					rafCallbacks.push(callback)
					return id
				})

				vi.stubGlobal('cancelAnimationFrame', (_id: number) => {})

				// Create client with RAF mode enabled
				client = createClient()
				socket.mockServerMessage(createConnectMessage())

				// Flush initial setup and clear
				flushThrottle()
				socket.clearSentMessages()
			})

			afterEach(() => {
				// A frame left queued keeps the store's shared scheduler waiting forever.
				flushThrottle()
				// @ts-expect-error - testing flag
				delete globalThis.__FORCE_RAF_IN_TESTS__
				vi.unstubAllGlobals()
				startTime = Date.now()
			})

			it.each(['offline', 'failed ping', 'unanswered ping'])(
				'[CL8][CR2] processes a buffered commit before reconnecting with a queued edit (%s)',
				(reason) => {
					const page = makePage('local')
					store.put([page])
					flushThrottle()
					socket.mockServerMessage({
						type: 'push_result',
						action: 'commit',
						clientClock: getSentPushes()[0].clientClock,
						serverClock: 2,
					})
					store.put([{ ...page, meta: { queued: true } }])
					if (reason === 'offline') {
						socket.mockConnectionStatus('offline')
						socket.mockConnectionStatus('online')
					} else {
						const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
						if (reason === 'failed ping') {
							vi.spyOn(socket, 'sendMessage').mockImplementationOnce(() => {
								throw new Error('socket closed')
							})
						}
						vi.advanceTimersByTime(reason === 'failed ping' ? 5001 : 20_001)
						warning.mockRestore()
					}
					expect(socket.getLastSentMessage()).toMatchObject({ type: 'connect', lastServerClock: 2 })
					socket.mockServerMessage(
						createConnectMessage({
							serverClock: 3,
							hydrationType: 'wipe_presence',
							diff: { [page.id]: [RecordOpType.Put, { ...page, name: 'peer' }] },
						})
					)
					flushThrottle()
					expect(store.get(page.id)).toMatchObject({ name: 'peer', meta: { queued: true } })
					expect(getSentPushes()).toHaveLength(2)
					expect(getSentPushes()[1].diff?.[page.id]).toEqual([
						RecordOpType.Patch,
						{ meta: [ValueOpType.Patch, { queued: [ValueOpType.Put, true] }] },
					])
				}
			)

			it('[CR2] keeps a queued edit when the previous push commits before it is sent', () => {
				const page = store.get(PageRecordType.createId('page'))!
				store.put([{ ...page, name: 'confirmed' }])
				flushThrottle()
				socket.mockServerMessage({
					type: 'push_result',
					action: 'commit',
					serverClock: 2,
					clientClock: getSentPushes()[0].clientClock,
				})
				store.put([{ ...page, name: 'queued' }])
				const queued = store.get(page.id)
				flushThrottle()
				expect(store.get(page.id)).toBe(queued)
				const pushes = getSentPushes()
				expect(pushes).toHaveLength(2)
				socket.mockServerMessage({
					type: 'push_result',
					action: 'discard',
					serverClock: 2,
					clientClock: pushes[1].clientClock,
				})
				flushThrottle()
				expect(store.get(page.id)?.name).toBe('confirmed')
			})

			it('[CR2] preserves delete order if a queued edit removes and recreates a pending page', () => {
				const a = makePage('a', 'a2')
				const b = makePage('b', 'a3')
				store.put([a, b])
				flushThrottle()
				store.remove([a.id])
				store._flushHistory()
				store.put([{ ...a, name: 'new a' }])
				store._flushHistory()
				socket.mockServerMessage({ type: 'patch', serverClock: 2, diff: {} })
				flushThrottle()
				const removed: string[] = []
				store.sideEffects.registerAfterDeleteHandler('page', (page) => removed.push(page.id))
				socket.mockServerMessage({
					type: 'push_result',
					action: 'discard',
					clientClock: getSentPushes()[0].clientClock,
					serverClock: 2,
				})
				flushThrottle()
				expect(removed).toEqual([a.id, b.id])
			})

			it.each([
				{ canceled: true, rename: true },
				{ canceled: false, rename: true },
				{ canceled: false, rename: false },
			])(
				"[CR8] bases a later page edit on the peer's rename (canceled=$canceled, rename=$rename)",
				({ canceled, rename }) => {
					const page = store.get(PageRecordType.createId('page'))!
					socket.mockServerMessage({
						type: 'patch',
						serverClock: 2,
						diff: { [page.id]: [RecordOpType.Patch, { name: [ValueOpType.Put, 'peer'] }] },
					})
					store.put([{ ...page, meta: { local: true } }])
					if (canceled) store.put([{ ...page }])
					rebaseBeforeSend(() => store.get(page.id)?.name === 'peer')
					const next = { ...store.get(page.id)!, index: 'a2' as TLPage['index'] }
					if (rename) next.name = page.name
					store.put([next])
					store._flushHistory()
					flushThrottle()
					const [push] = getSentPushes()
					expect(push.diff![page.id]).toEqual([
						RecordOpType.Patch,
						{
							...(canceled
								? {}
								: { meta: [ValueOpType.Patch, { local: [ValueOpType.Put, true] }] }),
							...(rename ? { name: [ValueOpType.Put, page.name] } : {}),
							index: [ValueOpType.Put, 'a2'],
						},
					])
					socket.mockServerMessage({
						type: 'push_result',
						serverClock: 3,
						clientClock: push.clientClock,
						action: 'commit',
					})
					flushThrottle()
					expect(store.get(page.id)).toEqual(next)
				}
			)

			it('[CR8] keeps the queued append and its original offset without another local edit', () => {
				const page = store.get(PageRecordType.createId('page'))!
				socket.mockServerMessage({
					type: 'patch',
					serverClock: 2,
					diff: { [page.id]: ['patch', { name: ['put', 'peer'] }] },
				})
				store.put([{ ...page, name: page.name + '!' }])
				flushThrottle()
				expect(store.get(page.id)?.name).toBe('peer')
				expect(getSentPushes()[0].diff?.[page.id]).toEqual([
					'patch',
					{ name: ['append', '!', page.name.length] },
				])
			})

			it('[CL15][CR8] keeps an append when a handler corrected an earlier queued edit', () => {
				const page = store.get(PageRecordType.createId('page'))!
				store.sideEffects.registerBeforeChangeHandler('page', (_, next) =>
					next.meta.limit && next.name === 'mine' ? { ...next, name: 'limited' } : next
				)
				socket.mockServerMessage({
					type: 'patch',
					serverClock: 2,
					diff: { [page.id]: ['patch', { meta: ['put', { limit: true }] }] },
				})
				store.put([{ ...page, name: 'mine' }])
				rebaseBeforeSend(() => store.get(page.id)?.name === 'limited')
				const limited = store.get(page.id)!
				flushThrottle()
				const [push] = getSentPushes()
				expect(push.diff?.[page.id]).toEqual(['patch', { name: ['put', 'mine'] }])
				store.put([{ ...limited, name: 'limited!' }])
				flushThrottle()
				socket.mockConnectionStatus('offline')
				socket.mockConnectionStatus('online')
				socket.mockServerMessage(
					createConnectMessage({
						serverClock: 3,
						hydrationType: 'wipe_presence',
						lastProcessedClientClock: push.clientClock,
						diff: { [page.id]: ['put', limited] },
					})
				)
				flushThrottle()
				expect(store.get(page.id)?.name).toBe('limited!')
			})

			it('[CR8] sends a put if the author recreates a page a peer deleted', () => {
				const page = makePage('original', 'a2')
				store.mergeRemoteChanges(() => store.put([page]))
				flushThrottle()
				socket.mockServerMessage({
					type: 'patch',
					serverClock: 2,
					diff: { [page.id]: ['remove'] },
				})
				store.put([{ ...page, name: 'queued' }])
				rebaseBeforeSend(() => !store.has(page.id))
				store.put([page])
				store._flushHistory()
				flushThrottle()
				expect(getSentPushes()[0].diff?.[page.id]).toEqual(['put', page])
			})

			it('[CR8] compares a recreated page with the peer edit that preceded the queued delete', () => {
				const page = makePage('original', 'a2')
				store.mergeRemoteChanges(() => store.put([page]))
				flushThrottle()
				const seen: TLPage[] = []
				store.sideEffects.registerBeforeDeleteHandler('page', (removed) => {
					seen.push(removed)
				})
				socket.mockServerMessage({
					type: 'patch',
					serverClock: 2,
					diff: { [page.id]: ['patch', { meta: ['put', { tags: [2] }] }] },
				})
				store.remove([page.id])
				rebaseBeforeSend(() => seen.length === 2)
				expect(seen.at(-1)?.meta).toEqual({ tags: [2] })
				store.put([{ ...page, name: 'new' }])
				store._flushHistory()
				flushThrottle()
				expect(getSentPushes()[0].diff?.[page.id]).toEqual([
					'patch',
					{ name: ['put', 'new'], meta: ['patch', { tags: ['delete'] }] },
				])
			})

			it('[CR8] patches the existing page if both peers created it and the author edits it again', () => {
				const page = makePage('mine', 'a2')
				const peer = { ...page, name: 'peer' }
				let sawPeer = false
				store.sideEffects.registerBeforeCreateHandler('page', (next) => {
					if (next.name === peer.name) sawPeer = true
					return next
				})
				socket.mockServerMessage({
					type: 'patch',
					serverClock: 2,
					diff: { [page.id]: ['put', peer] },
				})
				store.put([page])
				rebaseBeforeSend(() => sawPeer)
				store.put([{ ...page, name: 'new' }])
				store._flushHistory()
				flushThrottle()
				expect(getSentPushes()[0].diff?.[page.id]).toEqual(['patch', { name: ['put', 'new'] }])
			})

			it('[CP6] delays successive pushes in solo mode and restores fast delivery in full mode', () => {
				for (const mode of ['full', 'solo', 'full'] as const) {
					presenceMode.set(mode)
					// The first frame after switching modes can send immediately.
					store.put([makePage()])
					flushThrottle()
					expect(getSentPushes()).toHaveLength(1)
					socket.clearSentMessages()

					const page = makePage()
					store.put([page])
					// One frame delivers the store history, the next can deliver the network push.
					for (let i = 0; i < 3; i++) {
						vi.advanceTimersByTime(16)
						flushOneRaf()
					}
					if (mode === 'solo') {
						vi.advanceTimersByTime(750)
						flushOneRaf()
						expect(getSentPushes()).toEqual([])
						vi.advanceTimersByTime(202)
						flushOneRaf()
					}
					expect(getSentPushes().map((msg) => msg.diff)).toEqual([
						{ [page.id]: [RecordOpType.Put, page] },
					])
					socket.clearSentMessages()
				}
			})

			it('[CP2] coalesces 5 store.put() calls into 1 push request', () => {
				expect(client.isConnectedToRoom).toBe(true)

				// Make 5 separate store changes synchronously
				const pageIds: string[] = []
				for (let i = 0; i < 5; i++) {
					const pageId = PageRecordType.createId()
					pageIds.push(pageId)
					store.put([
						PageRecordType.create({
							id: pageId,
							name: `Page ${i}`,
							index: `a${i}` as any,
						}),
					])
				}

				// Before throttle fires: no messages should be sent yet
				expect(socket.getSentMessages()).toHaveLength(0)

				// Flush the throttle
				flushThrottle()

				// Should have sent exactly ONE push request containing all 5 pages
				const messages = getSentPushes()
				expect(messages).toHaveLength(1)
				expect(messages[0].type).toBe('push')

				// The single message should contain all 5 page IDs
				const diff = messages[0].diff || {}
				expect(Object.keys(diff)).toHaveLength(5)
				for (const pageId of pageIds) {
					expect(diff[pageId]).toBeDefined()
				}
			})

			it('[CP2] coalesces create + multiple updates into 1 push with the final state', () => {
				expect(client.isConnectedToRoom).toBe(true)

				const pageId = PageRecordType.createId()

				// Create and update the same record multiple times synchronously
				store.put([
					PageRecordType.create({
						id: pageId,
						name: 'Version 1',
						index: 'a1' as any,
					}),
				])
				store.update(pageId, (p) => ({ ...p, name: 'Version 2' }))
				store.update(pageId, (p) => ({ ...p, name: 'Version 3' }))
				store.update(pageId, (p) => ({ ...p, name: 'Final Version' }))

				// Before throttle fires: no messages
				expect(socket.getSentMessages()).toHaveLength(0)

				// Flush the throttle
				flushThrottle()

				// Should have exactly ONE push request
				const messages = getSentPushes()
				expect(messages).toHaveLength(1)

				// The diff should have the final state
				const diff = messages[0].diff!
				expect(diff[pageId]).toBeDefined()
				expect(diff[pageId][0]).toBe(RecordOpType.Put)
				expect((diff[pageId][1] as any).name).toBe('Final Version')
			})

			it('[CP2] coalesces create + delete into no push at all (changes cancel out)', () => {
				const pageId = PageRecordType.createId()

				// Create then immediately delete
				store.put([
					PageRecordType.create({
						id: pageId,
						name: 'Ephemeral',
						index: 'a1' as any,
					}),
				])
				store.remove([pageId])

				// Before throttle fires: no messages
				expect(socket.getSentMessages()).toHaveLength(0)

				// Flush the throttle
				flushThrottle()

				// add + remove = no-op, so nothing is sent
				expect(socket.getSentMessages()).toHaveLength(0)
			})

			it('[CP2][CP5] coalesces multiple presence updates into 1 push with the final presence (first is put)', () => {
				// Multiple presence updates synchronously - first presence ever sent
				presence.set({
					id: 'presence:u1' as any,
					typeName: 'instance_presence',
					cursor: { x: 0, y: 0 },
				} as any)
				presence.set({
					id: 'presence:u1' as any,
					typeName: 'instance_presence',
					cursor: { x: 50, y: 50 },
				} as any)
				presence.set({
					id: 'presence:u1' as any,
					typeName: 'instance_presence',
					cursor: { x: 100, y: 100 },
				} as any)

				// Before throttle fires: no messages
				expect(socket.getSentMessages()).toHaveLength(0)

				// Flush the throttle
				flushThrottle()

				// Should have exactly ONE push with final presence
				const messages = getSentPushes()
				expect(messages).toHaveLength(1)
				expect(messages[0].presence).toBeDefined()
				// First presence is always a Put (full record)
				expect(messages[0].presence![0]).toBe(RecordOpType.Put)
				expect((messages[0].presence![1] as any).cursor).toEqual({ x: 100, y: 100 })
			})

			it('[CP2][CP5] sends subsequent presence updates as patch after the initial put', () => {
				// Send initial presence
				presence.set({
					id: 'presence:u1' as any,
					typeName: 'instance_presence',
					cursor: { x: 0, y: 0 },
				} as any)
				flushThrottle()

				// Verify first presence was a Put
				const firstMessages = getSentPushes()
				expect(firstMessages).toHaveLength(1)
				expect(firstMessages[0].presence![0]).toBe(RecordOpType.Put)

				socket.clearSentMessages()

				// Now send multiple presence updates
				presence.set({
					id: 'presence:u1' as any,
					typeName: 'instance_presence',
					cursor: { x: 50, y: 50 },
				} as any)
				presence.set({
					id: 'presence:u1' as any,
					typeName: 'instance_presence',
					cursor: { x: 100, y: 100 },
				} as any)

				// Before throttle fires: no messages
				expect(socket.getSentMessages()).toHaveLength(0)

				// Flush the throttle
				flushThrottle()

				// Should have exactly ONE push with final presence as a Patch
				const messages = getSentPushes()
				expect(messages).toHaveLength(1)
				expect(messages[0].presence).toEqual([
					RecordOpType.Patch,
					{ cursor: [ValueOpType.Put, { x: 100, y: 100 }] },
				])
			})

			it('[CP2][CP5] coalesces a page and presence into one push', () => {
				const page = makePage()
				const nextPresence = {
					...makePeerPresence(),
					cursor: { x: 42, y: 42, type: 'default' as const, rotation: 0 },
				}
				store.put([page])
				presence.set(nextPresence)
				expect(socket.getSentMessages()).toEqual([])
				flushThrottle()
				const messages = getSentPushes()
				expect(messages).toHaveLength(1)
				expect(messages[0].diff).toEqual({ [page.id]: [RecordOpType.Put, page] })
				expect(messages[0].presence).toEqual([RecordOpType.Put, nextPresence])
			})
		})

		describe('presence mode integration with a real server', () => {
			interface IntegrationUser extends BaseRecord<'user', RecordId<IntegrationUser>> {
				name: string
				age: number
			}

			interface IntegrationPresence extends BaseRecord<'presence', RecordId<IntegrationPresence>> {
				name: string
				age: number
			}

			const IntegrationPresenceType = createRecordType<IntegrationPresence>('presence', {
				scope: 'presence',
				validator: { validate: (value) => value as IntegrationPresence },
			})

			const IntegrationUserType = createRecordType<IntegrationUser>('user', {
				scope: 'document',
				validator: { validate: (value) => value as IntegrationUser },
			})

			type R = IntegrationUser | IntegrationPresence

			const integrationSchema = StoreSchema.create<R>({
				user: IntegrationUserType,
				presence: IntegrationPresenceType,
			})

			const disposables: Array<() => void> = []

			afterEach(() => {
				for (const dispose of disposables) {
					dispose()
				}
				disposables.length = 0
			})

			class TestInstance {
				server: TestServer<R>
				socketPair: TestSocketPair<R>
				client: TLSyncClient<R>

				hasLoaded = false

				constructor(
					presenceSignal: Signal<IntegrationPresence | null>,
					presenceMode?: 'solo' | 'full'
				) {
					this.server = new TestServer(integrationSchema)
					this.socketPair = new TestSocketPair('test_presence_mode', this.server)
					this.socketPair.connect()

					this.client = new TLSyncClient<R>({
						store: new Store({ schema: integrationSchema, props: {} }),
						socket: this.socketPair.clientSocket,
						onLoad: () => {
							this.hasLoaded = true
						},
						onSyncError: vi.fn((reason) => {
							throw new Error('onSyncError: ' + reason)
						}),
						presence: presenceSignal,
						presenceMode: presenceMode ? computed('', () => presenceMode) : undefined,
					})

					disposables.push(() => {
						this.client.close()
					})
				}

				flush() {
					this.server.flushDebouncingMessages()

					while (this.socketPair.getNeedsFlushing()) {
						this.socketPair.flushClientSentEvents()
						this.socketPair.flushServerSentEvents()
					}
				}
			}

			it('[CP5] presence updates reach the server presence store when mode is full', () => {
				const presence = IntegrationPresenceType.create({ name: 'bob', age: 10 })
				const presenceSignal = atom('', presence)

				const t = new TestInstance(presenceSignal, 'full')
				t.socketPair.connect()
				t.flush()

				const session = t.server.room.sessions.values().next().value
				expect(session).toBeDefined()
				expect(session?.presenceId).toBeDefined()
				expect(t.server.room.presenceStore.get(session!.presenceId!)).toMatchObject({
					name: 'bob',
					age: 10,
				})

				presenceSignal.set(IntegrationPresenceType.create({ name: 'bob', age: 11 }))
				t.flush()
				expect(t.server.room.presenceStore.get(session!.presenceId!)).toMatchObject({
					name: 'bob',
					age: 11,
				})

				presenceSignal.set(IntegrationPresenceType.create({ name: 'bob', age: 12 }))
				t.flush()
				expect(t.server.room.presenceStore.get(session!.presenceId!)).toMatchObject({
					name: 'bob',
					age: 12,
				})
			})

			it('[CP6] presence is only pushed once on connect when mode is solo', () => {
				const presence = IntegrationPresenceType.create({ name: 'bob', age: 10 })
				const presenceSignal = atom('', presence)

				const t = new TestInstance(presenceSignal, 'solo')
				const send = vi.spyOn(t.socketPair.clientSocket, 'sendMessage')
				t.flush()
				const session = t.server.room.sessions.get(t.socketPair.id)!
				expect(session.presenceId).toBeDefined()
				function expectInitialPresence() {
					expect(
						send.mock.calls.filter(([msg]) => msg.type === 'push' && msg.presence)
					).toHaveLength(1)
					expect(t.server.room.presenceStore.get(session.presenceId!)).toEqual({
						...presence,
						id: session.presenceId,
					})
				}
				expectInitialPresence()
				for (const age of [11, 12]) {
					presenceSignal.set({ ...presence, age })
					vi.advanceTimersByTime(1000)
					t.flush()
					expectInitialPresence()
				}
			})
		})

		describe('flushing when the page is hidden or closed', () => {
			// Under NODE_ENV=test every throttle runs synchronously, which would hide the bug. Force
			// the real frame-based schedulers and queue frames by hand: leaving the queue alone is a
			// tab the browser has stopped giving frames to.
			let frames: Array<() => void>
			let visibility: DocumentVisibilityState

			beforeEach(() => {
				frames = []
				visibility = 'visible'
				;(globalThis as any).__FORCE_RAF_IN_TESTS__ = true
				vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb))
				vi.stubGlobal('cancelAnimationFrame', () => {})
				vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
			})

			afterEach(() => {
				// The store's scheduler is shared across the module: a frame left queued keeps it
				// waiting forever and breaks every later test.
				runFrames()
				delete (globalThis as any).__FORCE_RAF_IN_TESTS__
				vi.unstubAllGlobals()
				vi.restoreAllMocks()
			})

			function runFrames() {
				while (frames.length) {
					vi.advanceTimersByTime(50)
					frames.shift()!()
				}
			}

			function connectWithFrames() {
				connectClient()
				runFrames()
				socket.clearSentMessages()
			}

			function setVisibility(next: DocumentVisibilityState) {
				visibility = next
				document.dispatchEvent(new Event('visibilitychange'))
			}

			it('[CP8] holds changes while no frames arrive', () => {
				connectWithFrames()

				store.put([makePage()])
				vi.advanceTimersByTime(10_000)

				expect(getSentPushes()).toHaveLength(0)
			})

			it('[CP8] sends unsent changes on pagehide', () => {
				connectWithFrames()

				const page = makePage()
				store.put([page])
				window.dispatchEvent(new Event('pagehide'))

				expect(getSentPushes().map((p) => p.diff)).toEqual([
					{ [page.id]: [RecordOpType.Put, page] },
				])
			})

			it('[CP8] sends unsent changes in solo mode without waiting a second', () => {
				presenceMode.set('solo')
				connectWithFrames()
				store.put([makePage('One', 'a1')])
				runFrames()
				socket.clearSentMessages()

				const page = makePage('Two', 'a2')
				store.put([page])
				window.dispatchEvent(new Event('pagehide'))

				expect(getSentPushes().map((p) => p.diff)).toEqual([
					{ [page.id]: [RecordOpType.Put, page] },
				])
			})

			it('[CP8] sends unsent changes when the document becomes hidden', () => {
				connectWithFrames()

				const page = makePage()
				store.put([page])
				setVisibility('hidden')

				expect(getSentPushes().map((p) => p.diff)).toEqual([
					{ [page.id]: [RecordOpType.Put, page] },
				])
			})

			it('[CP8] stops listening once closed', () => {
				connectWithFrames()
				client.close()
				// Watch the flush itself: after close the store listener is gone, so a leaked
				// listener would still send nothing and a push count couldn't catch it.
				const flushHistory = vi.spyOn(store, '_flushHistory')

				window.dispatchEvent(new Event('pagehide'))
				setVisibility('hidden')

				expect(flushHistory).not.toHaveBeenCalled()
			})

			it('[CP9] sends unsent changes when closed', () => {
				connectWithFrames()

				const page = makePage()
				store.put([page])
				client.close()

				expect(getSentPushes().map((p) => p.diff)).toEqual([
					{ [page.id]: [RecordOpType.Put, page] },
				])
			})

			it('[CP9] sends unsent changes when didCancel is already true at close', () => {
				// useSync sets didCancel before it calls close()
				let cancelled = false
				client = createClient({ didCancel: () => cancelled })
				socket.mockServerMessage(createConnectMessage())
				runFrames()
				socket.clearSentMessages()

				const page = makePage()
				store.put([page])
				cancelled = true
				client.close()

				expect(getSentPushes().map((p) => p.diff)).toEqual([
					{ [page.id]: [RecordOpType.Put, page] },
				])
			})

			it('[CP9] sends nothing when the socket was closed first', () => {
				connectWithFrames()
				store.put([makePage()])
				// ClientWebSocketAdapter.close() goes offline without a status event, so the client
				// still believes it's connected.
				socket.connectionStatus = 'offline'
				const send = vi.spyOn(socket, 'sendMessage')

				expect(() => client.close()).not.toThrow()
				expect(send).not.toHaveBeenCalled()
				expect((window as any).tlsync).toBeUndefined()
			})

			it('[CP9] still tears down when sending fails', () => {
				connectWithFrames()
				store.put([makePage()])
				vi.spyOn(socket, 'sendMessage').mockImplementation(() => {
					throw new Error('send failed')
				})
				const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
				const removeListener = vi.spyOn(window, 'removeEventListener')

				expect(() => client.close()).not.toThrow()
				expect(warn).toHaveBeenCalled()
				expect(removeListener).toHaveBeenCalledWith('pagehide', expect.any(Function))
				expect((window as any).tlsync).toBeUndefined()
			})
		})
	})

	describe('21. receiving and rebasing (CR)', () => {
		it('[CR1] drops data events that arrive before the room connection is established', () => {
			client = createClient()

			const page = makePage('Early Page')
			socket.mockServerMessage({
				type: 'data',
				data: [{ type: 'patch', serverClock: 5, diff: { [page.id]: [RecordOpType.Put, page] } }],
			})
			vi.advanceTimersByTime(100)
			expect(store.has(page.id)).toBe(false)

			// the event was dropped entirely, not buffered until the connect succeeds
			socket.mockServerMessage(createConnectMessage())
			vi.advanceTimersByTime(100)
			expect(client.isConnectedToRoom).toBe(true)
			expect(store.has(page.id)).toBe(false)
		})

		it('[CR1] processes legacy top-level patch events like buffered data events', () => {
			connectClient()

			const page = makePage('Legacy Page')
			socket.mockServerMessage({
				type: 'patch',
				serverClock: 2,
				diff: { [page.id]: [RecordOpType.Put, page] },
			})
			vi.advanceTimersByTime(100)

			expect(store.get(page.id)).toEqual(page)
		})

		it('[CR2] preserves local speculative changes when the server patches other records', () => {
			connectClient()

			// make a local change
			const pageId = PageRecordType.createId()
			store.put([PageRecordType.create({ id: pageId, name: 'Local Page', index: 'a1' as any })])
			vi.advanceTimersByTime(100)

			// receive a server patch for a different record
			const serverPageId = PageRecordType.createId()
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'patch',
						serverClock: 2,
						diff: {
							[serverPageId]: [
								RecordOpType.Put,
								PageRecordType.create({
									id: serverPageId,
									name: 'Server Page',
									index: 'a2' as any,
								}),
							],
						},
					},
				],
			})
			vi.advanceTimersByTime(100)

			// both local and server pages should coexist
			expect(store.get(pageId)?.name).toBe('Local Page')
			expect(store.get(serverPageId)?.name).toBe('Server Page')
		})

		it('[CR2] does not generate new push requests for changes applied during a rebase', () => {
			connectClient()

			const serverPage = makePage('Server Page')
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'patch',
						serverClock: 2,
						diff: { [serverPage.id]: [RecordOpType.Put, serverPage] },
					},
				],
			})
			vi.advanceTimersByTime(100)

			expect(store.has(serverPage.id)).toBe(true)
			expect(getSentPushes()).toHaveLength(0)
		})

		it('[CR3] a commit push_result confirms the pending push without changing the store', () => {
			connectClient()

			const page = makePage('Local Page')
			store.put([page])
			vi.advanceTimersByTime(100)
			const push = getSentPushes()[0]
			expect(push).toBeDefined()

			socket.mockServerMessage({
				type: 'data',
				data: [
					{ type: 'push_result', clientClock: push.clientClock, serverClock: 2, action: 'commit' },
				],
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)?.name).toBe('Local Page')

			// the change is now confirmed: a reconnect neither reverts nor re-pushes it
			socket.mockConnectionStatus('offline')
			socket.mockConnectionStatus('online')
			socket.clearSentMessages()
			socket.mockServerMessage(
				createConnectMessage({ hydrationType: 'wipe_presence', serverClock: 2, diff: {} })
			)
			vi.advanceTimersByTime(100)

			expect(store.get(page.id)?.name).toBe('Local Page')
			expect(getSentPushes()).toHaveLength(0)
		})

		it.each([0, 16])(
			'[CR2] preserves the first query result after concurrent creates with %i existing pages',
			(count) => {
				connectWithPageValidator({ validate: (record) => PageRecordType.validate(record) })
				store.mergeRemoteChanges(() => store.put(Array.from({ length: count }, () => makePage())))
				// These IDs share a hash, so their insertion order matters even in a large store.
				const local = { ...makePage('new'), id: PageRecordType.createId('Aa') }
				const remote = { ...makePage('new'), id: PageRecordType.createId('BB') }
				store.put([local])
				vi.advanceTimersByTime(100)
				socket.mockServerMessage({
					type: 'patch',
					diff: { [remote.id]: [RecordOpType.Put, remote] },
					serverClock: 2,
				})
				vi.advanceTimersByTime(100)
				const matches = () => ({ name: { eq: 'new' } })
				expect(store.query.record('page', matches).get()).toEqual(remote)
				expect(store.query.records('page', matches).get()).toEqual([remote, local])
			}
		)

		it.each([1, 2])(
			'[CR2] preserves the original metadata key order when confirming a local edit (a = %i)',
			(a) => {
				connectWithPageValidator({ validate: (record) => PageRecordType.validate(record) })
				const page = { ...makePage(), meta: { b: 0, a: 1 } }
				store.mergeRemoteChanges(() => store.put([page]))
				store.put([{ ...page, name: 'next', meta: { a, b: 0 } }])
				vi.advanceTimersByTime(100)
				socket.mockServerMessage({
					type: 'push_result',
					clientClock: getSentPushes()[0].clientClock,
					action: 'commit',
					serverClock: 2,
				})
				vi.advanceTimersByTime(100)
				const saved = store.get(page.id)!
				expect(Object.keys(saved.meta)).toEqual(['b', 'a'])
				expect(saved).toMatchObject({ name: 'next', meta: { a, b: 0 } })
			}
		)

		it('[CR2] reports a peer edit to remote listeners without reporting an unchanged commit', () => {
			connectClient()
			const id = PageRecordType.createId('page')
			const listener = vi.fn()
			const stop = store.listen(listener, { source: 'remote', scope: 'document' })
			store.put([{ ...store.get(id)!, name: 'mine' }])
			vi.advanceTimersByTime(100)
			const before = store.get(id)!
			socket.mockServerMessage({
				type: 'push_result',
				clientClock: getSentPushes()[0].clientClock,
				action: 'commit',
				serverClock: 2,
			})
			vi.advanceTimersByTime(100)
			expect(listener).not.toHaveBeenCalled()
			socket.mockServerMessage({
				type: 'patch',
				diff: { [id]: ['patch', { name: ['put', 'theirs'] }] },
				serverClock: 3,
			})
			vi.advanceTimersByTime(100)
			stop()
			expect(listener).toHaveBeenCalledOnce()
			expect(listener.mock.lastCall![0].changes.updated[id]).toEqual([
				before,
				{ ...before, name: 'theirs' },
			])
		})

		it('[CR2][CR3] staggered commits preserve record identity and advance the base for a discard', () => {
			connectClient()
			const page = store.get(PageRecordType.createId('page'))!
			const edit = (name: string) => {
				store.put([{ ...page, name }])
				vi.advanceTimersByTime(100)
				return getSentPushes().at(-1)!.clientClock
			}
			const confirm = (clientClock: number, action: 'commit' | 'discard') => {
				socket.mockServerMessage({
					type: 'push_result',
					clientClock,
					serverClock: clientClock + 2,
					action,
				})
				vi.advanceTimersByTime(100)
			}
			const first = edit('first')
			const second = edit('second')
			const third = edit('third')
			const optimistic = store.get(page.id)
			const pages = store.query.filterHistory('page')
			const version = pages.get()
			confirm(first, 'commit')
			confirm(second, 'commit')
			expect(store.get(page.id)).toBe(optimistic)
			expect(pages.get()).toBe(version)
			confirm(third, 'discard')
			expect(store.get(page.id)?.name).toBe('second')
			const last = edit('last')
			const final = store.get(page.id)
			confirm(last, 'commit')
			expect(store.get(page.id)).toBe(final)
		})

		it('[CR2] accepts peer presence between commits without replaying pending document edits', () => {
			connectClient()
			const peer = makePeerPresence()
			const page = store.get(PageRecordType.createId('page'))!
			store.put([{ ...page, name: 'first' }])
			vi.advanceTimersByTime(100)
			store.put([{ ...page, name: 'second' }])
			vi.advanceTimersByTime(100)
			const [first, second] = getSentPushes()
			const optimistic = store.get(page.id)
			socket.mockServerMessage({
				type: 'patch',
				serverClock: 2,
				diff: { [peer.id]: [RecordOpType.Put, peer] },
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)).toBe(optimistic)
			expect(store.get(peer.id)).toEqual(peer)

			socket.mockServerMessage({
				type: 'data',
				data: [
					{ type: 'push_result', clientClock: first.clientClock, serverClock: 3, action: 'commit' },
					{
						type: 'patch',
						serverClock: 3,
						diff: { [peer.id]: [RecordOpType.Patch, { userName: [ValueOpType.Put, 'Renamed'] }] },
					},
				],
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)).toBe(optimistic)
			expect(store.get(peer.id)?.userName).toBe('Renamed')
			socket.mockServerMessage({
				type: 'push_result',
				clientClock: second.clientClock,
				serverClock: 3,
				action: 'discard',
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)?.name).toBe('first')
			expect(store.get(peer.id)?.userName).toBe('Renamed')
			expect(getSentPushes()).toHaveLength(2)
		})

		it('[CR2] resumes selective replay when a backlog shrinks and preserves the base for discard', () => {
			connectClient()
			const page = makePage()
			for (let i = 0; i < 10; i++) {
				store.put([{ ...page, name: String(i) }])
				vi.advanceTimersByTime(100)
			}
			const pushes = getSentPushes()
			expect(pushes).toHaveLength(10)
			function confirm(from: number, to: number) {
				socket.mockServerMessage({
					type: 'data',
					data: pushes.slice(from, to).map(({ clientClock }) => ({
						type: 'push_result',
						action: 'commit',
						serverClock: clientClock + 2,
						clientClock,
					})),
				})
				vi.advanceTimersByTime(100)
			}
			confirm(0, 7)
			const rebased = store.get(page.id)
			expect(rebased?.name).toBe('9')
			confirm(7, 9)
			expect(store.get(page.id)).toBe(rebased)
			socket.mockServerMessage({
				type: 'push_result',
				action: 'discard',
				serverClock: 10,
				clientClock: pushes[9].clientClock,
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)?.name).toBe('8')
		})

		it('[CR2][CR3] only replays the page a peer edited and advances its base for a later discard', () => {
			const other = makePage('other', 'a2')
			store.put([other])
			connectClient()
			const peer = makePeerPresence()
			const page = store.get(PageRecordType.createId('page'))!
			for (const name of ['one', 'two', 'three']) {
				store.put([
					{ ...page, name },
					{ ...other, name },
				])
				vi.advanceTimersByTime(100)
			}
			const optimistic = store.get(other.id)
			const [first, second, third] = getSentPushes()
			socket.mockServerMessage({
				type: 'data',
				data: [
					{ type: 'push_result', clientClock: first.clientClock, serverClock: 2, action: 'commit' },
					{
						type: 'patch',
						serverClock: 3,
						diff: {
							[peer.id]: [RecordOpType.Put, peer],
							[page.id]: [RecordOpType.Patch, { meta: [ValueOpType.Put, { peer: true }] }],
						},
					},
				],
			})
			vi.advanceTimersByTime(100)
			expect(store.get(other.id)).toBe(optimistic)
			socket.mockServerMessage({
				type: 'push_result',
				clientClock: second.clientClock,
				serverClock: 4,
				action: 'commit',
			})
			vi.advanceTimersByTime(100)
			expect(store.get(other.id)).toBe(optimistic)
			socket.mockServerMessage({
				type: 'push_result',
				clientClock: third.clientClock,
				serverClock: 4,
				action: 'discard',
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)).toMatchObject({ name: 'two', meta: { peer: true } })
			expect(store.get(other.id)?.name).toBe('two')
			expect(store.get(peer.id)).toEqual(peer)
		})

		it('[CR2] keeps a peer edit when a local change to the same page was omitted from the push', () => {
			connectClient()
			const page = store.get(PageRecordType.createId('page'))!
			const other = makePage('other', 'a2')
			store.put([{ ...page, name: 'temporary' }, { ...page }, other])
			vi.advanceTimersByTime(100)
			const [push] = getSentPushes()
			expect(Object.keys(push.diff!)).toEqual([other.id])
			socket.mockServerMessage({
				type: 'patch',
				serverClock: 2,
				diff: { [page.id]: [RecordOpType.Patch, { name: [ValueOpType.Put, 'peer'] }] },
			})
			vi.advanceTimersByTime(100)
			socket.mockServerMessage({
				type: 'push_result',
				serverClock: 2,
				clientClock: push.clientClock,
				action: 'discard',
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)?.name).toBe('peer')
			expect(store.has(other.id)).toBe(false)
		})

		it('[CR2] keeps server order when two pending pushes cancel each other out', () => {
			connectClient()
			const page = makePage('local', 'a2')
			store.put([page])
			vi.advanceTimersByTime(100)
			store.remove([page.id])
			vi.advanceTimersByTime(100)
			const [add, remove] = getSentPushes()
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'patch',
						serverClock: 2,
						diff: { [page.id]: [RecordOpType.Put, { ...page, name: 'peer' }] },
					},
					{ type: 'push_result', serverClock: 3, clientClock: add.clientClock, action: 'commit' },
					{
						type: 'patch',
						serverClock: 4,
						diff: { [page.id]: [RecordOpType.Patch, { meta: [ValueOpType.Put, { peer: true }] }] },
					},
				],
			})
			vi.advanceTimersByTime(100)
			expect(store.has(page.id)).toBe(false)
			socket.mockServerMessage({
				type: 'push_result',
				serverClock: 4,
				clientClock: remove.clientClock,
				action: 'discard',
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)).toMatchObject({ name: 'local', meta: { peer: true } })
		})

		it('[CR3] a discard push_result drops the pending push and reverts the local change', () => {
			connectClient()

			const page = makePage('Discarded Page')
			store.put([page])
			vi.advanceTimersByTime(100)
			const push = getSentPushes()[0]
			expect(store.has(page.id)).toBe(true)

			socket.mockServerMessage({
				type: 'data',
				data: [
					{ type: 'push_result', clientClock: push.clientClock, serverClock: 2, action: 'discard' },
				],
			})
			vi.advanceTimersByTime(100)

			expect(store.has(page.id)).toBe(false)
		})

		it("[CR3] a rebaseWithDiff push_result applies the server's modified diff instead", () => {
			connectClient()

			const page = makePage('Local Name')
			store.put([page])
			vi.advanceTimersByTime(100)
			const push = getSentPushes()[0]

			const serverVersion = { ...page, name: 'Server Name' }
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'push_result',
						clientClock: push.clientClock,
						serverClock: 2,
						action: { rebaseWithDiff: { [page.id]: [RecordOpType.Put, serverVersion] } },
					},
				],
			})
			vi.advanceTimersByTime(100)

			expect(store.get(page.id)?.name).toBe('Server Name')
		})

		it('[CR4] resets the connection on a push_result with no pending pushes', () => {
			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
			connectClient()

			socket.mockServerMessage({
				type: 'data',
				data: [{ type: 'push_result', clientClock: 0, serverClock: 2, action: 'commit' }],
			})

			expect(consoleSpy).toHaveBeenCalled()
			expect(client.isConnectedToRoom).toBe(false)

			// the reset restarts the socket, leading to a fresh connect attempt
			vi.advanceTimersByTime(100)
			expect(socket.getSentMessages().some((m) => m.type === 'connect')).toBe(true)

			consoleSpy.mockRestore()
		})

		it('[CR4] resets the connection on a push_result with a mismatched clientClock', () => {
			const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
			connectClient()

			// create a pending push with clientClock 0
			store.put([makePage()])
			vi.advanceTimersByTime(100)
			expect(getSentPushes()).toHaveLength(1)

			socket.mockServerMessage({
				type: 'data',
				data: [{ type: 'push_result', clientClock: 999999, serverClock: 2, action: 'commit' }],
			})
			vi.advanceTimersByTime(100)

			expect(consoleSpy).toHaveBeenCalled()
			expect(client.isConnectedToRoom).toBe(false)

			consoleSpy.mockRestore()
		})

		it("[CR5][CL2] advances lastServerClock to the last buffered event's serverClock and reuses it on reconnect", () => {
			connectClient({ serverClock: 1 })

			socket.mockServerMessage({
				type: 'data',
				data: [
					{ type: 'patch', serverClock: 7, diff: {} },
					{ type: 'patch', serverClock: 12, diff: {} },
				],
			})
			vi.advanceTimersByTime(100)

			socket.mockConnectionStatus('offline')
			socket.mockConnectionStatus('online')

			const connectMsg = socket
				.getSentMessages()
				.find((m): m is TLConnectRequest => m.type === 'connect')
			expect(connectMsg).toBeDefined()
			expect(connectMsg!.lastServerClock).toBe(12)
		})

		it('[CR6] a put equal to the stored record does not notify store listeners', () => {
			connectClient()

			const page = makePage('Server Page')
			socket.mockServerMessage({
				type: 'data',
				data: [{ type: 'patch', serverClock: 2, diff: { [page.id]: [RecordOpType.Put, page] } }],
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)).toEqual(page)

			const listener = vi.fn()
			const unsubscribe = store.listen(listener)

			// a deep-equal (but referentially distinct) put is a no-op
			const equalCopy = JSON.parse(JSON.stringify(page))
			socket.mockServerMessage({
				type: 'data',
				data: [
					{ type: 'patch', serverClock: 3, diff: { [page.id]: [RecordOpType.Put, equalCopy] } },
				],
			})
			vi.advanceTimersByTime(100)

			expect(listener).not.toHaveBeenCalled()
			expect(store.get(page.id)).toEqual(page)
			unsubscribe()
		})

		it('[CR2] lets a before-change handler for a peer edit read the confirmed value of another record', () => {
			connectClient()
			const pageId = PageRecordType.createId('page')
			const document = store.get(TLDOCUMENT_ID)!
			store.put([{ ...document, gridSize: 20 }])
			vi.advanceTimersByTime(100)
			store.sideEffects.registerBeforeChangeHandler('page', (_, next) => ({
				...next,
				meta: { gridSize: store.get(TLDOCUMENT_ID)!.gridSize },
			}))
			socket.mockServerMessage({
				type: 'patch',
				serverClock: 2,
				diff: { [pageId]: [RecordOpType.Patch, { name: [ValueOpType.Put, 'peer'] }] },
			})
			vi.advanceTimersByTime(100)
			expect(store.get(pageId)?.meta.gridSize).toBe(document.gridSize)
			expect(store.get(TLDOCUMENT_ID)?.gridSize).toBe(20)
		})

		it('[CR2] replays a pending edit when a handler is added and again after it is removed', () => {
			connectClient()
			const page = store.get(PageRecordType.createId('page'))!
			store.put([{ ...page, name: 'optimistic' }])
			vi.advanceTimersByTime(100)
			const [push] = getSentPushes()
			const stop = store.sideEffects.registerBeforeChangeHandler('page', (_, next) => ({
				...next,
				name: 'temporary',
			}))
			socket.mockServerMessage({ type: 'patch', serverClock: 2, diff: {} })
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)?.name).toBe('temporary')
			stop()
			socket.mockServerMessage({
				type: 'push_result',
				action: 'commit',
				serverClock: 3,
				clientClock: push.clientClock,
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)?.name).toBe('optimistic')
		})

		it('[CR2] preserves after-change order when a peer patches records in the opposite order', () => {
			connectClient()
			const a = makePage('a', 'a2')
			const b = makePage('b', 'a3')
			store.mergeRemoteChanges(() => store.put([a, b]))
			store.put([
				{ ...a, name: 'A' },
				{ ...b, name: 'B' },
			])
			vi.advanceTimersByTime(100)
			const seen: string[] = []
			store.sideEffects.registerAfterChangeHandler('page', (_, next) => seen.push(next.name))
			socket.mockServerMessage({
				type: 'patch',
				serverClock: 2,
				diff: {
					[b.id]: [RecordOpType.Patch, { meta: [ValueOpType.Put, { peer: true }] }],
					[a.id]: [RecordOpType.Patch, { meta: [ValueOpType.Put, { peer: true }] }],
				},
			})
			vi.advanceTimersByTime(100)
			expect(seen).toEqual(['A', 'B'])
			socket.mockServerMessage({
				type: 'patch',
				serverClock: 3,
				diff: { [a.id]: [RecordOpType.Patch, { meta: [ValueOpType.Put, {}] }] },
			})
			vi.advanceTimersByTime(100)
			socket.mockServerMessage({
				type: 'push_result',
				action: 'discard',
				serverClock: 3,
				clientClock: getSentPushes()[0].clientClock,
			})
			vi.advanceTimersByTime(100)
			expect(seen).toEqual(['A', 'B', 'A', 'a', 'b'])
		})

		it('[CR2] preserves callback order after a pending page is deleted and recreated', () => {
			connectClient()
			const a = makePage('a')
			const b = makePage('b')
			store.mergeRemoteChanges(() => store.put([b]))
			store.put([a])
			vi.advanceTimersByTime(100)
			store.remove([a.id])
			vi.advanceTimersByTime(100)
			store.put([{ ...a }])
			vi.advanceTimersByTime(100)
			socket.mockServerMessage({
				type: 'push_result',
				action: 'commit',
				clientClock: getSentPushes()[0].clientClock,
				serverClock: 2,
			})
			vi.advanceTimersByTime(100)
			socket.mockServerMessage({ type: 'patch', diff: {}, serverClock: 3 })
			vi.advanceTimersByTime(100)
			store.put([
				{ ...b, name: 'B' },
				{ ...a, name: 'A' },
			])
			vi.advanceTimersByTime(100)
			const seen: string[] = []
			store.sideEffects.registerAfterChangeHandler('page', (_, next) => seen.push(next.name))
			discardPushes(getSentPushes().slice(1))
			expect(seen).toEqual(['b', 'a'])
		})

		it('[CR2] preserves callback order when validation cancels the first edit to a record', () => {
			connectWithPageValidator({
				validate: (record) => PageRecordType.validate(record),
				validateUsingKnownGoodVersion: (prev, record) => {
					const page = record as TLPage
					return PageRecordType.validate(
						page.meta.lockName ? { ...page, name: prev.name } : page,
						prev
					)
				},
			})
			const a = makePage('a')
			const b = makePage('b')
			store.mergeRemoteChanges(() => store.put([a, b]))
			store.put([
				{ ...a, name: 'A' },
				{ ...b, name: 'B' },
			])
			vi.advanceTimersByTime(100)
			store.put([{ ...store.get(a.id)!, index: 'a2' as TLPage['index'] }])
			vi.advanceTimersByTime(100)
			socket.mockServerMessage({
				type: 'patch',
				diff: { [a.id]: [RecordOpType.Patch, { meta: [ValueOpType.Put, { lockName: true }] }] },
				serverClock: 2,
			})
			vi.advanceTimersByTime(100)
			expect(store.get(a.id)).toMatchObject({ name: 'a', index: 'a2' })
			const seen: string[] = []
			store.sideEffects.registerAfterChangeHandler('page', (_, next) => seen.push(next.name))
			discardPushes(getSentPushes())
			expect(seen).toEqual(['b', 'a'])
		})

		it('[CR6] gives a before-change handler the incoming record for an equal remote put', () => {
			connectClient()
			const page = makePage('Stored')
			const incoming = JSON.parse(JSON.stringify(page))
			store.mergeRemoteChanges(() => store.put([page]))
			const seen: string[] = []
			store.sideEffects.registerBeforeChangeHandler('page', (prev, next, source) => {
				seen.push(source)
				return prev === page && next === incoming ? { ...next, name: 'Replacement' } : prev
			})
			socket.mockServerMessage({
				type: 'patch',
				diff: { [page.id]: [RecordOpType.Put, incoming] },
				serverClock: 2,
			})
			vi.advanceTimersByTime(100)
			expect(seen).toEqual(['remote'])
			expect(store.get(page.id)?.name).toBe('Replacement')
		})

		it('[CR6] lets a custom validator keep an equal incoming record', () => {
			const page = makePage('Stored')
			const incoming = JSON.parse(JSON.stringify(page))
			connectWithPageValidator({ validate: (record) => record as TLPage })
			store.mergeRemoteChanges(() => store.put([page]))
			socket.mockServerMessage({
				type: 'patch',
				diff: { [page.id]: [RecordOpType.Put, incoming] },
				serverClock: 2,
			})
			vi.advanceTimersByTime(100)
			expect(store.get(page.id)).toBe(incoming)
		})

		it('[CR2] applies additions before updates and removes records last', () => {
			connectClient()
			const added = makePage('New')
			const updated = makePage('Old')
			const removed = makePage('Obsolete')
			store.mergeRemoteChanges(() => store.put([updated, removed]))
			const seen: string[] = []
			store.sideEffects.registerBeforeChangeHandler('page', (_, next) => {
				seen.push(store.get(added.id)!.name, store.get(removed.id)!.name)
				return next
			})
			socket.mockServerMessage({
				type: 'patch',
				diff: {
					[removed.id]: [RecordOpType.Remove],
					[updated.id]: [RecordOpType.Patch, { name: [ValueOpType.Put, 'Updated'] }],
					[added.id]: [RecordOpType.Put, added],
				},
				serverClock: 2,
			})
			vi.advanceTimersByTime(100)
			expect(seen).toEqual(['New', 'Obsolete'])
			expect(store.get(updated.id)?.name).toBe('Updated')
			expect(store.has(removed.id)).toBe(false)
		})

		it('[CR6] patch and remove ops for missing records are skipped', () => {
			connectClient()

			const missingPatchId = PageRecordType.createId()
			const missingRemoveId = PageRecordType.createId()
			const listener = vi.fn()
			const unsubscribe = store.listen(listener)

			expect(() => {
				socket.mockServerMessage({
					type: 'data',
					data: [
						{
							type: 'patch',
							serverClock: 2,
							diff: {
								[missingPatchId]: [RecordOpType.Patch, { name: [ValueOpType.Put, 'x'] }],
								[missingRemoveId]: [RecordOpType.Remove],
							},
						},
					],
				})
				vi.advanceTimersByTime(100)
			}).not.toThrow()

			expect(store.has(missingPatchId)).toBe(false)
			expect(store.has(missingRemoveId)).toBe(false)
			expect(listener).not.toHaveBeenCalled()
			unsubscribe()
		})

		it('[CR6] handles update-then-delete of a server record correctly', () => {
			connectClient()

			// create a page via server
			const pageId = PageRecordType.createId()
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'patch',
						serverClock: 2,
						diff: {
							[pageId]: [
								RecordOpType.Put,
								PageRecordType.create({ id: pageId, name: 'Server Page', index: 'a1' as any }),
							],
						},
					},
				],
			})
			vi.advanceTimersByTime(100)
			socket.clearSentMessages()

			// update then delete
			store.update(pageId, (p) => ({ ...p, name: 'Updated' }))
			vi.advanceTimersByTime(100)
			socket.clearSentMessages()

			store.remove([pageId])
			vi.advanceTimersByTime(100)

			// page should not exist locally
			expect(store.has(pageId)).toBe(false)

			// should have sent a remove operation
			const removeMsg = getSentPushes().find(
				(msg) => msg.diff?.[pageId] && msg.diff[pageId][0] === RecordOpType.Remove
			)
			expect(removeMsg).toBeDefined()
		})

		it('[CR6] sends enough information to recreate a deleted server page with the same ID', () => {
			connectClient()
			const original = makePage('Original')
			const recreated = { ...original, name: 'Recreated' }
			socket.mockServerMessage({
				type: 'data',
				data: [
					{ type: 'patch', serverClock: 2, diff: { [original.id]: [RecordOpType.Put, original] } },
				],
			})
			vi.advanceTimersByTime(100)
			socket.clearSentMessages()
			store.remove([original.id])
			store.put([recreated])
			vi.advanceTimersByTime(100)
			let serverPage: TLRecord | undefined = original
			for (const { diff } of getSentPushes()) {
				const op = diff?.[original.id]
				if (!op) continue
				switch (op[0]) {
					case RecordOpType.Put:
						serverPage = op[1]
						break
					case RecordOpType.Remove:
						serverPage = undefined
						break
					case RecordOpType.Patch:
						expect(serverPage).toBeDefined()
						serverPage = applyObjectDiff(serverPage!, op[1])
						break
				}
			}
			expect(serverPage).toEqual(recreated)
			expect(store.get(original.id)).toEqual(recreated)
		})

		it('[CR6] sends patches (not full puts) for updates to server records', () => {
			connectClient()

			// create a page via server
			const pageId = PageRecordType.createId()
			socket.mockServerMessage({
				type: 'data',
				data: [
					{
						type: 'patch',
						serverClock: 2,
						diff: {
							[pageId]: [
								RecordOpType.Put,
								PageRecordType.create({ id: pageId, name: 'Server Name', index: 'a1' as any }),
							],
						},
					},
				],
			})
			vi.advanceTimersByTime(100)
			socket.clearSentMessages()

			// local user updates only the name
			store.update(pageId, (p) => ({ ...p, name: 'Local Name' }))
			vi.advanceTimersByTime(100)

			expect(getSentPushes().map((msg) => msg.diff)).toEqual([
				{ [pageId]: [RecordOpType.Patch, { name: [ValueOpType.Put, 'Local Name'] }] },
			])
		})

		it('[CR7] invokes onCustomMessageReceived with this bound to null', () => {
			let captured: { thisArg: any; data: any } | undefined
			client = createClient({
				onCustomMessageReceived: function (this: any, data: any) {
					captured = { thisArg: this, data }
				},
			})
			socket.mockServerMessage(createConnectMessage())

			const customData = { type: 'chat', message: 'Hello world' }
			socket.mockServerMessage({ type: 'custom', data: customData })

			expect(captured).toBeDefined()
			expect(captured!.data).toEqual(customData)
			expect(captured!.thisArg).toBeNull()
		})

		it('[CR7][CL7] tolerates omitted optional callbacks', () => {
			client = createClient({
				onCustomMessageReceived: undefined,
				onAfterConnect: undefined,
			})
			socket.mockServerMessage(createConnectMessage())
			expect(client.isConnectedToRoom).toBe(true)

			expect(() => {
				socket.mockServerMessage({ type: 'custom', data: { hello: true } })
			}).not.toThrow()
		})
	})
})
