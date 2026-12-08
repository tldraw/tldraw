import {
	Editor,
	RecordsDiff,
	TLGeoShape,
	TLRecord,
	TLShapeId,
	TLStore,
	UserRecordType,
	atom,
	computed,
	createPresenceStateDerivation,
	createShapeId,
	createTLSchema,
	createTLStore,
	createUserId,
	defaultAddFontsFromNode,
	defaultBindingUtils,
	defaultShapeUtils,
	defaultTools,
	tipTapDefaultExtensions,
} from 'tldraw'
import { vi } from 'vitest'
import { TLSyncClient } from '../lib/TLSyncClient'
import { TLRecordAuthorizers } from '../lib/TLSyncRoom'
import { TestServer } from './TestServer'
import { TestSocketPair } from './TestSocketPair'

// Approach A: a drag is a draft. Accepted ticks sync live; while the draft would be rejected,
// the sync client holds document pushes (`holdPushes`, wired as useSync does); a rejected
// release rewinds the drag locally and the net diff is sent. The server is unchanged.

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

function isAllowed(diff: RecordsDiff<TLRecord>) {
	const shapes = [
		...Object.values(diff.added),
		...Object.values(diff.updated).map(([, to]) => to),
	].filter((r) => r.typeName === 'shape')
	return shapes.every((s) => (s as TLGeoShape).x <= FORBIDDEN_X)
}

let serverVetoes = 0
const authorizeRecord: TLRecordAuthorizers<TLRecord, undefined> = {
	shape: (args) => {
		if (args.type === 'delete') return args.prev
		if (args.next.x <= FORBIDDEN_X) return args.next
		serverVetoes++
		return null
	},
}

class Peer {
	store: TLStore
	socketPair: TestSocketPair<TLRecord>
	client: TLSyncClient<TLRecord>
	editorAtom = atom<Editor | null>('editor', null)

	constructor(
		public readonly id: string,
		server: TestServer<TLRecord>
	) {
		this.store = createTLStore({ schema, id })
		this.socketPair = new TestSocketPair(id, server)
		this.client = new TLSyncClient<TLRecord>({
			store: this.store,
			socket: this.socketPair.clientSocket,
			onSyncError: (reason) => {
				throw new Error('onSyncError:' + reason)
			},
			onLoad: () => {
				const editor = new Editor({
					shapeUtils: defaultShapeUtils,
					bindingUtils: defaultBindingUtils,
					tools: defaultTools,
					initialState: 'select',
					store: this.store,
					getContainer: () => document.createElement('div'),
					options: {
						text: {
							addFontsFromNode: defaultAddFontsFromNode,
							tipTapConfig: { extensions: tipTapDefaultExtensions },
						},
					},
				})
				editor._setDraftCheck(isAllowed)
				this.editorAtom.set(editor)
			},
			presence: createPresenceStateDerivation(
				computed('', () => UserRecordType.create({ id: createUserId(id), name: id, color: 'red' }))
			)(this.store),
			holdPushes: computed(
				'holdPushes',
				() => this.editorAtom.get()?.getIsDraftRejected() ?? false
			),
		})
	}

	// eslint-disable-next-line tldraw/no-setter-getter
	get editor() {
		const editor = this.editorAtom.get()
		if (!editor) throw new Error(`${this.id} has no editor`)
		return editor
	}

	x(id: TLShapeId = boxA) {
		return (this.store.get(id) as TLGeoShape | undefined)?.x
	}

	pointer(name: 'pointer_down' | 'pointer_move' | 'pointer_up', x: number, y: number) {
		this.editor.dispatch({
			type: 'pointer',
			name,
			target: name === 'pointer_down' ? 'shape' : 'canvas',
			shape: name === 'pointer_down' ? this.editor.getShape(boxA) : undefined,
			point: { x, y, z: null as any },
			pointerId: 1,
			button: 0,
			isPen: false,
			shiftKey: false,
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			accelKey: false,
		} as any)
		this.editor.emit('tick', 16)
	}

