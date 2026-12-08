import { WebhookDeliveryError, parseWebhookSecret } from './mcpEventSubscriptions'
import { arrayBufferToBase64 } from './utils/base64'

// Webhook delivery for the MCP events extension: a profile of Standard Webhooks
// (https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md).

const DELIVERY_TIMEOUT_MS = 5_000
// Three attempts over about half a minute. The spec allows a longer window, but the retries wait in
// the board's durable object, which nothing else should keep awake for minutes.
const RETRY_DELAYS_MS = [5_000, 30_000]

export interface WebhookTarget {
	subscriptionId: string
	url: string
	secret: string
}

export interface WebhookDeps {
	fetch: typeof fetch
	sleep(ms: number): Promise<void>
	now(): number
}

export const defaultWebhookDeps: WebhookDeps = {
	fetch: (input, init) => fetch(input, init),
	sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	now: () => Date.now(),
}

export function createWebhookId(type?: 'verification' | 'terminated') {
	const random = crypto.randomUUID().replace(/-/g, '')
	return type ? `msg_${type}_${random}` : `msg_${random}`
}

/** `v1,<base64 HMAC-SHA256(secret, id.timestamp.body)>`, over the body's exact bytes. */
export async function signWebhook(
	secret: string,
	webhookId: string,
	timestamp: number,
	body: string
): Promise<string> {
	const keyBytes = parseWebhookSecret(secret)
	if (!keyBytes) throw new Error('invalid webhook secret')
	const key = await crypto.subtle.importKey(
		'raw',
		keyBytes,
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	)
	const signature = await crypto.subtle.sign(
		'HMAC',
		key,
		new TextEncoder().encode(`${webhookId}.${timestamp}.${body}`)
	)
	return `v1,${arrayBufferToBase64(signature)}`
}

type AttemptResult =
	| { ok: true; response: Response }
	| { ok: false; error: WebhookDeliveryError; retryable: boolean }

async function attempt(
	target: WebhookTarget,
	webhookId: string,
	body: string,
	deps: WebhookDeps
): Promise<AttemptResult> {
	// Regenerated per attempt, so a retry isn't rejected by the receiver's freshness window.
	const timestamp = Math.floor(deps.now() / 1000)
	let response: Response
	try {
		response = await deps.fetch(target.url, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'webhook-id': webhookId,
				'webhook-timestamp': String(timestamp),
				'webhook-signature': await signWebhook(target.secret, webhookId, timestamp, body),
				'x-mcp-subscription-id': target.subscriptionId,
			},
			body,
			// A redirect can point at an address parseCallbackUrl would have refused.
			redirect: 'manual',
			signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
		})
	} catch (error) {
		const name = (error as { name?: unknown } | null)?.name
		if (name === 'TimeoutError' || name === 'AbortError') {
			return { ok: false, error: 'timeout', retryable: true }
		}
		const tls = /tls|ssl|certificate/i.test(String((error as Error | null)?.message ?? ''))
		return { ok: false, error: tls ? 'tls_error' : 'connection_refused', retryable: true }
	}
	if (response.ok) return { ok: true, response }
	// Drained so the connection can be reused; what it says is never read.
	await response.body?.cancel().catch(() => {})
	if (response.status >= 500) return { ok: false, error: 'http_5xx', retryable: true }
	// 410 and 413 are the receiver declining this delivery for good. A redirect is one we won't follow,
	// and a retry would only meet it again. The other 4xx include 425 and 429, which ask for a retry.
	const final = response.status < 400 || response.status === 410 || response.status === 413
	return { ok: false, error: 'http_4xx', retryable: !final }
}

/** POSTs `body` to the subscription's endpoint, retrying what may yet succeed. */
export async function deliverWebhook(
	target: WebhookTarget,
	webhookId: string,
	body: string,
	deps: WebhookDeps = defaultWebhookDeps
): Promise<{ ok: true } | { ok: false; error: WebhookDeliveryError }> {
	for (let i = 0; ; i++) {
		const result = await attempt(target, webhookId, body, deps)
		if (result.ok) {
			await result.response.body?.cancel().catch(() => {})
			return { ok: true }
		}
		if (!result.retryable || i >= RETRY_DELAYS_MS.length) return { ok: false, error: result.error }
		await deps.sleep(RETRY_DELAYS_MS[i])
	}
}

/**
 * The spec's verification handshake: before anything is delivered to a new endpoint, it has to echo
 * a nonce we sign with the subscriber's secret. Without it, anyone could point a subscription at
 * someone else's server and have us POST to it.
 */
export async function verifyWebhookEndpoint(
	target: WebhookTarget,
	deps: WebhookDeps = defaultWebhookDeps
): Promise<{ ok: true } | { ok: false; error: WebhookDeliveryError }> {
	const challenge = crypto.randomUUID()
	const body = JSON.stringify({ type: 'verification', challenge })
	const result = await attempt(target, createWebhookId('verification'), body, deps)
	if (!result.ok) return { ok: false, error: result.error }
	let echoed: unknown
	try {
		const text = await readCapped(result.response, 4096)
		echoed = (JSON.parse(text) as { challenge?: unknown } | null)?.challenge
	} catch {
		echoed = undefined
	}
	if (typeof echoed !== 'string' || !(await constantTimeEqual(echoed, challenge))) {
		return { ok: false, error: 'challenge_failed' }
	}
	return { ok: true }
}

// The endpoint is whoever the subscriber named, and its reply is only a nonce: reading it whole
// would let it fill the board's durable object with whatever it can send before the timeout.
async function readCapped(response: Response, maxBytes: number): Promise<string> {
	const reader = response.body?.getReader()
	if (!reader) return ''
	const chunks: Uint8Array[] = []
	let size = 0
	try {
		while (size <= maxBytes) {
			const { done, value } = await reader.read()
			if (done) break
			chunks.push(value)
			size += value.length
		}
	} finally {
		await reader.cancel().catch(() => {})
	}
	if (size > maxBytes) return ''
	const bytes = new Uint8Array(size)
	let offset = 0
	for (const chunk of chunks) {
		bytes.set(chunk, offset)
		offset += chunk.length
	}
	return new TextDecoder().decode(bytes)
}

// Compared as digests, so the comparison's timing says nothing about where the strings differ.
async function constantTimeEqual(a: string, b: string) {
	const encoder = new TextEncoder()
	const [da, db] = await Promise.all([
		crypto.subtle.digest('SHA-256', encoder.encode(a)),
		crypto.subtle.digest('SHA-256', encoder.encode(b)),
	])
	const ba = new Uint8Array(da)
	const bb = new Uint8Array(db)
	let diff = 0
	for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i]
	return diff === 0
}
