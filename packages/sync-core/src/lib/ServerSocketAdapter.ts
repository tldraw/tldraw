import { UnknownRecord } from '@tldraw/store'
import { JsonArray, JsonObject, areArraysShallowEqual } from '@tldraw/utils'
import { NetworkDiff } from './diff'
import { TLSocketServerSentDataEvent, TLSocketServerSentEvent } from './protocol'
import type { TLRoomSocket } from './TLSyncRoom'

interface EncodedPatch {
	json: string
	copy?(): JsonObject
}

// Peers can receive the same patch in different batches. Only a batch of
// shared patches can be reused as a whole. Private replies stay with their peer.
const sharedPatches = new WeakMap<
	object,
	{ event?: EncodedPatch; batch?: { data: object[]; json: string } }
>()

/** @internal */
export function createSharedPatch<R extends UnknownRecord>(
	diff: NetworkDiff<R>,
	serverClock: number
) {
	const patch = { type: 'patch' as const, diff, serverClock }
	sharedPatches.set(patch, {})
	return patch
}

function serialize<R extends UnknownRecord>(msg: TLSocketServerSentEvent<R>) {
	if (msg.type !== 'data') return JSON.stringify(msg)
	const { data } = msg
	const first = sharedPatches.get(data[0])
	if (!first && !data.some((event) => sharedPatches.has(event))) return JSON.stringify(msg)
	const keys = Object.keys(msg)
	if (keys.length !== 2 || keys[0] !== 'type' || keys[1] !== 'data') return JSON.stringify(msg)
	if (first?.batch && areArraysShallowEqual(first.batch.data, data)) return first.batch.json

	// Only the data envelope is fixed. Encode each event with JSON.stringify
	// even when another peer will receive it in a different position.
	let shared = true
	let json = '{"type":"data","data":['
	for (let i = 0; i < data.length; i++) {
		if (i) json += ','
		const event = data[i]
		const cache = sharedPatches.get(event)
		if (cache) {
			cache.event ??= { json: JSON.stringify(event) }
			json += cache.event.json
		} else {
			shared = false
			json += JSON.stringify(event)
		}
	}
	json += ']}'
	if (first && shared) first.batch = { data: data.slice(), json }
	return json
}

function defineLazy(target: object, key: string, read: (() => unknown) | undefined) {
	let value: unknown
	Object.defineProperty(target, key, {
		configurable: true,
		enumerable: true,
		get() {
			if (read) {
				value = read()
				read = undefined
			}
			return value
		},
		set(next) {
			value = next
			read = undefined
		},
	})
}

// JSON has no cycles or shared references. List parents before their children
// once so each hook can copy the patch without checking every field again
// for nested objects or arrays.
function preparePatchCopy(diff: JsonObject) {
	const nodes: { value: JsonObject | JsonArray; parent: number; key: string; leaf: boolean }[] = [
		{ value: diff, parent: -1, key: '', leaf: true },
	]
	for (let i = 0; i < nodes.length; i++) {
		const node = nodes[i]
		for (const key of Object.keys(node.value)) {
			const value = (node.value as JsonObject)[key]
			if (value && typeof value === 'object') {
				node.leaf = false
				nodes.push({ value, parent: i, key, leaf: true })
			}
		}
	}
	return () => {
		const copies: (JsonObject | JsonArray)[] = new Array(nodes.length)
		// Every diff entry is an operation array. Fill the dictionary before
		// attaching its prototype so even '__proto__' is an ordinary key.
		const copy: JsonObject = Object.create(null)
		copies[0] = copy
		for (let i = 1; i < nodes.length; i++) {
			const { value, parent, key, leaf } = nodes[i]
			const target = copies[parent] as JsonObject
			if (Array.isArray(value)) {
				target[key] = copies[i] = value.slice()
			} else if (leaf) {
				target[key] = { ...value }
			} else {
				target[key] = copies[i] = { ...value }
			}
		}
		Object.setPrototypeOf(copy, Object.prototype)
		return copy
	}
}

// Hooks can keep or edit both the events and their record data after the send.
function copyForHook<R extends UnknownRecord>(
	events: TLSocketServerSentDataEvent<R>[],
	json: string
) {
	let decoded: TLSocketServerSentDataEvent<R>[] | undefined
	return events.map((event, index) => {
		const copy = { ...event }
		if (event.type === 'push_result' && typeof event.action === 'string') return copy
		const encoded = sharedPatches.get(event)?.event
		if (encoded) {
			defineLazy(copy, 'diff', () =>
				(encoded.copy ??= preparePatchCopy(JSON.parse(encoded.json).diff))()
			)
		} else {
			defineLazy(copy, event.type === 'patch' ? 'diff' : 'action', () => {
				const source: TLSocketServerSentDataEvent<R> = (decoded ??= JSON.parse(json).data)[index]
				return source.type === 'patch' ? source.diff : source.action
			})
		}
		return copy
	})
}

