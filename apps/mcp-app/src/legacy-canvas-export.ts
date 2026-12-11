/// <reference types="@cloudflare/workers-types" />

import { WorkerEntrypoint } from 'cloudflare:workers'
import { canvasIndexStub, isIndexableCanvasId, type CanvasIndex } from './canvas-index'
import type { TldrawMCP } from './worker'

/** A canvas's latest checkpoint as one session object holds it. */
export interface LegacyCanvasCheckpoint {
	checkpointId: string
	/** When the checkpoint was saved, in ms since the epoch. */
	savedAt: number
	shapes: unknown[]
	assets: unknown[]
	bindings: unknown[]
}

export interface LegacyCanvas extends LegacyCanvasCheckpoint {
	/** Hex id of the TldrawMCP object (one per MCP session) the canvas was found in. */
	sessionObjectId: string
}

export interface LegacyCanvasEnv {
	MCP_OBJECT: DurableObjectNamespace<TldrawMCP>
	CANVAS_INDEX: DurableObjectNamespace<CanvasIndex>
}

/**
 * Every saved copy of a canvas, newest first. Usually one; more than one when two sessions
 * happened to generate the same canvasId, which the caller has to choose between.
 *
 * Index entries whose session no longer holds the canvas (the session expired) are
 * dropped on the way. A session that throws is not dropped: that may be transient.
 */
export async function findLegacyCanvas(
	env: LegacyCanvasEnv,
	canvasId: string
): Promise<LegacyCanvas[]> {
	if (!isIndexableCanvasId(canvasId)) return []
	const index = canvasIndexStub(env.CANVAS_INDEX, canvasId)
	const found: LegacyCanvas[] = []
	for (const objectId of await index.list()) {
		let id: DurableObjectId
		try {
			id = env.MCP_OBJECT.idFromString(objectId)
		} catch {
			await index.remove(objectId)
			continue
		}
		const checkpoint = (await env.MCP_OBJECT.get(id).exportCanvas(
			canvasId
		)) as LegacyCanvasCheckpoint | null
		if (checkpoint) {
			found.push({ sessionObjectId: objectId, ...checkpoint })
		} else {
			await index.remove(objectId)
		}
	}
	return found.sort((a, b) => b.savedAt - a.savedAt)
}

export interface BackfillResult {
	objectId: string
	canvases?: number
	error?: string
}

/**
 * Indexes the canvases of session objects that saved before the index existed. Takes
 * object ids from the Cloudflare API's object listing (scripts/backfill-canvas-index.ts).
 * Safe to repeat: index writes are idempotent.
 */
export async function backfillCanvasIndex(
	env: LegacyCanvasEnv,
	objectIds: string[]
): Promise<BackfillResult[]> {
	const results: BackfillResult[] = []
	for (const objectId of objectIds) {
		try {
			const id = env.MCP_OBJECT.idFromString(objectId)
			const canvases: number = await env.MCP_OBJECT.get(id).indexCanvases()
			results.push({ objectId, canvases })
		} catch (err) {
			results.push({ objectId, error: String(err) })
		}
	}
	return results
}

/**
 * Read access to old anonymous canvases for the authed MCP app (tldraw-internal
 * apps/public/mcp-app), which imports them into tldraw.com boards when an old chat
 * comes back with a canvasId. Not routed from fetch: only a worker with a service
 * binding to this entrypoint can call it.
 */
export class LegacyCanvasExport extends WorkerEntrypoint<LegacyCanvasEnv> {
	getCanvas(canvasId: string): Promise<LegacyCanvas[]> {
		return findLegacyCanvas(this.env, canvasId)
	}
}
