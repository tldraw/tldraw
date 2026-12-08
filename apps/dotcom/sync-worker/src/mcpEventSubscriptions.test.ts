import { DatabaseSync } from 'node:sqlite'
import { MCP_AGENT_COMMENT_META_KEY } from '@tldraw/dotcom-shared'
import { describe, expect, it } from 'vitest'
import { McpAgentSql } from './mcpAgentStorage'
import {
	McpEventSubscription,
	SUBSCRIPTION_TTL_DEFAULT_MS,
	SUBSCRIPTION_TTL_MAX_MS,
	SUBSCRIPTION_TTL_MIN_MS,
	claimCommentMentions,
	countSubscriptionsForOwner,
	deleteExpiredSubscriptions,
	deleteSubscription,
	deriveSubscriptionId,
	ensureMcpEventTables,
	getDisplayLabels,
	getSubscription,
	grantSubscriptionTtl,
	insertSubscription,
	listSubscriptions,
	parseCallbackUrl,
	parseWebhookSecret,
	recordDeliveryOutcome,
	refreshSubscription,
	subscriptionMentionId,
} from './mcpEventSubscriptions'

function makeSql(): McpAgentSql {
	const db = new DatabaseSync(':memory:')
	const sql: McpAgentSql = {
		exec: (query, ...bindings) => {
			const rows = db.prepare(query).all(...(bindings as any[]))
			return { toArray: () => rows }
		},
	}
	ensureMcpEventTables(sql)
	return sql
}

const SECRET = `whsec_${btoa('x'.repeat(32))}`

function subscription(overrides: Partial<McpEventSubscription> = {}): McpEventSubscription {
	return {
		id: 'sub_a',
		ownerUserId: 'user_max',
		url: 'https://hooks.example.com/a',
		secret: SECRET,
		label: 'design crits',
		agentName: 'ChatGPT',
		agentClient: 'openai',
		createdAt: 1_000,
		expiresAt: 10_000,
		lastDeliveryAt: null,
		lastError: null,
		failedSince: null,
		...overrides,
	}
}

function mentioning(id: string, ...subscriptionIds: string[]) {
	return {
		id,
		isDeleted: false,
		meta: {},
		body: {
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: subscriptionIds.map((subscriptionId) => ({
						type: 'mention',
						attrs: { id: subscriptionMentionId(subscriptionId), label: 'ChatGPT' },
					})),
				},
			],
		},
	} as any
}

describe('parseWebhookSecret', () => {
	it('takes whsec_ and the base64 of 24 to 64 bytes', () => {
		expect(parseWebhookSecret(`whsec_${btoa('x'.repeat(24))}`)?.length).toBe(24)
		expect(parseWebhookSecret(`whsec_${btoa('x'.repeat(64))}`)?.length).toBe(64)
	})

	it.each([
		['too short', `whsec_${btoa('x'.repeat(23))}`],
		['too long', `whsec_${btoa('x'.repeat(65))}`],
		['no prefix', btoa('x'.repeat(32))],
		['not base64', 'whsec_!!!!'],
		['not a string', 12],
	])('refuses a secret that is %s', (_name, secret) => {
		expect(parseWebhookSecret(secret)).toBeNull()
	})
})

describe('parseCallbackUrl', () => {
	it('takes a public https url', () => {
		expect(parseCallbackUrl('https://hooks.example.com/a?b=1')?.hostname).toBe('hooks.example.com')
	})

	it.each([
		'http://hooks.example.com/a',
		'https://user:pass@hooks.example.com/a',
		'https://localhost/a',
		'https://intranet/a',
		'https://127.0.0.1/a',
		// The URL parser turns both of these into 127.0.0.1.
		'https://2130706433/a',
		'https://0x7f.1/a',
		'https://10.0.0.8/a',
		'https://[::1]/a',
		'https://printer.local/a',
		'https://db.internal/a',
		'https://localhost./a',
		'https://db.internal./a',
		'not a url',
	])('refuses %s', (url) => {
		expect(parseCallbackUrl(url)).toBeNull()
	})
})

describe('grantSubscriptionTtl', () => {
	it('grants the default when nothing is suggested, and never no expiry', () => {
		expect(grantSubscriptionTtl(undefined)).toBe(SUBSCRIPTION_TTL_DEFAULT_MS)
		expect(grantSubscriptionTtl(null)).toBe(SUBSCRIPTION_TTL_MAX_MS)
	})

	it('clamps a suggestion to its bounds', () => {
		expect(grantSubscriptionTtl(1)).toBe(SUBSCRIPTION_TTL_MIN_MS)
		expect(grantSubscriptionTtl(5 * 60_000)).toBe(5 * 60_000)
		expect(grantSubscriptionTtl(Number.MAX_SAFE_INTEGER)).toBe(SUBSCRIPTION_TTL_MAX_MS)
	})
})

describe('deriveSubscriptionId', () => {
	const key = {
		userId: 'user_max',
		url: 'https://hooks.example.com/a',
		args: { boardId: 'board', label: 'design crits', agentName: null },
	}

	it('is the same for the same owner, url and arguments', async () => {
		expect(await deriveSubscriptionId(key)).toBe(await deriveSubscriptionId({ ...key }))
		expect(await deriveSubscriptionId(key)).toMatch(/^sub_[0-9a-f]{32}$/)
	})

	it('differs when any part of the key does', async () => {
		const ids = await Promise.all([
			deriveSubscriptionId(key),
			deriveSubscriptionId({ ...key, userId: 'user_alice' }),
			deriveSubscriptionId({ ...key, url: 'https://hooks.example.com/b' }),
			deriveSubscriptionId({ ...key, args: { ...key.args, boardId: 'other' } }),
			deriveSubscriptionId({ ...key, args: { ...key.args, label: 'respond to comments' } }),
			deriveSubscriptionId({ ...key, args: { ...key.args, agentName: 'Helper' } }),
		])
		expect(new Set(ids).size).toBe(ids.length)
	})
})

