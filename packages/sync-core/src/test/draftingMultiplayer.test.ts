import {
	Editor,
	RecordsDiff,
	TLGeoShape,
	TLPointerEventInfo,
	TLRecord,
	TLShapeId,
	TLStore,
	UserRecordType,
	computed,
	createPresenceStateDerivation,
	createShapeId,
	createTLSchema,
	createTLStore,
	createUserId,
} from 'tldraw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TLSyncClient } from '../lib/TLSyncClient'
import { TLRecordAuthorizers } from '../lib/TLSyncRoom'
import { FuzzEditor } from './FuzzEditor'
import { TestServer } from './TestServer'
import { TestSocketPair } from './TestSocketPair'

// Approach D: Translating opens an explicit `editor.startDraft()`. Writes during the drag sync
// live as on main, and the server's `authorizeRecord` vetoes each push past the forbidden zone.

const schema = createTLSchema()

vi.mock('@tldraw/editor/src/lib/editor/managers/TickManager/TickManager.ts', () => {
	return {
		TickManager: class {
			start() {
				// noop
			}
		},
	}
})

// @ts-expect-error
global.requestAnimationFrame = (cb: () => any) => {
	cb()
}

const FORBIDDEN_X = 500
const boxA = createShapeId('a')
const boxB = createShapeId('b')

const disposables: Array<() => void> = []
afterEach(() => {
	while (disposables.length) disposables.pop()!()
})

function draftCheck(diff: RecordsDiff<TLRecord>) {
	const shapes = [
		...Object.values(diff.added),
		...Object.values(diff.updated).map(([, to]) => to),
	].filter((r) => r.typeName === 'shape')
	return shapes.every((s) => (s as TLGeoShape).x <= FORBIDDEN_X)
}

const authorizeRecord: TLRecordAuthorizers<TLRecord, undefined> = {
	shape: ({ type, prev, next }) => {
		if (type === 'delete') return prev
		return next.x > FORBIDDEN_X ? null : next
	},
}

// Same wiring as `FuzzTestInstance` in syncFuzz.test.ts
class Peer {
	store: TLStore
	client: TLSyncClient<TLRecord>
	socketPair: TestSocketPair<TLRecord>
	fuzz: FuzzEditor | null = null

	constructor(
		public readonly id: string,
		server: TestServer<TLRecord>
	) {
		this.store = createTLStore({ schema, id })
		this.socketPair = new TestSocketPair(id, server)
		this.socketPair.connect()
		this.client = new TLSyncClient<TLRecord>({
			store: this.store,
			socket: this.socketPair.clientSocket,
			onSyncError: (reason) => {
				throw new Error('onSyncError:' + reason)
			},
			onLoad: () => {
				this.fuzz = new FuzzEditor(id, 0, this.store)
				this.fuzz.editor._setDraftCheck(draftCheck)
			},
			presence: createPresenceStateDerivation(
				computed('', () => UserRecordType.create({ id: createUserId(id), name: id, color: 'red' }))
			)(this.store),
		})
		disposables.push(() => this.client.close())
	}

	editor(): Editor {
		return this.fuzz!.editor
	}

	x(id: TLShapeId = boxA) {
		return (this.store.get(id) as TLGeoShape | undefined)?.x
	}
}

