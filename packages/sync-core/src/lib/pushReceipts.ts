import { onTransactionAbort } from '@tldraw/state'
import type { UnknownRecord } from '@tldraw/store'
import { uniqueId } from '@tldraw/utils'
import type { TLConnectRequest } from './protocol'
import type { SessionStateSnapshot } from './TLSocketRoom'
import type { RoomSnapshot } from './TLSyncRoom'
import type { TLSyncStorage, TLSyncStorageTransaction } from './TLSyncStorage'

// A crashed client may never release its last receipt.
export const MAX_PUSH_RECEIPTS = 4096

function isId(id: unknown): id is string {
	return typeof id === 'string' && id.length > 0 && id.length <= 256
}

function isEpoch(epoch: unknown): epoch is string {
	return isId(epoch) && epoch.length <= 128 && !epoch.includes('.')
}

function isClock(clock: unknown): clock is number {
	return typeof clock === 'number' && Number.isSafeInteger(clock) && clock >= 0
}

export function readReceipts(snapshot: RoomSnapshot): NonNullable<RoomSnapshot['pushReceipts']> {
	const history = snapshot.pushReceipts
	if (!history || !isEpoch(history.epoch) || !Array.isArray(history.entries)) {
		return { epoch: uniqueId(), entries: [] }
	}
	const entries = history.entries
		.slice(-MAX_PUSH_RECEIPTS)
		.filter((entry) => Array.isArray(entry) && isId(entry[0]) && isClock(entry[1]))
	return {
		epoch: entries.length === history.entries.length ? history.epoch : uniqueId(),
		entries,
	}
}

export class MemoryPushReceipts {
	private epoch: string
	private nextOrder = 0
	private entries = new Map<string, { clock: number; order: number }>()

	constructor(snapshot: RoomSnapshot) {
		const history = readReceipts(snapshot)
		this.epoch = history.epoch
		for (const [id, clock] of history.entries) {
			this.entries.set(id, { clock, order: this.nextOrder++ })
		}
	}

	getSnapshot() {
		const entries = Array.from(this.entries, ([id, entry]): [string, number] => [id, entry.clock])
		return { epoch: this.epoch, entries }
	}

	get(id?: string) {
		return { epoch: this.epoch, clientClock: id ? this.entries.get(id)?.clock : undefined }
	}

	set(id: string, clock: number | null) {
		const entry = this.entries.get(id)
		if (clock === null) {
			if (!entry) return
			this.entries.delete(id)
			onTransactionAbort(() => {
				// Reinsertion alone would change which receipt gets evicted next.
				this.entries.set(id, entry)
				this.entries = new Map([...this.entries].sort((a, b) => a[1].order - b[1].order))
			})
			return
		}
		if (entry) {
			const previous = entry.clock
			entry.clock = clock
			onTransactionAbort(() => {
				entry.clock = previous
			})
			return
		}
		this.entries.set(id, { clock, order: this.nextOrder++ })
		onTransactionAbort(() => this.entries.delete(id))
		if (this.entries.size <= MAX_PUSH_RECEIPTS) return

		const oldest = this.entries.entries().next().value!
		const epoch = this.epoch
		this.entries.delete(oldest[0])
		if (oldest[0].startsWith(epoch + '.')) this.epoch = uniqueId()
		onTransactionAbort(() => {
			this.epoch = epoch
			this.entries = new Map([oldest, ...this.entries])
		})
	}
}

export function connectWithReceipts<R extends UnknownRecord>(
	txn: TLSyncStorageTransaction<R>,
	{ nextClientClock, previousReceiptId }: TLConnectRequest
) {
	if (!isClock(nextClientClock) || !txn.getPushReceipt || !txn.setPushReceipt) return
	const previous = isId(previousReceiptId) ? previousReceiptId : undefined
	const { epoch, clientClock } = txn.getPushReceipt(previous)
	if (!isEpoch(epoch)) throw new Error('Invalid push receipt epoch')
	// Clients can't choose the key their pushes write or their pings release.
	const pushReceiptId = `${epoch}.${uniqueId()}`
	if (previous) {
		if (isClock(clientClock) && clientClock < nextClientClock) {
			return { pushReceiptId, lastProcessedClientClock: clientClock }
		}
		// A missing entry proves non-delivery only if nothing has been evicted
		// from this ID's epoch. A retained receipt works even after the epoch changes.
		if (clientClock === undefined && previous.startsWith(epoch + '.')) {
			return { pushReceiptId, lastProcessedClientClock: -1 }
		}
	}
	return { pushReceiptId }
}

export function resumePushHistory<R extends UnknownRecord>(
	storage: TLSyncStorage<R>,
	history: SessionStateSnapshot['pushHistory']
) {
	if (!history || !isId(history.receiptId) || !isClock(history.nextClientClock)) return
	// Socket attachments are debounced. The database may contain a later push.
	const { receiptId, nextClientClock } = history
	return storage.transaction((txn) => {
		if (!txn.getPushReceipt || !txn.setPushReceipt) return
		const { clientClock } = txn.getPushReceipt(receiptId)
		return { receiptId, nextClientClock: Math.max(nextClientClock, (clientClock ?? -1) + 1) }
	}).result
}

export function releasePushReceipt<R extends UnknownRecord>(
	storage: TLSyncStorage<R>,
	id: string,
	clock: number
) {
	storage.transaction((txn) => {
		if (txn.getPushReceipt?.(id).clientClock === clock) txn.setPushReceipt?.(id, null)
	})
}
