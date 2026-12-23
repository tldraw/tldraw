import { createEmptyRecordsDiff, IdOf, RecordsDiff, Store, UnknownRecord } from '@tldraw/store'
import { isEqual } from '@tldraw/utils'
import {
	applyObjectDiff,
	diffRecord,
	getNetworkDiff,
	NetworkDiff,
	RecordOp,
	RecordOpType,
} from './diff'
import type { TLPushRequest } from './protocol'

export interface InterruptedPushes<R extends UnknownRecord> {
	receiptId: string
	firstClock: number
	lastClock: number
	pushes: { clientClock: number; diff: NetworkDiff<R> }[] | null
	unsent: RecordsDiff<R>
}

export function interruptPushes<R extends UnknownRecord>(
	receiptId: string,
	pending: TLPushRequest<R>[],
	unsent: RecordsDiff<R> | undefined
): InterruptedPushes<R> | undefined {
	const pushes = []
	for (const { diff, clientClock } of pending) {
		if (diff) pushes.push({ diff, clientClock })
	}
	if (!pushes.length) return
	return {
		receiptId,
		firstClock: pushes[0].clientClock,
		lastClock: pushes.at(-1)!.clientClock,
		// A single document push cannot be partially confirmed.
		pushes: pushes.length > 1 ? pushes : null,
		unsent: unsent ?? createEmptyRecordsDiff<R>(),
	}
}

function applyRecordOp<R extends UnknownRecord>(record: R | undefined, op: RecordOp<R>) {
	if (op[0] === RecordOpType.Put) return op[1]
	if (op[0] === RecordOpType.Patch && record) return applyObjectDiff(record, op[1])
	return undefined
}

export function getReconnectDiff<R extends UnknownRecord>(
	store: Store<R>,
	stash: RecordsDiff<R>,
	previous: InterruptedPushes<R> | undefined,
	clock: number | undefined,
	corrections?: WeakMap<RecordOp<R>, R>
): NetworkDiff<R> | null | 'unknown' {
	if (!previous) return getNetworkDiff(stash)
	if (
		clock === undefined ||
		!Number.isSafeInteger(clock) ||
		clock < -1 ||
		clock > previous.lastClock
	) {
		return 'unknown'
	}
	if (clock < previous.firstClock) return getNetworkDiff(stash)
	// An offline undo can disappear from the stash, yet still need to undo an
	// edit that the room processed.
	if (clock === previous.lastClock) return getNetworkDiff(previous.unsent)

	// The client has not hydrated yet. Compare its state after the processed
	// prefix with its current state so canceled edits stay canceled.
	const pushes = previous.pushes!
	if (!pushes.some((push) => push.clientClock === clock)) return 'unknown'
	const replay = getNetworkDiff(previous.unsent) ?? {}
	const projected = new Map<IdOf<R>, R | undefined>()
	for (const { clientClock, diff } of pushes) {
		if (clientClock <= clock) continue
		for (const id in diff) {
			const key = id as IdOf<R>
			if (projected.has(key)) continue
			const base = stash.added[key]
				? undefined
				: (stash.updated[key]?.[0] ??
					stash.removed[key] ??
					(store.unsafeGetWithoutCapture(key) as R | undefined))
			projected.set(key, base)
		}
	}
	for (const { clientClock, diff } of pushes) {
		if (clientClock > clock) break
		for (const id in diff) {
			const key = id as IdOf<R>
			if (!projected.has(key)) continue
			const op = diff[id]
			projected.set(key, corrections?.get(op) ?? applyRecordOp(projected.get(key), op))
		}
	}
	for (const [id, before] of projected) {
		const after = store.unsafeGetWithoutCapture(id) as R | undefined
		if (before && after) {
			const patch = diffRecord(before, after)
			if (patch) replay[id] = [RecordOpType.Patch, patch]
			else delete replay[id]
		} else if (after) replay[id] = [RecordOpType.Put, after]
		else if (before) replay[id] = [RecordOpType.Remove]
		else delete replay[id]
	}
	return replay
}

export class ReplayedEdits<R extends UnknownRecord> {
	pending?: WeakMap<RecordOp<R>, R>
	private queued?: Map<string, R>
	private bases?: Map<IdOf<R>, R | null>

	clear() {
		this.pending = undefined
		this.queued = undefined
		this.bases = undefined
	}

	// A validator can change an append offset. A handler can prevent a delete.
	// Later edits are relative to what the store actually kept.
	remember(
		op: RecordOp<R>,
		proposed: R | undefined,
		stored: R | undefined,
		mode: 'pending' | 'queued'
	) {
		if (!stored || stored === proposed || isEqual(stored, proposed)) {
			this.pending?.delete(op)
		} else if (mode === 'queued') {
			this.queued ??= new Map()
			this.queued.set(stored.id, stored)
		} else {
			this.pending ??= new WeakMap()
			this.pending.set(op, stored)
		}
	}

	sent(diff?: NetworkDiff<R>) {
		if (diff && this.queued) {
			this.pending ??= new WeakMap()
			for (const [id, record] of this.queued) {
				if (diff[id]) this.pending.set(diff[id], record)
			}
		}
		this.queued = undefined
		this.bases = undefined
	}

	// A peer can change the base of a queued edit. Keep its original wire
	// operation until another local edit touches the same record.
	rememberBases(store: Store<R>, unsent: RecordsDiff<R>) {
		this.bases = undefined
		this.queued = undefined
		for (const entries of [unsent.added, unsent.updated, unsent.removed]) {
			for (const id in entries) {
				const key = id as IdOf<R>
				const before = store.unsafeGetWithoutCapture(key) as R | undefined
				if (before === (unsent.updated[key]?.[0] ?? unsent.removed[key])) continue
				this.bases ??= new Map()
				this.bases.set(key, before ?? null)
			}
		}
	}

	refresh(change: RecordsDiff<R>, unsent: RecordsDiff<R>) {
		if (!this.bases && !this.queued) return
		for (const entries of [change.added, change.updated, change.removed]) {
			for (const id in entries) {
				const key = id as IdOf<R>
				this.queued?.delete(id)
				const before = this.bases?.get(key)
				if (before === undefined) continue
				this.bases?.delete(key)
				if (!before) {
					delete unsent.updated[key]
					delete unsent.removed[key]
				} else if (unsent.removed[key]) {
					unsent.removed[key] = before
				} else if (unsent.added[key]) {
					unsent.updated[key] = [before, unsent.added[key]]
					delete unsent.added[key]
				} else {
					unsent.updated[key][0] = before
				}
			}
		}
	}
}