	// The pointer grabs box A 50px right of its left edge, so the box's x is the pointer x - 50.
	grab() {
		this.pointer('pointer_down', 150, 150)
	}
	moveBoxTo(x: number) {
		this.pointer('pointer_move', x + 50, 150)
	}
	release() {
		this.pointer('pointer_up', this.editor.inputs.getCurrentPagePoint().x, 150)
	}
}

let server: TestServer<TLRecord>
let alice: Peer
let bob: Peer

function serverX(id: TLShapeId = boxA) {
	return (server.storage.getSnapshot().documents.find((d) => d.state.id === id)?.state as any)?.x
}

function sync() {
	const peers = [alice, bob].filter(Boolean)
	do {
		server.flushDebouncingMessages()
		for (const peer of peers) {
			peer.socketPair.flushClientSentEvents()
			peer.socketPair.flushServerSentEvents()
		}
		server.flushDebouncingMessages()
	} while (peers.some((p) => p.socketPair.getNeedsFlushing()))
}

function expectAllAgree() {
	expect(bob.store.serialize('document')).toEqual(alice.store.serialize('document'))
	// the client holds rejected ticks, so the server check never has to step in
	expect(serverVetoes).toBe(0)
	const serverDocs = Object.fromEntries(
		server.storage.getSnapshot().documents.map((d) => [d.state.id, d.state])
	)
	expect(alice.store.serialize('document')).toEqual(serverDocs)
}

beforeEach(() => {
	bob = undefined!
	serverVetoes = 0
	server = new TestServer(schema, undefined, { authorizeRecord })
	alice = new Peer('alice', server)
	alice.socketPair.connect()
	sync()
	alice.editor.createShapes([
		{ id: boxA, type: 'geo', x: 100, y: 100, props: { w: 100, h: 100 } },
		{ id: boxB, type: 'geo', x: 100, y: 400, props: { w: 100, h: 100 } },
	])
	alice.editor.markHistoryStoppingPoint('before drag')
	sync()

	bob = new Peer('bob', server)
	bob.socketPair.connect()
	sync()
	expect(bob.x()).toBe(100)
})

afterEach(() => {
	alice?.client.close()
	bob?.client.close()
})

it('1. accepted drag: Bob sees each tick live and the final position', () => {
	alice.grab()
	const seen: Array<number | undefined> = []
	for (const x of [150, 200, 250, 300]) {
		alice.moveBoxTo(x)
		sync()
		seen.push(bob.x())
	}
	expect(seen).toEqual([150, 200, 250, 300]) // live, every tick
	alice.release()
	sync()
	expect([alice.x(), bob.x(), serverX()]).toEqual([300, 300, 300])
	expectAllAgree()
})

it('2. rejected drop: Bob freezes at the last accepted tick, then jumps back to the start', () => {
	alice.grab()
	alice.moveBoxTo(300)
	sync()
	expect(bob.x()).toBe(300) // live before 500
	alice.moveBoxTo(450)
	sync()
	expect(bob.x()).toBe(450)

	alice.moveBoxTo(600)
	sync()
	expect(alice.editor.getIsDraftRejected()).toBe(true)
	expect(alice.x()).toBe(600) // Alice previews the rejected spot
	expect(bob.x()).toBe(450) // frozen at the last accepted tick
	alice.moveBoxTo(700)
	sync()
	expect(bob.x()).toBe(450) // still frozen
	expect(serverX()).toBe(450) // the server never sees the rejected ticks

	alice.release()
	// the release must not send the held rejected position ahead of the rewind
	const pushedXs = alice.socketPair.clientSentEventQueue.flatMap((msg) => {
		const op = msg.type === 'push' ? msg.diff?.[boxA] : undefined
		return op?.[0] === 'patch' && 'x' in op[1] ? [(op[1] as any).x[1]] : []
	})
	expect(pushedXs).toEqual([100])
	sync()
	expect([alice.x(), bob.x(), serverX()]).toEqual([100, 100, 100]) // Bob jumps 450 -> 100
	expectAllAgree()
})

