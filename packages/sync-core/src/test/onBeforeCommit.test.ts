import { computed } from '@tldraw/state'
import { BaseRecord, RecordId, Store, StoreSchema, createRecordType } from '@tldraw/store'
import { TLOnBeforeCommit, TLRejection } from '@tldraw/tlschema'
import { afterEach, describe, expect, it } from 'vitest'
import { TLSyncClient } from '../lib/TLSyncClient'
import { TLRoomOnBeforeCommit } from '../lib/TLSyncRoom'
import { TestServer } from './TestServer'
import { TestSocketPair } from './TestSocketPair'

interface Doc extends BaseRecord<'doc', RecordId<Doc>> {
	owner: string
	text: string
}
const DocType = createRecordType<Doc>('doc', {
	scope: 'document',
	validator: { validate: (value) => value as Doc },
})
const schema = StoreSchema.create<Doc>({ doc: DocType })

const disposables: (() => void)[] = []
afterEach(() => {
	while (disposables.length) disposables.pop()!()
})

const aliceDoc = DocType.create({ id: DocType.createId('alice'), owner: 'alice', text: '' })

function setup(onBeforeCommit: TLRoomOnBeforeCommit<Doc, undefined>, userId = 'bob') {
	const server = new TestServer<Doc>(
		schema,
		{
			documents: [{ state: aliceDoc, lastChangedClock: 0 }],
			clock: 0,
			documentClock: 0,
			schema: schema.serialize(),
		},
		{ onBeforeCommit }
	)
	return { server, ...connectClient(server, 'session-1', userId) }
}

function connectClient(server: TestServer<Doc>, sessionId: string, userId: string, meta?: unknown) {
	const socketPair = new TestSocketPair<Doc>(sessionId, server)
	server.connect(socketPair, { userId, meta })

	const store = new Store<Doc>({ schema, props: {} })
	const rejections: TLRejection[] = []
	const client = new TLSyncClient<Doc>({
		store,
		socket: socketPair.clientSocket,
		presence: computed('presence', () => null),
		onLoad: () => {},
		onSyncError: (reason) => {
			throw new Error(`unexpected sync error: ${reason}`)
		},
		onPushRejected: (rejection) => rejections.push(rejection),
	})
	disposables.push(() => client.close())

	const flush = () => {
		while (socketPair.getNeedsFlushing()) {
			server.flushDebouncingMessages()
			socketPair.flushClientSentEvents()
			server.flushDebouncingMessages()
			socketPair.flushServerSentEvents()
		}
	}
	flush()
	return { store, rejections, flush }
}

// only the owner may change a doc
const ownerOnly: TLOnBeforeCommit<Doc> = ({ diff, userId, before }) => {
	for (const [from] of Object.values(diff.updated)) {
		if (from.owner !== userId) {
			return { reason: 'not yours' }
		}
	}
	for (const doc of Object.values(diff.removed)) {
		if (before.get(doc.id)?.owner !== userId) {
			return { reason: 'not yours' }
		}
	}
	return null
}

describe('onBeforeCommit in the room', () => {
	it('stores an allowed push', () => {
		const { server, store, flush } = setup(ownerOnly)
		const bobDoc = DocType.create({ id: DocType.createId('bob'), owner: 'bob', text: 'hi' })
		store.put([bobDoc])
		flush()
		expect(server.storage.documents.get(bobDoc.id)?.state).toEqual(bobDoc)
	})

	it('rejects the whole push, reverts it on the client, and tells the client why', () => {
		const { server, store, rejections, flush } = setup(ownerOnly)
		const bobDoc = DocType.create({ id: DocType.createId('bob'), owner: 'bob', text: 'hi' })
		store.put([bobDoc, { ...aliceDoc, text: 'changed by bob' }])
		flush()

		expect(server.storage.documents.get(bobDoc.id)).toBeUndefined()
		expect(server.storage.documents.get(aliceDoc.id)?.state).toEqual(aliceDoc)
		expect(store.get(bobDoc.id)).toBeUndefined()
		expect(store.get(aliceDoc.id)).toEqual(aliceDoc)
		expect(rejections).toEqual([{ reason: 'not yours' }])
	})

	it('passes the user, and reads the records before and after the push', () => {
		const seen: unknown[] = []
		const bobDoc = DocType.create({ id: DocType.createId('bob'), owner: 'alice', text: 'hi' })
		const { store, flush } = setup(({ userId, before, after }) => {
			seen.push({
				userId,
				before: [before.get(aliceDoc.id)?.text, before.get(bobDoc.id)],
				after: [after.get(aliceDoc.id)?.text, after.get(bobDoc.id)?.text],
			})
		}, 'alice')
		store.put([{ ...aliceDoc, text: 'new' }, bobDoc])
		flush()
		expect(seen).toEqual([{ userId: 'alice', before: ['', undefined], after: ['new', 'hi'] }])
	})

	it('passes the session that pushed, so two sessions of one user can be told apart', () => {
		const seen: unknown[] = []
		const { server, store, flush } = setup(({ session }) => {
			seen.push(session)
			return session.sessionId !== 'session-2'
		})
		store.put([{ ...aliceDoc, text: 'from session 1' }])
		flush()
		expect(seen).toEqual([{ sessionId: 'session-1', isReadonly: false }])
		expect(server.storage.documents.get(aliceDoc.id)?.state.text).toBe('from session 1')

		// the same user, in a second session
		const second = connectClient(server, 'session-2', 'bob', { role: 'viewer' })
		second.store.put([{ ...aliceDoc, text: 'from session 2' }])
		second.flush()
		expect(seen.at(-1)).toEqual({
			sessionId: 'session-2',
			isReadonly: false,
			meta: { role: 'viewer' },
		})
		expect(server.storage.documents.get(aliceDoc.id)?.state.text).toBe('from session 1')
		expect(second.rejections).toEqual([{ reason: 'rejected' }])
	})

	it('rejects with reason error when the check throws', () => {
		const { server, store, rejections, flush } = setup(() => {
			throw new Error('boom')
		})
		store.put([{ ...aliceDoc, text: 'new' }])
		flush()
		expect(server.storage.documents.get(aliceDoc.id)?.state).toEqual(aliceDoc)
		expect(rejections).toEqual([{ reason: 'error' }])
	})
})
