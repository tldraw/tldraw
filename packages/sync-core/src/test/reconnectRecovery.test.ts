import { DatabaseSync } from 'node:sqlite'
import { atom } from '@tldraw/state'
import { TLPage, TLRecord } from '@tldraw/tlschema'
import { createTLStore, TLStore } from 'tldraw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_INITIAL_SNAPSHOT, InMemorySyncStorage } from '../lib/InMemorySyncStorage'
import { NodeSqliteWrapper } from '../lib/NodeSqliteWrapper'
import { MAX_PUSH_RECEIPTS } from '../lib/pushReceipts'
import { SQLiteSyncStorage } from '../lib/SQLiteSyncStorage'
import { TLSyncClient, TLSyncErrorCloseEventReason } from '../lib/TLSyncClient'
import { TLSyncRoom } from '../lib/TLSyncRoom'
import { TLSyncStorage } from '../lib/TLSyncStorage'
import { contractSchema as schema, makePage } from './storageContractSuite'
import { TestServer } from './TestServer'
import { TestSocketPair } from './TestSocketPair'

describe.each(['SQLite', 'in memory'])('reconnect with %s storage', (backend) => {
	let db: DatabaseSync | undefined
	let server: TestServer<TLRecord>
	let storage: TLSyncStorage<TLRecord>
	let pair: TestSocketPair<TLRecord>
	let store: TLStore
	let client: TLSyncClient<TLRecord>
	let errors: string[]

	beforeEach(() => {
		vi.useFakeTimers()
		errors = []
		server = new TestServer(schema, DEFAULT_INITIAL_SNAPSHOT)
		storage = server.storage
		if (backend === 'SQLite') {
			db = new DatabaseSync(':memory:')
			restart()
		}
		pair = new TestSocketPair('author', server)
		store = createTLStore({ schema })
		client = new TLSyncClient<TLRecord>({
			store,
			socket: pair.clientSocket,
			presence: atom('presence', null),
			onLoad() {},
			onSyncError: (reason) => errors.push(reason),
		})
		connect()
	})

	afterEach(() => {
		client.close()
		store.dispose()
		server.room.close()
		db?.close()
		vi.useRealTimers()
		expect(errors).toEqual([])
	})

	function restart() {
		server.room.close()
		if (db) storage = new SQLiteSyncStorage({ sql: new NodeSqliteWrapper(db) })
		else {
			const snapshot = storage.getSnapshot!({ includePushReceipts: true })
			storage = new InMemorySyncStorage({ snapshot: JSON.parse(JSON.stringify(snapshot)) })
		}
		server.room = new TLSyncRoom({ schema, storage })
	}

	function connect() {
		pair.connect()
		pair.flushClientSentEvents()
		pair.flushServerSentEvents()
		vi.advanceTimersByTime(100)
	}

	function push(page: TLPage) {
		store.put([page])
		vi.advanceTimersByTime(100)
		pair.flushClientSentEvents()
	}

	function receipts() {
		return storage.getSnapshot!({ includePushReceipts: true }).pushReceipts!.entries
	}

	it.each(['eviction', 'drawing-only restore', 'server downgrade'])(
		'[CL16] preserves the local drawing and the peer deletion after %s',
		(cause) => {
			const page = makePage('created')
			push(page)
			pair.disconnect()
			storage.transaction((txn) => txn.delete(page.id))
			const local = { ...page, name: 'edited offline' }
			store.put([local])
			if (cause === 'eviction') {
				storage.transaction((txn) => {
					for (let i = 0; i < MAX_PUSH_RECEIPTS; i++) txn.setPushReceipt!(`lost-${i}`, 0)
				})
			}
			if (cause === 'drawing-only restore') {
				server.room.close()
				const snapshot = storage.getSnapshot!()
				storage = db
					? new SQLiteSyncStorage({ sql: new NodeSqliteWrapper(db), snapshot })
					: new InMemorySyncStorage({ snapshot })
				server.room = new TLSyncRoom({ schema, storage })
			}
			pair.connect()
			pair.flushClientSentEvents()
			if (cause === 'server downgrade') {
				for (const event of pair.serverSentEventQueue) {
					if (event.type !== 'connect') continue
					delete event.pushReceiptId
					delete event.lastProcessedClientClock
				}
			}
			pair.flushServerSentEvents()
			vi.advanceTimersByTime(100)
			expect(errors.splice(0)).toEqual([TLSyncErrorCloseEventReason.PUSH_HISTORY_LOST])
			expect(store.get(page.id)).toEqual(local)
			expect(storage.transaction((txn) => txn.get(page.id)).result).toBeUndefined()
			expect(pair.isConnected).toBe(false)
			expect(pair.clientSentEventQueue).toEqual([])
		}
	)

	it('[CR4][CL15] reconnects with the original pushes after an out-of-order reply', () => {
		const page = makePage('created')
		push(page)
		push({ ...page, name: 'mine' })
		const log = vi.spyOn(console, 'error').mockImplementation(() => {})
		server.flushDebouncingMessages()
		pair.serverSentEventQueue = [
			{ type: 'push_result', action: 'commit', clientClock: 1, serverClock: 2 },
		]
		pair.flushServerSentEvents()
		vi.advanceTimersByTime(100)
		log.mockRestore()
		storage.transaction((txn) => txn.delete(page.id))
		expect(pair.clientSentEventQueue[0]).toHaveProperty('previousReceiptId')
		pair.flushClientSentEvents()
		pair.flushServerSentEvents()
		expect(store.has(page.id)).toBe(false)
	})

	it('[CL8] drains a received reply before the next animation frame', () => {
		const page = makePage('created')
		push(page)
		server.flushDebouncingMessages()
		pair.flushServerSentEvents()
		pair.disconnect()
		storage.transaction((txn) => txn.delete(page.id))
		pair.connect()
		expect(pair.clientSentEventQueue[0]).not.toHaveProperty('previousReceiptId')
		pair.flushClientSentEvents()
		pair.flushServerSentEvents()
		expect(store.get(page.id)).toBeUndefined()
	})

	it('[CL15] preserves a later peer change to the same field after a lost update reply', () => {
		const page = makePage('created')
		push(page)
		server.flushDebouncingMessages()
		pair.flushServerSentEvents()
		vi.advanceTimersByTime(100)
		push({ ...page, name: 'mine' })
		pair.disconnect()
		storage.transaction((txn) => txn.set(page.id, { ...page, name: 'theirs' }))
		store.put([{ ...store.get(page.id)!, meta: { local: true } }])
		restart()
		connect()
		pair.flushClientSentEvents()
		expect(storage.transaction((txn) => txn.get(page.id)).result).toEqual({
			...page,
			name: 'theirs',
			meta: { local: true },
		})
	})

	it('[CL15] does not turn a later edit into a create when a local handler blocked replay of a delete', () => {
		const page = makePage('original')
		push(page)
		server.flushDebouncingMessages()
		pair.flushServerSentEvents()
		vi.advanceTimersByTime(100)
		store.remove([page.id])
		vi.advanceTimersByTime(100)
		const deletion = pair.clientSentEventQueue.shift()!
		const stop = store.sideEffects.registerBeforeDeleteHandler('page', () => false)
		pair.serverSentEventQueue.push({
			type: 'patch',
			serverClock: 1,
			diff: { [page.id]: ['patch', { name: ['put', 'peer'] }] },
		})
		pair.flushServerSentEvents()
		vi.advanceTimersByTime(100)
		stop()
		expect(store.get(page.id)?.name).toBe('peer')
		store.put([{ ...store.get(page.id)!, meta: { offline: true } }])
		vi.advanceTimersByTime(100)
		pair.didReceiveFromClient!(deletion)
		pair.disconnect()
		connect()
		pair.flushClientSentEvents()
		expect(store.get(page.id)).toBeUndefined()
		expect(storage.transaction((txn) => txn.get(page.id)).result).toBeUndefined()
	})

	it('[CL15][CR8] keeps an append relative to the page name corrected by a local handler', () => {
		const page = makePage('original')
		push(page)
		server.flushDebouncingMessages()
		pair.flushServerSentEvents()
		vi.advanceTimersByTime(100)
		store.sideEffects.registerBeforeChangeHandler('page', (_, next) =>
			next.meta.limit && next.name === 'mine' ? { ...next, name: 'limited' } : next
		)
		store.put([{ ...page, name: 'mine' }])
		vi.advanceTimersByTime(100)
		const first = pair.clientSentEventQueue.shift()!
		pair.serverSentEventQueue.push({
			type: 'patch',
			serverClock: 2,
			diff: { [page.id]: ['patch', { meta: ['put', { limit: true }] }] },
		})
		pair.flushServerSentEvents()
		vi.advanceTimersByTime(100)
		expect(store.get(page.id)?.name).toBe('limited')
		store.put([{ ...store.get(page.id)!, name: 'limited!' }])
		vi.advanceTimersByTime(100)
		pair.didReceiveFromClient!(first)
		pair.disconnect()
		const peer = { ...page, name: 'limited', meta: { limit: true, peer: true } }
		storage.transaction((txn) => txn.set(page.id, peer))
		connect()
		pair.flushClientSentEvents()
		expect(storage.transaction((txn) => txn.get(page.id)).result).toEqual({
			...peer,
			name: 'limited!',
		})
	})

	it('[CL15] sends only a lost edit and an offline undo after two processed pushes', () => {
		const page = makePage('created')
		push(page)
		push({ ...page, name: 'renamed' })
		store.put([{ ...page, name: 'renamed', meta: { text: 'never sent' } }])
		vi.advanceTimersByTime(100)
		pair.disconnect()
		const peer = { ...page, name: 'peer', index: makePage('other', 'other', 'a3').index }
		storage.transaction((txn) => txn.set(page.id, peer))
		store.put([{ ...store.get(page.id)!, name: page.name }])
		restart()
		connect()
		pair.flushClientSentEvents()
		const expected = { ...peer, name: page.name, meta: { text: 'never sent' } }
		expect(storage.transaction((txn) => txn.get(page.id)).result).toEqual(expected)
		expect(store.get(page.id)).toEqual(expected)
	})

	it('[CL15] sends an offline delete even if the speculative create and delete canceled out', () => {
		const page = makePage('created')
		push(page)
		pair.disconnect()
		store.remove([page.id])
		restart()
		connect()
		pair.flushClientSentEvents()
		expect(storage.transaction((txn) => txn.get(page.id)).result).toBeUndefined()
	})

	it('[HS8] drops a duplicate before it can overwrite a peer edit', () => {
		const page = makePage('created')
		store.put([page])
		vi.advanceTimersByTime(100)
		const original = pair.clientSentEventQueue[0]
		pair.flushClientSentEvents()
		const edited = { ...page, name: 'peer' }
		storage.transaction((txn) => txn.set(page.id, edited))
		pair.didReceiveFromClient!(original)
		expect(pair.isConnected).toBe(false)
		expect(storage.transaction((txn) => txn.get(page.id)).result).toEqual(edited)
		connect()
		expect(store.get(page.id)).toEqual(edited)
	})

	it('[CL15] recovers when the socket drops inside sendMessage', () => {
		const page = makePage('created')
		vi.spyOn(pair.clientSocket, 'sendMessage').mockImplementationOnce((message) => {
			pair.didReceiveFromClient!(message)
			pair.disconnect()
		})
		push(page)
		storage.transaction((txn) => txn.delete(page.id))
		connect()
		expect(store.get(page.id)).toBeUndefined()
		expect(pair.clientSentEventQueue).toEqual([])
	})

	it('[HS9] stores nothing for presence and releases a settled receipt only once', () => {
		const page = makePage('created')
		push(page)
		vi.advanceTimersByTime(5000)
		expect(pair.clientSentEventQueue).toEqual([{ type: 'ping' }])
		pair.flushClientSentEvents()
		expect(receipts()).toHaveLength(1)
		pair.flushServerSentEvents()
		vi.advanceTimersByTime(5000)
		expect(pair.clientSentEventQueue).toEqual([{ type: 'ping', confirmedClientClock: 0 }])
		pair.flushClientSentEvents()
		pair.flushServerSentEvents()
		expect(receipts()).toEqual([])
		vi.advanceTimersByTime(5000)
		expect(pair.clientSentEventQueue).toEqual([{ type: 'ping' }])
		pair.didReceiveFromClient!({ type: 'push', clientClock: 1 })
		expect(receipts()).toEqual([])
	})

	it('[HS9] ignores an old confirmation when a later edit has already arrived', () => {
		const page = makePage('created')
		push(page)
		push({ ...page, name: 'later' })
		pair.didReceiveFromClient!({ type: 'ping', confirmedClientClock: 0 })
		expect(receipts()).toEqual([[expect.any(String), 1]])
	})

	it.each(['moved', 'deleted', 'never delivered'])(
		'[HS8][CL15] recovers a create after the last socket leaves and the room restarts (%s)',
		(outcome) => {
			const page = makePage('created')
			store.put([page])
			vi.advanceTimersByTime(100)
			expect(pair.clientSentEventQueue.at(-1)?.type).toBe('push')
			if (outcome !== 'never delivered') pair.flushClientSentEvents()
			pair.disconnect()
			const moved = { ...page, name: 'changed by a peer' }
			storage.transaction((txn) => {
				if (outcome === 'moved') txn.set(page.id, moved)
				if (outcome === 'deleted') txn.delete(page.id)
			})
			const meta = { local: true }
			store.put([{ ...page, meta }])
			restart()
			// The handshake reply itself can be lost. Reading a receipt must not consume it.
			pair.connect()
			pair.flushClientSentEvents()
			pair.disconnect()
			restart()
			connect()
			pair.flushClientSentEvents()
			const expected =
				outcome === 'deleted' ? undefined : { ...(outcome === 'moved' ? moved : page), meta }
			expect(store.get(page.id)).toEqual(expected)
			expect(storage.transaction((txn) => txn.get(page.id)).result).toEqual(expected)
		}
	)
})
