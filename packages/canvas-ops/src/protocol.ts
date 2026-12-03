// What callers of `apply_ops` share, with no zod: the request, the batch key's `document.meta` entry,
// and the op schema as JSON schema. The sync worker gets these through @tldraw/dotcom-shared.
export { CANVAS_OPS_BATCH_JSON_SCHEMA } from './canvasOpsJsonSchema'

/** What an MCP tool asks the caller's open tab to work out. Tabs are the only way these get done. */
export interface TabRenderApplyOpsRequest {
	mode: 'apply_ops'
	/** Validated by the tab, which owns the op vocabulary. */
	ops: unknown[]
	/** Which page the agent means. Absent means whichever page the tab is on. */
	page?: { kind: 'ordinal'; ordinal: number } | { kind: 'id'; id: string }
	/**
	 * `userId` comes from the verified token, never from the agent. No `runId` scopes `{ created }`
	 * refs to this batch. `batchKey` is the agent's name for the batch: the file object runs a keyed
	 * batch at most once, and the tab records the key at `getBatchKeyMetaEntry` in the same commit.
	 */
	attribution: { userId: string; runId?: string; batchKey?: string }
}

const BATCH_KEY_META_PREFIX = 'agentBatchKey:'

/**
 * The `document.meta` entry a tab writes with a keyed batch, which tells the file object the batch
 * reached the server. Per user, since agents pick their own keys; JSON, so a ':' in either part can't
 * make two pairs collide.
 */
export function getBatchKeyMetaEntry(userId: string, batchKey: string) {
	return BATCH_KEY_META_PREFIX + JSON.stringify([userId, batchKey])
}
