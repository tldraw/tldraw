import { atom, computed } from '@tldraw/state'
import { BaseRecord, RecordId, Store, StoreSchema, createRecordType } from '@tldraw/store'
import { afterEach, describe, expect, it } from 'vitest'
import { TLPushRequest } from '../lib/protocol'
import { TLSyncClient } from '../lib/TLSyncClient'
import { TestServer } from './TestServer'
import { TestSocketPair } from './TestSocketPair'

interface Box extends BaseRecord<'box', RecordId<Box>> {
	x: number
}
const BoxType = createRecordType<Box>('box', {
	scope: 'document',
	validator: { validate: (value) => value as Box },
})
interface Presence extends BaseRecord<'presence', RecordId<Presence>> {
	name: string
}
const PresenceType = createRecordType<Presence>('presence', {
	scope: 'presence',
	validator: { validate: (value) => value as Presence },
})
const schema = StoreSchema.create<Box | Presence>({ box: BoxType, presence: PresenceType })
type R = Box | Presence

const boxId = BoxType.createId('a')
// the server's rule: a box may not be moved past x = 100
const authorizeBox = ({ next }: { next: Box | null; prev: Box | null }) =>
	next && next.x > 100 ? null : (next ?? ({} as Box))

const disposables: Array<() => void> = []
afterEach(() => {
	while (disposables.length) disposables.pop()!()
})

function setup() {
	const server = new TestServer<R>(
		schema,
		{
			documents: [{ state: BoxType.create({ id: boxId, x: 0 }), lastChangedClock: 0 }],
			clock: 0,
			documentClock: 0,
			schema: schema.serialize(),
		},
		{ authorizeRecord: { box: authorizeBox as any } }
	)
	const makeClient = (id: string) => {
		const socketPair = new TestSocketPair<R>(id, server)
		socketPair.connect()
		const store = new Store<R>({ schema, props: {} })
		const isDrafting = atom('isDrafting', false)
		const client = new TLSyncClient<R>({
			store,
			socket: socketPair.clientSocket,
			presence: computed('presence', () => null),
			isDrafting,
			onLoad: () => {},
			onSyncError: (reason) => {
				throw new Error(`unexpected sync error: ${reason}`)
			},
		})
		disposables.push(() => client.close())
		return { socketPair, store, isDrafting }
	}
	const a = makeClient('a')
	const b = makeClient('b')
	const sentByA: TLPushRequest<R>[] = []
	const pump = () => {
		for (let i = 0; i < 20; i++) {
			server.flushDebouncingMessages()
			if (!a.socketPair.getNeedsFlushing() && !b.socketPair.getNeedsFlushing()) return
			for (const msg of a.socketPair.clientSentEventQueue) {
				if (msg.type === 'push') sentByA.push(msg)
			}
			for (const pair of [a.socketPair, b.socketPair]) {
				pair.flushClientSentEvents()
				pair.flushServerSentEvents()
			}
		}
		throw new Error('messages did not settle')
	}
	pump()
	const xOf = (store: Store<R>) => (store.get(boxId) as Box | undefined)?.x
	const serverX = () => (server.storage.documents.get(boxId)?.state as Box | undefined)?.x
	const moveA = (x: number) => {
		a.store.update(boxId, (box) => ({ ...(box as Box), x }))
		pump()
	}
	return { server, a, b, pump, xOf, serverX, moveA, sentByA }
}

describe('drafts on the server', () => {
	it('broadcasts each draft tick unchecked, then rewinds a vetoed draft on commit', () => {
		const { a, b, pump, xOf, serverX, moveA, sentByA } = setup()

		a.isDrafting.set(true)
		moveA(50)
		expect(xOf(b.store)).toBe(50)
		moveA(150)
		// the authorizer would veto this as a normal push, but a draft is not checked per tick
		expect(xOf(b.store)).toBe(150)
		expect(serverX()).toBe(150)

		a.isDrafting.set(false)
		pump()

		expect(sentByA.map((push) => push.draft ?? false)).toEqual([true, true, false])
		// the release had no changes of its own, so the commit push is empty
		expect(sentByA[2].diff).toBeUndefined()
		expect(serverX()).toBe(0)
		expect(xOf(a.store)).toBe(0)
		expect(xOf(b.store)).toBe(0)
	})

	it('keeps an accepted draft', () => {
		const { a, b, pump, xOf, serverX, moveA } = setup()

		a.isDrafting.set(true)
		moveA(150)
		moveA(80)
		a.isDrafting.set(false)
		pump()

		expect(serverX()).toBe(80)
		expect(xOf(a.store)).toBe(80)
		expect(xOf(b.store)).toBe(80)
	})

	it('checks the net change of the draft, together with the changes of the commit push', () => {
		const { a, b, pump, xOf, serverX, moveA } = setup()

		a.isDrafting.set(true)
		moveA(50)
		a.isDrafting.set(false)
		// the release itself moves the box out of bounds: the commit push is vetoed per push,
		// and the draft (net 0 -> 50) is accepted
		moveA(150)
		pump()

		expect(serverX()).toBe(50)
		expect(xOf(a.store)).toBe(50)
		expect(xOf(b.store)).toBe(50)
	})

	it('rewinds an open draft when the session disconnects', () => {
		const { a, b, pump, xOf, serverX, moveA } = setup()

		a.isDrafting.set(true)
		moveA(150)
		expect(xOf(b.store)).toBe(150)

		a.socketPair.disconnect()
		pump()

		expect(serverX()).toBe(0)
		expect(xOf(b.store)).toBe(0)
	})

	it('removes a record the draft created when the draft is rewound', () => {
		const { a, b, pump, serverX } = setup()
		const newId = BoxType.createId('new')

		a.isDrafting.set(true)
		a.store.put([BoxType.create({ id: newId, x: 500 })])
		pump()
		expect(b.store.get(newId)).toBeDefined()

		a.isDrafting.set(false)
		pump()

		expect(a.store.get(newId)).toBeUndefined()
		expect(b.store.get(newId)).toBeUndefined()
		expect(serverX()).toBe(0)
	})

	it('still authorizes a non-draft push per push', () => {
		const { a, b, xOf, serverX, moveA, sentByA } = setup()

		moveA(150)

		expect(sentByA.map((push) => push.draft ?? false)).toEqual([false])
		expect(serverX()).toBe(0)
		expect(xOf(a.store)).toBe(0)
		expect(xOf(b.store)).toBe(0)
	})
})
