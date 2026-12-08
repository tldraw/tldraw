import {
	DB,
	MCP_SUBSCRIPTION_MENTION_ID_PREFIX,
	McpAgentClient,
	extractMentionIds,
	getMcpAgentFromCommentMeta,
	isMcpSubscriptionMentionId,
} from '@tldraw/dotcom-shared'
import { McpAgentSql } from './mcpAgentStorage'
import { base64ToArrayBuffer } from './utils/base64'
import { sha256 } from './utils/hash'

// Webhook subscriptions to a board's events, from the MCP events extension
// (https://modelcontextprotocol.io/extensions/events/overview), in the board's durable object.

export const COMMENT_MENTION_EVENT_NAME = 'comment.mention'

export const SUBSCRIPTION_LABEL_MAX_LENGTH = 40
/** Per owner, per board. Each is a row in the @-picker, so more than a handful is noise anyway. */
export const MAX_SUBSCRIPTIONS_PER_OWNER = 10

// The grant is always finite: an agent that goes away without unsubscribing stops being mentionable
// when it lapses, and nothing else collects it.
export const SUBSCRIPTION_TTL_DEFAULT_MS = 60 * 60_000
export const SUBSCRIPTION_TTL_MIN_MS = 60_000
export const SUBSCRIPTION_TTL_MAX_MS = 24 * 60 * 60_000

/** The `lastError` categories the spec allows; nothing of the endpoint's own response. */
export type WebhookDeliveryError =
	| 'connection_refused'
	| 'timeout'
	| 'tls_error'
	| 'http_4xx'
	| 'http_5xx'
	| 'challenge_failed'

export interface McpEventSubscription {
	id: string
	ownerUserId: string
	url: string
	secret: string
	label: string
	agentName: string
	agentClient: McpAgentClient | null
	createdAt: number
	expiresAt: number
	lastDeliveryAt: number | null
	lastError: WebhookDeliveryError | null
	failedSince: number | null
}

export function ensureMcpEventTables(sql: McpAgentSql) {
	sql.exec(
		`CREATE TABLE IF NOT EXISTS mcp_event_subscription (
			id TEXT PRIMARY KEY,
			ownerUserId TEXT NOT NULL,
			url TEXT NOT NULL,
			secret TEXT NOT NULL,
			label TEXT NOT NULL,
			agentName TEXT NOT NULL,
			agentClient TEXT,
			createdAt INTEGER NOT NULL,
			expiresAt INTEGER NOT NULL,
			lastDeliveryAt INTEGER,
			lastError TEXT,
			failedSince INTEGER
		)`
	)
	// A comment's edits drain it again; this is what keeps a mention to one delivery. Rows outlive
	// their subscription on purpose: its id is derived, so one that lapses and resubscribes is the
	// same id, and would otherwise be sent every old mention again as those comments are edited.
	sql.exec(
		`CREATE TABLE IF NOT EXISTS mcp_event_delivery (
			subscriptionId TEXT NOT NULL,
			commentId TEXT NOT NULL,
			PRIMARY KEY (subscriptionId, commentId)
		)`
	)
}

/** The arguments of a `comment.mention` subscription, which with the owner and url are its identity. */
export interface CommentMentionArguments {
	boardId: string
	label: string
	agentName: string | null
}

/**
 * The subscription's id, deterministic over `(principal, url, name, arguments)` as the spec
 * requires: a refresh or an unsubscribe names the subscription by sending the same four again.
 */
export async function deriveSubscriptionId(key: {
	userId: string
	url: string
	args: CommentMentionArguments
}): Promise<string> {
	const { boardId, label, agentName } = key.args
	const canonical = JSON.stringify([
		key.userId,
		key.url,
		COMMENT_MENTION_EVENT_NAME,
		boardId,
		label,
		agentName,
	])
	return `sub_${(await sha256(canonical)).slice(0, 32)}`
}

export function subscriptionMentionId(subscriptionId: string) {
	return `${MCP_SUBSCRIPTION_MENTION_ID_PREFIX}${subscriptionId}`
}