function setup() {
	const server = new TestServer(schema, undefined, { authorizeRecord })
	const alice = new Peer('alice', server)
	const bob = new Peer('bob', server)
	const peers = [alice, bob]

	const flush = () => {
		for (let i = 0; i < 50; i++) {
			server.flushDebouncingMessages()
			const pending = peers.filter((p) => p.socketPair.getNeedsFlushing())
			if (!pending.length) return
			for (const p of pending) {
				p.socketPair.flushClientSentEvents()
				server.flushDebouncingMessages()
				p.socketPair.flushServerSentEvents()
			}
		}
		throw new Error('sync did not settle')
	}
	flush()

	alice.editor().createShapes([
		{ id: boxA, type: 'geo', x: 100, y: 100, props: { w: 100, h: 100 } },
		{ id: boxB, type: 'geo', x: 100, y: 400, props: { w: 100, h: 100 } },
	])
	flush()
	expect(bob.x()).toBe(100)

	const serverShape = (id: TLShapeId) =>
		server.storage.getSnapshot().documents.find((d) => d.state.id === id)?.state as
			| TLGeoShape
			| undefined
	const serverX = (id: TLShapeId = boxA) => serverShape(id)?.x

	const pointer = (name: TLPointerEventInfo['name'], x: number, y: number) => {
		const editor = alice.editor()
		editor.dispatch({
			type: 'pointer',
			name,
			pointerId: 1,
			button: 0,
			isPen: false,
			shiftKey: false,
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			accelKey: false,
			point: { x, y, z: 0.5 },
			...(name === 'pointer_down'
				? { target: 'shape', shape: editor.getShape(boxA)! }
				: { target: 'canvas' }),
		} as TLPointerEventInfo)
		editor.emit('tick', 16)
	}

	// The box spans 100..200, so grabbing it at 150 puts the box's x at pointer - 50
	const down = () => pointer('pointer_down', 150, 150)
	const moveBoxTo = (boxX: number) => {
		pointer('pointer_move', boxX + 50, 150)
		flush()
	}
	const up = () => {
		pointer('pointer_up', alice.editor().inputs.getCurrentScreenPoint().x, 150)
		flush()
	}

	const expectAllAt = (x: number, id: TLShapeId = boxA) => {
		expect({ alice: alice.x(id), bob: bob.x(id), server: serverX(id) }).toEqual({
			alice: x,
			bob: x,
			server: x,
		})
	}

	const disconnectAlice = () => {
		alice.socketPair.disconnect()
		flush()
	}
	const reconnectAlice = () => {
		alice.socketPair.connect()
		flush()
	}

	return {
		server,
		serverShape,
		alice,
		bob,
		flush,
		serverX,
		down,
		moveBoxTo,
		up,
		expectAllAt,
		disconnectAlice,
		reconnectAlice,
	}
}

