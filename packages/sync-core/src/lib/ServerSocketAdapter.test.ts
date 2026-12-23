import { UnknownRecord } from '@tldraw/store'
import { describe, expect, it, vi } from 'vitest'
import { TLSocketServerSentEvent } from './protocol'
import { createSharedPatch, ServerSocketAdapter, WebSocketMinimal } from './ServerSocketAdapter'

class MockWebSocket implements WebSocketMinimal {
	readyState = 1 // OPEN
	send = vi.fn()
	close = vi.fn()
}

const pongMessage: TLSocketServerSentEvent<UnknownRecord> = { type: 'pong' }

describe('ServerSocketAdapter', () => {
	it('[SA2] lets hooks count events and read clocks without decoding record data', () => {
		const patch = createSharedPatch({ 'book:1': ['patch', { name: ['put', 'shared'] }] }, 2)
		const ack = { type: 'push_result', action: 'commit', clientClock: 0, serverClock: 1 } as const
		const socket = new ServerSocketAdapter({
			ws: new MockWebSocket(),
			onBeforeSendMessage(msg) {
				if (msg.type !== 'data') throw new Error('Expected a data batch')
				const parse = vi.spyOn(JSON, 'parse')
				try {
					const event = msg.data[1]
					expect(msg.data.length).toBe(2)
					expect(event.serverClock).toBe(2)
					expect(parse).not.toHaveBeenCalled()
					if (event.type !== 'patch') throw new Error('Expected a patch')
					expect(event.diff).toEqual(patch.diff)
					expect(event.diff).not.toBe(patch.diff)
				} finally {
					parse.mockRestore()
				}
			},
		})
		socket.sendMessage({ type: 'data', data: [ack, patch] })
	})

	it('[SA2] keeps a modified reply and a shared patch private to the hook', () => {
		const patch = createSharedPatch({ 'book:1': ['patch', { name: ['put', 'shared'] }] }, 2)
		const reply = {
			type: 'push_result',
			action: { rebaseWithDiff: patch.diff },
			clientClock: 0,
			serverClock: 1,
		} as const
		const ws = new MockWebSocket()
		const socket = new ServerSocketAdapter({
			ws,
			onBeforeSendMessage(msg, json) {
				if (msg.type !== 'data') throw new Error('Expected a data batch')
				expect(JSON.stringify(msg)).toBe(json)
				const [result, event] = msg.data
				if (result.type !== 'push_result' || typeof result.action === 'string') {
					throw new Error('Expected a modified reply')
				}
				delete result.action.rebaseWithDiff['book:1']
				if (event.type !== 'patch') throw new Error('Expected a patch')
				expect(event.diff).toEqual(patch.diff)
				event.diff = {}
				expect(event.diff).toEqual({})
			},
		})
		const batch = { type: 'data' as const, data: [reply, patch] }
		const expected = JSON.stringify(batch)
		socket.sendMessage(batch)
		expect(ws.send).toHaveBeenCalledWith(expected)
		expect(patch.diff).toHaveProperty('book:1')
	})

	it('[SA2] shares identical broadcasts but keeps private results, ordering and hooks per peer', () => {
		const serialized = vi.fn(() => ({}))
		const diff = Object.defineProperty({}, 'toJSON', { value: serialized })
		const first = createSharedPatch(diff, 1)
		const second = createSharedPatch(diff, 2)
		const ack = { type: 'push_result', action: 'commit', clientClock: 10, serverClock: 2 } as const
		const ws = new MockWebSocket()
		const hook = vi.fn((msg: TLSocketServerSentEvent<UnknownRecord>) => {
			if (msg.type !== 'data') throw new Error('Expected a data batch')
			msg.data[0].serverClock = -1
			msg.data.pop()
		})
		const reader = new ServerSocketAdapter({ ws, onBeforeSendMessage: hook })
		const writer = new ServerSocketAdapter({ ws })
		reader.sendMessage({ type: 'data', data: [first, second] })
		writer.sendMessage({ type: 'data', data: [first, ack] })
		reader.sendMessage({ type: 'data', data: [first, second] })
		expect(serialized).toHaveBeenCalledTimes(2)
		expect(hook).toHaveBeenCalledTimes(2)
		expect(first.serverClock).toBe(1)
		expect(ws.send.mock.calls[0]).toEqual(ws.send.mock.calls[2])
		expect(JSON.parse(ws.send.mock.calls[1][0]).data[1]).toEqual(ack)

		writer.sendMessage({ type: 'data', data: [first] })
		writer.sendMessage({ type: 'data', data: [second, first] })
		writer.sendMessage({ type: 'data', data: [ack, second, first] })
		expect(serialized).toHaveBeenCalledTimes(2)
		expect(JSON.parse(ws.send.mock.calls[3][0]).data).toHaveLength(1)
		expect(JSON.parse(ws.send.mock.calls[4][0]).data[0].serverClock).toBe(2)
		expect(ws.send.mock.calls[5][0]).toBe(
			JSON.stringify({ type: 'data', data: [ack, second, first] })
		)

		const batch = { type: 'data' as const, data: [first, second] }
		writer.sendMessage(batch)
		batch.data.pop()
		writer.sendMessage(batch)
		expect(JSON.parse(ws.send.mock.lastCall![0]).data).toHaveLength(1)
	})

	it('[SA2] isolates nested edits by a send hook from the next peer', () => {
		const patch = createSharedPatch({ 'book:1': ['patch', { name: ['put', 'shared'] }] }, 1)
		const batch = { type: 'data' as const, data: [patch] }
		const ws = new MockWebSocket()
		const received: string[] = []
		const socket = new ServerSocketAdapter({
			ws,
			onBeforeSendMessage(message, json) {
				if (message.type !== 'data') return
				received.push(JSON.stringify(message))
				expect(received.at(-1)).toBe(json)
				const event = message.data[0]
				if (event.type === 'patch') delete event.diff['book:1']
			},
		})
		socket.sendMessage(batch)
		socket.sendMessage(batch)
		expect(received).toEqual([JSON.stringify(batch), JSON.stringify(batch)])
	})

	it('[SA2] decodes a shared patch once and keeps retained copies private', () => {
		const payload = { ['__proto__']: { values: [[1], null] }, hidden: undefined }
		const patch = createSharedPatch(
			{
				'book:1': ['patch', { meta: ['put', payload] }],
				['__proto__']: ['remove'],
			},
			3
		)
		const batch = { type: 'data' as const, data: [patch] }
		const expected = JSON.stringify(batch)
		const retained: (typeof patch)[] = []
		const ws = new MockWebSocket()
		const socket = new ServerSocketAdapter({
			ws,
			onBeforeSendMessage(msg) {
				if (msg.type !== 'data' || msg.data[0].type !== 'patch') throw new Error('Expected a patch')
				retained.push(msg.data[0])
			},
		})
		socket.sendMessage(batch)
		socket.sendMessage(batch)
		socket.sendMessage(batch)
		const [first, second, third] = retained
		const parse = vi.spyOn(JSON, 'parse')
		try {
			Object.assign(third, { diff: undefined })
			expect(third.diff).toBeUndefined()
			expect(parse).not.toHaveBeenCalled()
			const op = first.diff['book:1']
			if (op[0] !== 'patch') throw new Error('Expected a record patch')
			const meta = op[1].meta[1] as typeof payload
			meta.__proto__.values[0]!.push(2)
			first.diff.__proto__.pop()
			expect(Object.getPrototypeOf(second.diff)).toBe(Object.prototype)
			expect(Object.getPrototypeOf(meta)).toBe(Object.prototype)
			expect(Object.hasOwn(meta, 'hidden')).toBe(false)
			expect(JSON.stringify({ type: 'data', data: [second] })).toBe(expected)
			expect(parse).toHaveBeenCalledTimes(1)
		} finally {
			parse.mockRestore()
		}
		expect(structuredClone(second)).toEqual(JSON.parse(expected).data[0])
		expect(JSON.stringify(batch)).toBe(expected)
		expect(ws.send.mock.calls).toEqual([[expected], [expected], [expected]])
	})

	it('[SA2] matches JSON.stringify for mixed batches with escaped text', () => {
		const id = 'book:test'
		const patch = createSharedPatch({ [id]: ['patch', { name: ['put', '"]},\n\u0000\\📘'] }] }, 42)
		const reply = {
			type: 'push_result',
			clientClock: 7,
			serverClock: 42,
			action: { rebaseWithDiff: { [id]: ['remove'] } },
		} satisfies TLSocketServerSentEvent<UnknownRecord>
		const ws = new MockWebSocket()
		const socket = new ServerSocketAdapter({ ws })
		for (const data of [[patch], [reply, patch], [patch, reply], [patch]]) {
			const msg = { type: 'data' as const, data }
			socket.sendMessage(msg)
			expect(ws.send).toHaveBeenLastCalledWith(JSON.stringify(msg))
		}
		const extended = { type: 'data' as const, data: [patch], extra: true }
		socket.sendMessage(extended)
		expect(ws.send).toHaveBeenLastCalledWith(JSON.stringify(extended))
	})

	it('[SA1] isOpen is true exactly when the wrapped socket readyState is 1', () => {
		const ws = new MockWebSocket()
		const adapter = new ServerSocketAdapter({ ws })

		ws.readyState = 0 // CONNECTING
		expect(adapter.isOpen).toBe(false)
		ws.readyState = 1 // OPEN
		expect(adapter.isOpen).toBe(true)
		ws.readyState = 2 // CLOSING
		expect(adapter.isOpen).toBe(false)
		ws.readyState = 3 // CLOSED
		expect(adapter.isOpen).toBe(false)
	})

	it('[SA2] sendMessage JSON-stringifies the message and sends it', () => {
		const ws = new MockWebSocket()
		const adapter = new ServerSocketAdapter({ ws })

		const message: TLSocketServerSentEvent<UnknownRecord> = {
			type: 'connect',
			hydrationType: 'wipe_all',
			connectRequestId: 'test-request-123',
			protocolVersion: 1,
			schema: { schemaVersion: 1, storeVersion: 0, recordVersions: {} },
			diff: {},
			serverClock: 0,
			isReadonly: false,
		}

		adapter.sendMessage(message)

		expect(ws.send).toHaveBeenCalledTimes(1)
		expect(ws.send).toHaveBeenCalledWith(JSON.stringify(message))
	})

	it('[SA2] sendMessage invokes onBeforeSendMessage with the message and its stringified form before sending', () => {
		const ws = new MockWebSocket()
		const callOrder: string[] = []
		const onBeforeSendMessage = vi.fn(() => {
			callOrder.push('callback')
		})
		ws.send.mockImplementation(() => {
			callOrder.push('send')
		})
		const adapter = new ServerSocketAdapter({ ws, onBeforeSendMessage })

		adapter.sendMessage(pongMessage)

		expect(onBeforeSendMessage).toHaveBeenCalledTimes(1)
		expect(onBeforeSendMessage).toHaveBeenCalledWith(pongMessage, JSON.stringify(pongMessage))
		expect(ws.send).toHaveBeenCalledTimes(1)
		expect(callOrder).toEqual(['callback', 'send'])
	})

	it('[SA3] close passes through to the wrapped socket without arguments', () => {
		const ws = new MockWebSocket()
		const adapter = new ServerSocketAdapter({ ws })

		adapter.close()

		expect(ws.close).toHaveBeenCalledTimes(1)
		expect(ws.close).toHaveBeenCalledWith(undefined, undefined)
	})

	it('[SA3] close passes through the code and reason to the wrapped socket', () => {
		const ws = new MockWebSocket()
		const adapter = new ServerSocketAdapter({ ws })

		adapter.close(1000)
		expect(ws.close).toHaveBeenLastCalledWith(1000, undefined)

		adapter.close(1001, 'Going away')
		expect(ws.close).toHaveBeenLastCalledWith(1001, 'Going away')
	})
})