/** The bytes of a Standard Webhooks secret (`whsec_` + base64 of 24 to 64 bytes), or null. */
export function parseWebhookSecret(secret: unknown): Uint8Array<ArrayBuffer> | null {
	if (typeof secret !== 'string' || !secret.startsWith('whsec_')) return null
	const encoded = secret.slice('whsec_'.length)
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null
	let bytes: Uint8Array<ArrayBuffer>
	try {
		bytes = new Uint8Array(base64ToArrayBuffer(encoded))
	} catch {
		return null
	}
	return bytes.length >= 24 && bytes.length <= 64 ? bytes : null
}

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa']

/**
 * Whether we will POST to `value`. A Worker cannot resolve a name and connect to the address it
 * checked, as the spec asks, so this refuses what it can see: anything but https, credentials, IP
 * literals and names that only resolve inside a network. Deliveries also never follow redirects.
 */
export function parseCallbackUrl(value: unknown): URL | null {
	if (typeof value !== 'string' || value.length > 2048) return null
	let url: URL
	try {
		url = new URL(value)
	} catch {
		return null
	}
	if (url.protocol !== 'https:' || url.username || url.password) return null
	// A fully qualified name's trailing dot would walk past every check below.
	const host = url.hostname.toLowerCase().replace(/\.$/, '')
	// IPv6 literals are bracketed; an IPv4 one is all digits and dots once the URL parser has
	// normalized forms like 0x7f.1 and 2130706433.
	if (host.startsWith('[') || /^[\d.]+$/.test(host)) return null
	if (!host.includes('.') || host === 'localhost') return null
	if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null
	return url
}

/** The lifetime to grant for a suggested `ttlMs`: absent is the default, null (no expiry) the most. */
export function grantSubscriptionTtl(ttlMs: number | null | undefined): number {
	if (ttlMs === undefined) return SUBSCRIPTION_TTL_DEFAULT_MS
	if (ttlMs === null) return SUBSCRIPTION_TTL_MAX_MS
	return Math.min(SUBSCRIPTION_TTL_MAX_MS, Math.max(SUBSCRIPTION_TTL_MIN_MS, Math.floor(ttlMs)))
}

const COLUMNS =
	'id, ownerUserId, url, secret, label, agentName, agentClient, createdAt, expiresAt, lastDeliveryAt, lastError, failedSince'

export function deleteExpiredSubscriptions(sql: McpAgentSql, now: number) {
	sql.exec('DELETE FROM mcp_event_subscription WHERE expiresAt <= ?', now)
}

export function getSubscription(
	sql: McpAgentSql,
	id: string,
	now: number
): McpEventSubscription | null {
	const rows = sql
		.exec(`SELECT ${COLUMNS} FROM mcp_event_subscription WHERE id = ? AND expiresAt > ?`, id, now)
		.toArray() as McpEventSubscription[]
	return rows[0] ?? null
}

/** Oldest first, so a label's numbering (see {@link getDisplayLabels}) doesn't shift as others join. */
export function listSubscriptions(sql: McpAgentSql, now: number): McpEventSubscription[] {
	return sql
		.exec(
			`SELECT ${COLUMNS} FROM mcp_event_subscription WHERE expiresAt > ? ORDER BY createdAt, id`,
			now
		)
		.toArray() as McpEventSubscription[]
}

export function countSubscriptionsForOwner(sql: McpAgentSql, ownerUserId: string, now: number) {
	const rows = sql
		.exec(
			'SELECT COUNT(*) AS count FROM mcp_event_subscription WHERE ownerUserId = ? AND expiresAt > ?',
			ownerUserId,
			now
		)
		.toArray() as { count: number }[]
	return Number(rows[0]?.count ?? 0)
}

