import type { TLStoreSnapshot } from '@tldraw/tlschema'
import { TLSyncErrorCloseEventReason } from './TLSyncClient'

/**
 * An error that prevents the client from syncing with the room.
 *
 * @public
 */
export class TLRemoteSyncError extends Error {
	override name = 'RemoteSyncError'

	// Error reporters must not serialize the drawing.
	#recoverySnapshot?: TLStoreSnapshot

	constructor(
		public readonly reason: TLSyncErrorCloseEventReason | string,
		recoverySnapshot?: TLStoreSnapshot
	) {
		super(`sync error: ${reason}`)
		this.#recoverySnapshot = recoverySnapshot
	}

	/**
	 * When useSync stops with PUSH_HISTORY_LOST, this is the local document before
	 * reconnect. Offer to save it before the user leaves the page. Asset URLs
	 * remain links. Session and presence records are excluded.
	 */
	getRecoverySnapshot(): TLStoreSnapshot | undefined {
		return this.#recoverySnapshot
	}
}