describe('subscriptions', () => {
	it('stops being readable once it expires, and is then collected', () => {
		const sql = makeSql()
		insertSubscription(sql, subscription())
		expect(getSubscription(sql, 'sub_a', 9_999)).toEqual(subscription())
		expect(getSubscription(sql, 'sub_a', 10_000)).toBeNull()
		expect(listSubscriptions(sql, 10_000)).toEqual([])

		deleteExpiredSubscriptions(sql, 10_000)
		expect(listSubscriptions(sql, 0)).toEqual([])
	})

	it('a refresh replaces the secret and the grant, and clears a failing state', () => {
		const sql = makeSql()
		insertSubscription(sql, subscription())
		recordDeliveryOutcome(sql, 'sub_a', { ok: false, at: 2_000, error: 'http_5xx' })
		recordDeliveryOutcome(sql, 'sub_a', { ok: false, at: 3_000, error: 'timeout' })
		// failedSince is when it began to fail, not the latest failure.
		expect(getSubscription(sql, 'sub_a', 0)).toMatchObject({
			lastError: 'timeout',
			failedSince: 2_000,
		})

		refreshSubscription(sql, 'sub_a', { secret: 'whsec_new', expiresAt: 20_000, agentClient: null })
		expect(getSubscription(sql, 'sub_a', 15_000)).toEqual(
			subscription({ secret: 'whsec_new', expiresAt: 20_000, agentClient: null })
		)
	})

	it('counts an owner’s live subscriptions only', () => {
		const sql = makeSql()
		insertSubscription(sql, subscription({ id: 'sub_a' }))
		insertSubscription(sql, subscription({ id: 'sub_b', expiresAt: 500 }))
		insertSubscription(sql, subscription({ id: 'sub_c', ownerUserId: 'user_alice' }))
		expect(countSubscriptionsForOwner(sql, 'user_max', 1_000)).toBe(1)
	})
})

describe('claimCommentMentions', () => {
	it('claims each mention of a live subscription once, however often the comment drains', () => {
		const sql = makeSql()
		insertSubscription(sql, subscription({ id: 'sub_a' }))
		insertSubscription(sql, subscription({ id: 'sub_b' }))

		const first = claimCommentMentions(sql, [mentioning('comment:1', 'sub_a')], 1_000)
		expect(first.map((c) => [c.subscription.id, c.commentId])).toEqual([['sub_a', 'comment:1']])

		// The comment is edited to mention a second agent: only the new mention is delivered.
		const second = claimCommentMentions(sql, [mentioning('comment:1', 'sub_a', 'sub_b')], 1_000)
		expect(second.map((c) => [c.subscription.id, c.commentId])).toEqual([['sub_b', 'comment:1']])
	})

	it('skips what should not reach an agent', () => {
		const sql = makeSql()
		insertSubscription(sql, subscription({ id: 'sub_a' }))
		insertSubscription(sql, subscription({ id: 'sub_old', expiresAt: 500 }))

		const fromAgent = {
			...mentioning('comment:agent', 'sub_a'),
			meta: { [MCP_AGENT_COMMENT_META_KEY]: { id: 'mcp-agent:1', name: 'Claude', client: null } },
		}
		const comments = [
			{ ...mentioning('comment:deleted', 'sub_a'), isDeleted: true },
			fromAgent,
			mentioning('comment:expired', 'sub_old'),
			mentioning('comment:unknown', 'sub_nope'),
			// A person's user id is not a subscription.
			{
				...mentioning('comment:person'),
				body: { type: 'mention', attrs: { id: 'sub_a' } },
			},
		]
		expect(claimCommentMentions(sql, comments, 1_000)).toEqual([])
	})

	it('remembers its claims when the subscription ends and comes back under the same id', () => {
		const sql = makeSql()
		insertSubscription(sql, subscription())
		claimCommentMentions(sql, [mentioning('comment:1', 'sub_a')], 1_000)

		deleteSubscription(sql, 'sub_a')
		insertSubscription(sql, subscription())
		expect(claimCommentMentions(sql, [mentioning('comment:1', 'sub_a')], 1_000)).toEqual([])

		deleteExpiredSubscriptions(sql, 10_000)
		insertSubscription(sql, subscription({ expiresAt: 20_000 }))
		expect(claimCommentMentions(sql, [mentioning('comment:1', 'sub_a')], 11_000)).toEqual([])
	})
})

describe('getDisplayLabels', () => {
	it('numbers the later of one owner’s agents that share a name and a label', () => {
		const labels = getDisplayLabels([
			subscription({ id: 'sub_a' }),
			subscription({ id: 'sub_b' }),
			subscription({ id: 'sub_c', label: 'respond to comments' }),
			subscription({ id: 'sub_d', ownerUserId: 'user_alice' }),
			subscription({ id: 'sub_e', agentName: 'Claude' }),
		])
		expect(Object.fromEntries(labels)).toEqual({
			sub_a: 'design crits',
			sub_b: 'design crits 2',
			sub_c: 'respond to comments',
			sub_d: 'design crits',
			sub_e: 'design crits',
		})
	})
})