describe('drafting in multiplayer (approach D)', () => {
	it('1. accepted drag: Bob sees each tick live and the final position', () => {
		const t = setup()
		t.down()
		t.moveBoxTo(150)
		expect(t.alice.editor().isIn('select.translating')).toBe(true)
		expect(t.alice.editor().getIsDrafting()).toBe(true)
		expect(t.bob.x()).toBe(150) // live
		t.moveBoxTo(200)
		expect(t.bob.x()).toBe(200) // live
		t.moveBoxTo(300)
		expect(t.bob.x()).toBe(300) // live
		t.up()
		expect(t.alice.editor().getIsDrafting()).toBe(false)
		t.expectAllAt(300)
	})

	it('2. rejected drop: Bob is frozen at the last accepted tick, then jumps back to the start', () => {
		const t = setup()
		t.down()
		t.moveBoxTo(300)
		t.moveBoxTo(450)
		expect(t.bob.x()).toBe(450) // live before the zone
		t.moveBoxTo(600)
		// The server vetoes the push and answers with a discard, which rebases Alice's own store
		// back to 450: she cannot see the preview of her forbidden drop, the box snaps back
		expect(t.bob.x()).toBe(450) // frozen at last accepted tick
		expect(t.serverX()).toBe(450)
		expect(t.alice.x()).toBe(450) // rebased by the server's discard, not where her pointer is
		expect(t.alice.editor().getIsDraftRejected()).toBe(true) // the draft history still holds 600
		t.moveBoxTo(700)
		expect(t.bob.x()).toBe(450) // frozen at last accepted tick
		expect(t.alice.x()).toBe(450)
		t.up()
		// The draft is rejected on release and rewinds to the start: Bob jumps 450 -> 100
		t.expectAllAt(100)
	})

	it('3. hover over the zone and come back: Bob is frozen while Alice is at 700, then the box lands off the pointer', () => {
		const t = setup()
		t.down()
		t.moveBoxTo(300)
		t.moveBoxTo(450)
		t.moveBoxTo(700)
		expect(t.bob.x()).toBe(450) // frozen at last accepted tick
		expect(t.alice.x()).toBe(450) // rebased by the server's discard
		expect(t.alice.editor().getIsDraftRejected()).toBe(true)
		t.moveBoxTo(300)
		// Bug: Translating takes the server's discard for an external change and re-anchors its
		// snapshot on it (450 under a pointer offset of +600), so the box now trails the pointer
		// by 250. Back at 300 the box lands at 50, not 300. Sync is as on main, so main has the
		// same drift whenever `authorizeRecord` vetoes a drag tick.
		expect(t.bob.x()).toBe(50) // live again, but 250 off the pointer
		expect(t.alice.x()).toBe(50)
		expect(t.alice.editor().getIsDraftRejected()).toBe(false)
		t.up()
		t.expectAllAt(50) // consistent, but not where Alice dropped (300)
	})

	it('4. disconnect mid-drag: Bob keeps the last synced tick, the offline release syncs on reconnect', () => {
		const t = setup()
		t.down()
		t.moveBoxTo(250)
		t.moveBoxTo(400)
		expect(t.bob.x()).toBe(400)
		t.disconnectAlice()
		expect(t.bob.x()).toBe(400) // last synced tick
		expect(t.alice.editor().getIsDrafting()).toBe(true)
		t.up()
		expect(t.alice.x()).toBe(400) // accepted offline
		expect(t.bob.x()).toBe(400)
		t.reconnectAlice()
		t.expectAllAt(400)
	})

	it('5. disconnect in the zone: Bob keeps the last accepted tick, the offline rewind syncs on reconnect', () => {
		const t = setup()
		t.down()
		t.moveBoxTo(300)
		t.moveBoxTo(450)
		t.moveBoxTo(700)
		expect(t.bob.x()).toBe(450) // frozen at last accepted tick
		t.disconnectAlice()
		expect(t.bob.x()).toBe(450) // still the last accepted tick
		t.up()
		expect(t.alice.x()).toBe(100) // rejected offline, rewound to the start
		expect(t.bob.x()).toBe(450)
		t.reconnectAlice()
		t.expectAllAt(100)
		expect(t.serverX()).toBeLessThanOrEqual(FORBIDDEN_X)
	})

	describe('6. Bob edits the same shape during the drag', () => {
		const bobRecolors = (t: ReturnType<typeof setup>) => {
			t.bob.editor().updateShape({ id: boxA, type: 'geo', props: { color: 'red' } })
			t.flush()
			const color = (p: Peer) => (p.store.get(boxA) as TLGeoShape).props.color
			expect({ alice: color(t.alice), bob: color(t.bob) }).toEqual({ alice: 'red', bob: 'red' })
		}
		const colors = (t: ReturnType<typeof setup>) => ({
			alice: (t.alice.store.get(boxA) as TLGeoShape).props.color,
			bob: (t.bob.store.get(boxA) as TLGeoShape).props.color,
			server: t.serverShape(boxA)?.props.color,
		})

		it('a. accepted release: Bob edit survives', () => {
			const t = setup()
			t.down()
			t.moveBoxTo(200)
			bobRecolors(t)
			t.moveBoxTo(300)
			t.up()
			t.expectAllAt(300)
			expect(colors(t)).toEqual({ alice: 'red', bob: 'red', server: 'red' }) // survives
		})

		it('b. rejected release: the rewind also reverts Bob edit', () => {
			const t = setup()
			t.down()
			t.moveBoxTo(200)
			bobRecolors(t)
			t.moveBoxTo(700)
			t.up()
			t.expectAllAt(100)
			// The rewind puts back the drag-start record, which has the old color. Same as Escape
			// during a drag on main (`bailToMark`).
			expect(colors(t)).toEqual({ alice: 'black', bob: 'black', server: 'black' }) // lost
		})
	})

	it('7. Alice code writes to another shape during a rejected drag: the write is rewound too', () => {
		const t = setup()
		t.down()
		t.moveBoxTo(300)
		// Stands in for an agent or timer that writes during the drag
		t.alice.editor().updateShape({ id: boxB, type: 'geo', x: 150 })
		t.flush()
		t.expectAllAt(150, boxB)
		t.moveBoxTo(700)
		t.up()
		t.expectAllAt(100)
		// The draft holds every user change since its mark, not only the drag's
		t.expectAllAt(100, boxB) // the edit to B is lost
	})
})
