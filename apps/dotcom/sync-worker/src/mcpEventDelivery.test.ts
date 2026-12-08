import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
	WebhookDeps,
	createWebhookId,
	deliverWebhook,
	signWebhook,
	verifyWebhookEndpoint,
} from './mcpEventDelivery'

const KEY = Buffer.from('k'.repeat(32))
const SECRET = `whsec_${KEY.toString('base64')}`
const TARGET = { subscriptionId: 'sub_a', url: 'https://hooks.example.com/a', secret: SECRET }

function makeDeps(respond: (init: RequestInit) => Response | Promise<Response>) {
	const calls: RequestInit[] = []
	const sleeps: number[] = []
	const deps: WebhookDeps = {
		fetch: (async (_url: any, init: any) => {
			calls.push(init)
			return respond(init)
		}) as typeof fetch,
		sleep: async (ms) => void sleeps.push(ms),
		now: () => 1_739_980_800_000,
	}
	return { deps, calls, sleeps }
}

function headersOf(init: RequestInit) {
	return init.headers as Record<string, string>
}

describe('signWebhook', () => {
	it('is the Standard Webhooks v1 signature over id.timestamp.body', async () => {
		const expected = createHmac('sha256', KEY).update('msg_1.1739980800.{"a":1}').digest('base64')
		expect(await signWebhook(SECRET, 'msg_1', 1739980800, '{"a":1}')).toBe(`v1,${expected}`)
	})
})

describe('createWebhookId', () => {
	it('is header-safe, and names a control envelope’s type', () => {
		expect(createWebhookId()).toMatch(/^msg_[0-9a-f]{32}$/)
		expect(createWebhookId('terminated')).toMatch(/^msg_terminated_[0-9a-f]{32}$/)
	})
})

describe('deliverWebhook', () => {
	it('POSTs the body signed, with the subscription id, and follows no redirect', async () => {
		const { deps, calls } = makeDeps(() => new Response(null, { status: 204 }))

		expect(await deliverWebhook(TARGET, 'msg_1', '{"eventId":"c"}', deps)).toEqual({ ok: true })

		expect(calls).toHaveLength(1)
		expect(calls[0]).toMatchObject({ method: 'POST', body: '{"eventId":"c"}', redirect: 'manual' })
		expect(headersOf(calls[0])).toEqual({
			'content-type': 'application/json',
			'webhook-id': 'msg_1',
			'webhook-timestamp': '1739980800',
			'webhook-signature': await signWebhook(SECRET, 'msg_1', 1739980800, '{"eventId":"c"}'),
			'x-mcp-subscription-id': 'sub_a',
		})
	})

	it('retries a failure that may pass, keeping the webhook id', async () => {
		const statuses = [503, 429, 200]
		const { deps, calls, sleeps } = makeDeps(() => new Response(null, { status: statuses.shift() }))

		expect(await deliverWebhook(TARGET, 'msg_1', '{}', deps)).toEqual({ ok: true })
		expect(calls.map((call) => headersOf(call)['webhook-id'])).toEqual(['msg_1', 'msg_1', 'msg_1'])
		expect(sleeps).toHaveLength(2)
	})

	it('gives up after its attempts, reporting only a category', async () => {
		const { deps, calls } = makeDeps(() => new Response('secret internals', { status: 500 }))
		expect(await deliverWebhook(TARGET, 'msg_1', '{}', deps)).toEqual({
			ok: false,
			error: 'http_5xx',
		})
		expect(calls).toHaveLength(3)
	})

	it.each([410, 413, 302])('does not retry a %s', async (status) => {
		const { deps, calls } = makeDeps(() => new Response(null, { status }))
		expect(await deliverWebhook(TARGET, 'msg_1', '{}', deps)).toEqual({
			ok: false,
			error: 'http_4xx',
		})
		expect(calls).toHaveLength(1)
	})

	it('names a timeout and a failed connection', async () => {
		const timeout = makeDeps(() => {
			throw Object.assign(new Error('aborted'), { name: 'TimeoutError' })
		})
		expect(await deliverWebhook(TARGET, 'msg_1', '{}', timeout.deps)).toEqual({
			ok: false,
			error: 'timeout',
		})
		const refused = makeDeps(() => {
			throw new TypeError('fetch failed')
		})
		expect(await deliverWebhook(TARGET, 'msg_1', '{}', refused.deps)).toEqual({
			ok: false,
			error: 'connection_refused',
		})
	})
})

describe('verifyWebhookEndpoint', () => {
	function challengeOf(init: RequestInit) {
		return (JSON.parse(init.body as string) as { type: string; challenge: string }).challenge
	}

	it('passes an endpoint that echoes the signed challenge', async () => {
		const { deps, calls } = makeDeps((init) => Response.json({ challenge: challengeOf(init) }))
		expect(await verifyWebhookEndpoint(TARGET, deps)).toEqual({ ok: true })
		expect(JSON.parse(calls[0].body as string)).toMatchObject({ type: 'verification' })
		expect(headersOf(calls[0])['webhook-id']).toMatch(/^msg_verification_/)
	})

	it.each([
		['echoes something else', () => Response.json({ challenge: 'nope' })],
		['answers 200 with no body', () => new Response(null, { status: 200 })],
		['answers with text', () => new Response('ok')],
		['answers with far more than a nonce', () => new Response('x'.repeat(100_000))],
	])('fails an endpoint that %s', async (_name, respond) => {
		const { deps } = makeDeps(respond)
		expect(await verifyWebhookEndpoint(TARGET, deps)).toEqual({
			ok: false,
			error: 'challenge_failed',
		})
	})

	it('does not retry: the subscribe call is waiting on it', async () => {
		const { deps, calls } = makeDeps(() => new Response(null, { status: 503 }))
		expect(await verifyWebhookEndpoint(TARGET, deps)).toEqual({ ok: false, error: 'http_5xx' })
		expect(calls).toHaveLength(1)
	})
})