export function insertSubscription(sql: McpAgentSql, subscription: McpEventSubscription) {
	const s = subscription
	sql.exec(
		`INSERT OR REPLACE INTO mcp_event_subscription (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		s.id,
		s.ownerUserId,
		s.url,
		s.secret,
		s.label,
		s.agentName,
		s.agentClient,
		s.createdAt,
		s.expiresAt,
		s.lastDeliveryAt,
		s.lastError,
		s.failedSince
	)
}

/** A refresh: the secret and the grant are replaced, and a successful one clears a failing state. */
export function refreshSubscription(
	sql: McpAgentSql,
	id: string,
	{
		secret,
		expiresAt,
		agentClient,
	}: { secret: string; expiresAt: number; agentClient: McpAgentClient | null }
) {
	sql.exec(
		'UPDATE mcp_event_subscription SET secret = ?, expiresAt = ?, agentClient = ?, lastError = NULL, failedSince = NULL WHERE id = ?',
		secret,
		expiresAt,
		agentClient,
		id
	)
}

export function deleteSubscription(sql: McpAgentSql, id: string) {
	sql.exec('DELETE FROM mcp_event_subscription WHERE id = ?', id)
}

/** True the first time a comment's mention of a subscription is seen, and never again. */
function claimDelivery(sql: McpAgentSql, subscriptionId: string, commentId: string) {
	const seen = sql
		.exec(
			'SELECT 1 FROM mcp_event_delivery WHERE subscriptionId = ? AND commentId = ?',
			subscriptionId,
			commentId
		)
		.toArray()
	if (seen.length) return false
	sql.exec(
		'INSERT INTO mcp_event_delivery (subscriptionId, commentId) VALUES (?, ?)',
		subscriptionId,
		commentId
	)
	return true
}

/**
 * The mentions of live subscriptions in `comments` that have not been delivered yet, each claimed as
 * it is returned. Synchronous on purpose: an edit can drain a comment again while the first drain's
 * deliveries are still in flight.
 *
 * Who wrote the comment is not checked here; see the caller.
 */
export function claimCommentMentions(
	sql: McpAgentSql,
	comments: Pick<DB['comment'], 'id' | 'body' | 'meta' | 'isDeleted'>[],
	now: number
): Array<{ subscription: McpEventSubscription; commentId: string }> {
	const claimed: Array<{ subscription: McpEventSubscription; commentId: string }> = []
	for (const comment of comments) {
		// An agent's own comment can't mention one (see resolveCommentMentions); refused here too, so
		// that two agents can never set each other off.
		if (comment.isDeleted || getMcpAgentFromCommentMeta(comment.meta)) continue
		for (const mentionId of extractMentionIds(comment.body)) {
			if (!isMcpSubscriptionMentionId(mentionId)) continue
			const subscription = getSubscription(
				sql,
				mentionId.slice(MCP_SUBSCRIPTION_MENTION_ID_PREFIX.length),
				now
			)
			if (!subscription || !claimDelivery(sql, subscription.id, comment.id)) continue
			claimed.push({ subscription, commentId: comment.id })
		}
	}
	return claimed
}

export function recordDeliveryOutcome(
	sql: McpAgentSql,
	id: string,
	outcome: { ok: true; at: number } | { ok: false; at: number; error: WebhookDeliveryError }
) {
	if (outcome.ok) {
		sql.exec(
			'UPDATE mcp_event_subscription SET lastDeliveryAt = ?, lastError = NULL, failedSince = NULL WHERE id = ?',
			outcome.at,
			id
		)
	} else {
		sql.exec(
			'UPDATE mcp_event_subscription SET lastError = ?, failedSince = COALESCE(failedSince, ?) WHERE id = ?',
			outcome.error,
			outcome.at,
			id
		)
	}
}

/**
 * What to call each subscription where two of one owner's agents share a name and a label, which
 * two webhook urls allow: the later ones are numbered, "design crits 2".
 */
export function getDisplayLabels(subscriptions: McpEventSubscription[]): Map<string, string> {
	const seen = new Map<string, number>()
	const labels = new Map<string, string>()
	for (const s of subscriptions) {
		const key = JSON.stringify([s.ownerUserId, s.agentName.toLowerCase(), s.label.toLowerCase()])
		const count = (seen.get(key) ?? 0) + 1
		seen.set(key, count)
		labels.set(s.id, count === 1 ? s.label : `${s.label} ${count}`)
	}
	return labels
}
