/// <reference types="@cloudflare/workers-types" />

import { DurableObject } from 'cloudflare:workers'

/**
 * Which session objects hold a given canvasId.
 *
 * Canvas data lives in the TldrawMCP object of the MCP session that drew it, and nothing
 * outside that session knows its id. The canvasId is the one value a host keeps in its
 * chat history, so this index lets a later reader (the authed MCP app migrating old
 * canvases, through `LegacyCanvasExport`) find the data from the canvasId alone.
 *
 * One object per canvasId (`idFromName(canvasId)`), each holding the hex ids of the
 * session objects that saved it. canvasIds are 8 random characters, unique only within a
 * session, so one id can map to several sessions.
 */
export class CanvasIndex extends DurableObject<unknown> {
	constructor(ctx: DurableObjectState, env: unknown) {
		super(ctx, env)
		this.ctx.storage.sql.exec(
			`CREATE TABLE IF NOT EXISTS sessions (object_id TEXT PRIMARY KEY, indexed_at INTEGER)`
		)
	}

	add(objectId: string): void {
		this.ctx.storage.sql.exec(
			`INSERT INTO sessions (object_id, indexed_at) VALUES (?, ?) ON CONFLICT (object_id) DO NOTHING`,
			objectId,
			Date.now()
		)
	}

	list(): string[] {
		return this.ctx.storage.sql
			.exec(`SELECT object_id FROM sessions ORDER BY indexed_at`)
			.toArray()
			.map((row) => row.object_id as string)
	}

	/** Drops a session that no longer holds the canvas, and the whole object once it is empty. */
	async remove(objectId: string): Promise<void> {
		this.ctx.storage.sql.exec(`DELETE FROM sessions WHERE object_id = ?`, objectId)
		const remaining = this.ctx.storage.sql.exec(`SELECT COUNT(*) AS n FROM sessions`).one()
		if ((remaining.n as number) === 0) await this.ctx.storage.deleteAll()
	}
}

/** Model-supplied canvasIds are free text; bound them before they name an object. */
export function isIndexableCanvasId(canvasId: string): boolean {
	return canvasId.length > 0 && canvasId.length <= 128
}

export function canvasIndexStub(ns: DurableObjectNamespace<CanvasIndex>, canvasId: string) {
	return ns.get(ns.idFromName(canvasId))
}