it('3. hover over the forbidden zone and come back: Bob freezes, then follows again', () => {
	alice.grab()
	alice.moveBoxTo(300)
	sync()
	expect(bob.x()).toBe(300)
	alice.moveBoxTo(700)
	sync()
	expect(bob.x()).toBe(300) // frozen at last accepted while Alice is at 700
	alice.moveBoxTo(300)
	sync()
	expect(bob.x()).toBe(300) // live again
	alice.moveBoxTo(350)
	sync()
	expect(bob.x()).toBe(350)
	alice.moveBoxTo(300)
	alice.release()
	sync()
	expect([alice.x(), bob.x(), serverX()]).toEqual([300, 300, 300])
	expectAllAgree()
})

it('4. disconnect mid-drag: Bob keeps the last synced tick, the drop lands on reconnect', () => {
	alice.grab()
	alice.moveBoxTo(250)
	alice.moveBoxTo(400)
	sync()
	expect(bob.x()).toBe(400)

	alice.socketPair.disconnect()
	sync()
	expect(bob.x()).toBe(400) // last synced tick

	alice.moveBoxTo(350)
	alice.moveBoxTo(400)
	alice.release()
	expect(alice.x()).toBe(400)
	sync()
	expect(bob.x()).toBe(400)

	alice.socketPair.connect()
	sync()
	expect([alice.x(), bob.x(), serverX()]).toEqual([400, 400, 400])
	expectAllAgree()
})

it('5. disconnect in the forbidden zone: Bob keeps the last accepted tick, the rewind lands on reconnect', () => {
	alice.grab()
	alice.moveBoxTo(450)
	sync()
	alice.moveBoxTo(700)
	sync()
	expect(bob.x()).toBe(450) // frozen at last accepted

	alice.socketPair.disconnect()
	sync()
	expect(bob.x()).toBe(450) // still the last accepted tick
	expect(serverX()).toBe(450)

	alice.release()
	expect(alice.x()).toBe(100) // rewound offline
	alice.socketPair.connect()
	sync()
	expect([alice.x(), bob.x(), serverX()]).toEqual([100, 100, 100])
	expectAllAgree()
})

describe('6. Bob edits the same shape during Alice’s drag', () => {
	function bobRecolorsDuringDrag() {
		alice.grab()
		alice.moveBoxTo(200)
		sync()
		bob.editor.updateShape({ id: boxA, type: 'geo', props: { color: 'red' } })
		sync()
		expect((alice.store.get(boxA) as TLGeoShape).props.color).toBe('red')
		alice.moveBoxTo(300)
		sync()
		expect(bob.x()).toBe(300)
	}
	const color = (peer: Peer) => (peer.store.get(boxA) as TLGeoShape).props.color

	it('(a) accepted release: Bob’s color survives', () => {
		bobRecolorsDuringDrag()
		alice.release()
		sync()
		expect([alice.x(), bob.x(), serverX()]).toEqual([300, 300, 300])
		expect([color(alice), color(bob)]).toEqual(['red', 'red'])
		expectAllAgree()
	})

	it('(b) rejected release: the rewind also reverts Bob’s color', () => {
		bobRecolorsDuringDrag()
		alice.moveBoxTo(700)
		sync()
		expect(bob.x()).toBe(300) // frozen at last accepted
		alice.release()
		sync()
		expect([alice.x(), bob.x(), serverX()]).toEqual([100, 100, 100])
		// bailToMark writes back the whole shape as it was at the drag start, so Bob's
		// concurrent color change is lost for everyone
		expect([color(alice), color(bob)]).toEqual(['black', 'black'])
		expectAllAgree()
	})
})

it('7. code edit to another shape during a rejected draft is rewound too', () => {
	alice.grab()
	alice.moveBoxTo(300)
	sync()
	alice.moveBoxTo(700)
	// stands in for an agent or timer write that is not part of the drag
	alice.editor.updateShape({ id: boxB, type: 'geo', y: 600 })
	sync()
	expect((alice.store.get(boxB) as TLGeoShape).y).toBe(600)
	expect((bob.store.get(boxB) as TLGeoShape).y).toBe(400) // held with the rejected draft

	alice.release()
	sync()
	expect([alice.x(), bob.x(), serverX()]).toEqual([100, 100, 100])
	// the draft is global: the rewind drops the edit to box B as well
	expect((alice.store.get(boxB) as TLGeoShape).y).toBe(400)
	expect((bob.store.get(boxB) as TLGeoShape).y).toBe(400)
	expectAllAgree()
})
