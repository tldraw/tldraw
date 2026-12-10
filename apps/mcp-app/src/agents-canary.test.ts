import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { describe, expect, it } from 'vitest'

// destroyIfIdle/expireIfIdle in worker.ts lean on these agents-SDK internals.
// A bump that moves any of them must re-audit that code before shipping;
// this file turns that into a failing test instead of a silent prod regression.
const require = createRequire(import.meta.url)
const agentsDist = readFileSync(require.resolve('agents'), 'utf8')

function between(src: string, startMarker: string, endMarker: string): string {
	const start = src.indexOf(startMarker)
	if (start === -1) throw new Error(`marker not found: ${startMarker}`)
	const end = src.indexOf(endMarker, start)
	if (end === -1) throw new Error(`end marker not found after ${startMarker}: ${endMarker}`)
	return src.slice(start, end)
}

describe('agents SDK assumptions behind session idle expiry', () => {
	it('schedule() gates its callback+payload dedup query behind the idempotent option', () => {
		// schedule() itself delegates to _insertScheduleForOwner, which is where the
		// idempotent check and its dedup query actually live.
		const body = between(
			agentsDist,
			'async _insertScheduleForOwner(ownerPath, when, callback, payload, options) {',
			'async _cf_scheduleForFacet('
		)
		for (const kind of ['scheduled', 'delayed']) {
			const start =
				kind === 'scheduled' ? 'if (when instanceof Date) {' : 'if (typeof when === "number") {'
			const end =
				kind === 'scheduled' ? 'if (typeof when === "number") {' : 'if (typeof when === "string") {'
			const scheduling = between(body, start, end)
			const guarded = scheduling.match(
				/if \(options\?\.idempotent\) \{\s*const existing = this\.sql`([^`]+)`/
			)?.[1]
			expect(guarded).toContain(`WHERE type = '${kind}'`)
			expect(guarded).toContain('AND callback = ${callback}')
			expect(guarded).toContain('AND payload IS ${payloadJson}')
		}
	})

	it('checks destruction between the alarm callback and deleting its schedule row', () => {
		const alarmBody = between(
			agentsDist,
			'async _cf_runAlarmBody(',
			'await this._scheduleNextAlarm();'
		)
		const callbackAt = alarmBody.indexOf('await this._executeScheduleCallback(row)')
		const deleteAt = alarmBody.indexOf('DELETE FROM cf_agents_schedules WHERE id = ${row.id}')
		expect(callbackAt).toBeGreaterThan(-1)
		const guardAt = alarmBody.indexOf('if (this._destroyed) return;', callbackAt)
		expect(guardAt).toBeGreaterThan(callbackAt)
		expect(deleteAt).toBeGreaterThan(guardAt)
	})

	it('_scheduleNextAlarmBody short-circuits to setAlarm(now) when the destroy marker is set (so the condemn setAlarm cannot be clobbered)', () => {
		const body = between(agentsDist, 'async _scheduleNextAlarmBody() {', 'const nowMs = Date.now()')

		// setAlarm(Date.now()) can equal the running alarm's own time and get
		// dropped; TldrawMCP.alarm() moves it. If the SDK starts adding its
		// DESTROY_ALARM_DELAY_MS here, that override can go.
		expect(body).toMatch(
			/if \(await this\._hasPendingDestroy\(\)\) \{\s*await this\.ctx\.storage\.setAlarm\(Date\.now\(\)\);\s*return;\s*\}/
		)
	})

	it('the destroy marker key is cf_agents_destroy_pending and Agent.alarm() checks it before anything else, without calling super.alarm()', () => {
		expect(agentsDist).toContain('DESTROY_PENDING_KEY = "cf_agents_destroy_pending"')
		const alarm = between(agentsDist, '\tasync alarm() {', '\tasync _cf_runAlarmBody(')
		// First statement is the marker check; partyserver's alarm() (which runs
		// onStart/init) must never be reached on the condemned path.
		expect(
			alarm.trimStart().startsWith('async alarm() {\n\t\tif (await this._hasPendingDestroy())')
		).toBe(true)
		expect(alarm).not.toContain('super.alarm(')
	})
})