/**
 * Minimal server-side WebSocket interface that is compatible with various WebSocket implementations.
 * This interface abstracts over different WebSocket libraries and platforms to provide a consistent
 * API for the ServerSocketAdapter.
 *
 * Supports:
 * - The standard WebSocket interface (Cloudflare, Deno, some Node.js setups)
 * - The 'ws' WebSocket interface (Node.js ws library)
 * - The Bun.serve socket implementation
 *
 * @public
 * @example
 * ```ts
 * // Standard WebSocket
 * const standardWs: WebSocketMinimal = new WebSocket('ws://localhost:8080')
 *
 * // Node.js 'ws' library WebSocket
 * import WebSocket from 'ws'
 * const nodeWs: WebSocketMinimal = new WebSocket('ws://localhost:8080')
 *
 * // Bun WebSocket (in server context)
 * // const bunWs: WebSocketMinimal = server.upgrade(request)
 * ```
 */
export interface WebSocketMinimal {
	/**
	 * Optional method to add event listeners for WebSocket events.
	 * Not all WebSocket implementations provide this method.
	 *
	 * @param type - The event type to listen for
	 * @param listener - The event handler function
	 */
	// eslint-disable-next-line tldraw/method-signature-style
	addEventListener?: (type: 'message' | 'close' | 'error', listener: (event: any) => void) => void

	/**
	 * Optional method to remove event listeners for WebSocket events.
	 * Not all WebSocket implementations provide this method.
	 *
	 * @param type - The event type to stop listening for
	 * @param listener - The event handler function to remove
	 */
	// eslint-disable-next-line tldraw/method-signature-style
	removeEventListener?: (
		type: 'message' | 'close' | 'error',
		listener: (event: any) => void
	) => void

	/**
	 * Sends a string message through the WebSocket connection.
	 *
	 * @param data - The string data to send
	 */
	// eslint-disable-next-line tldraw/method-signature-style
	send: (data: string) => void

	/**
	 * Closes the WebSocket connection.
	 *
	 * @param code - Optional close code (default: 1000 for normal closure)
	 * @param reason - Optional human-readable close reason
	 */
	// eslint-disable-next-line tldraw/method-signature-style
	close: (code?: number, reason?: string) => void

	/**
	 * The current state of the WebSocket connection.
	 * - 0: CONNECTING
	 * - 1: OPEN
	 * - 2: CLOSING
	 * - 3: CLOSED
	 */
	readyState: number
}

/**
 * Configuration options for creating a ServerSocketAdapter instance.
 *
 * @internal
 */
export interface ServerSocketAdapterOptions<R extends UnknownRecord> {
	/** The underlying WebSocket connection to wrap */
	readonly ws: WebSocketMinimal

	/**
	 * Optional callback invoked before each message is sent to the client.
	 * Useful for logging, metrics, or message transformation.
	 *
	 * @param msg - The message object being sent
	 * @param stringified - The JSON stringified version of the message
	 */
	// eslint-disable-next-line tldraw/method-signature-style
	readonly onBeforeSendMessage?: (msg: TLSocketServerSentEvent<R>, stringified: string) => void
}

/**
 * Server-side adapter that wraps various WebSocket implementations to provide a consistent
 * TLRoomSocket interface for the TLSyncRoom. This adapter handles the differences between
 * WebSocket libraries and platforms, allowing sync-core to work across different server
 * environments.
 *
 * The adapter implements the TLRoomSocket interface, providing methods for sending messages,
 * checking connection status, and closing connections.
 *
 * @internal
 * @example
 * ```ts
 * import { ServerSocketAdapter } from '@tldraw/sync-core'
 *
 * // Wrap a standard WebSocket
 * const adapter = new ServerSocketAdapter({
 *   ws: webSocketConnection,
 *   onBeforeSendMessage: (msg, json) => {
 *     console.log('Sending:', msg.type)
 *   }
 * })
 *
 * // Use with TLSyncRoom
 * room.handleNewSession({
 *   sessionId: 'session-123',
 *   socket: adapter,
 *   isReadonly: false
 * })
 * ```
 */
export class ServerSocketAdapter<R extends UnknownRecord> implements TLRoomSocket<R> {
	/**
	 * Creates a new ServerSocketAdapter instance.
	 *
	 * opts - Configuration options for the adapter
	 */
	constructor(public readonly opts: ServerSocketAdapterOptions<R>) {}

	/**
	 * Checks if the underlying WebSocket connection is currently open and ready to send messages.
	 *
	 * @returns True if the connection is open (readyState === 1), false otherwise
	 */
	// eslint-disable-next-line tldraw/no-setter-getter
	get isOpen(): boolean {
		return this.opts.ws.readyState === 1 // ready state open
	}

	/**
	 * Sends a sync protocol message to the connected client. The message is JSON stringified
	 * before being sent through the WebSocket. If configured, the onBeforeSendMessage callback
	 * is invoked before sending.
	 *
	 * @param msg - The sync protocol message to send
	 */
	// see TLRoomSocket for details on why this accepts a union and not just arrays
	sendMessage(msg: TLSocketServerSentEvent<R>) {
		const message = serialize(msg)
		if (this.opts.onBeforeSendMessage) {
			if (msg.type === 'data' && msg.data.some((event) => sharedPatches.has(event))) {
				msg = { ...msg, data: copyForHook(msg.data, message) }
			}
			this.opts.onBeforeSendMessage(msg, message)
		}
		this.opts.ws.send(message)
	}

	/**
	 * Closes the WebSocket connection with an optional close code and reason.
	 *
	 * @param code - Optional close code (default: 1000 for normal closure)
	 * @param reason - Optional human-readable reason for closing
	 */
	close(code?: number, reason?: string) {
		this.opts.ws.close(code, reason)
	}
}
