import { RecordsDiff, UnknownRecord } from '@tldraw/store'

/** @public */
export interface TLHistoryMark {
	type: 'stop'
	id: string
}

/** @public */
export interface TLHistoryDiff<R extends UnknownRecord> {
	type: 'diff'
	diff: RecordsDiff<R>
}

/** @public */
export type TLHistoryEntry<R extends UnknownRecord> = TLHistoryMark | TLHistoryDiff<R>

/** @public */
export interface TLHistoryBatchOptions {
	/**
	 * How should this change interact with the history stack?
	 * - record: Add to the undo stack and clear the redo stack
	 * - record-preserveRedoStack: Add to the undo stack but do not clear the redo stack
	 * - ignore: Do not add to the undo stack or the redo stack
	 */
	history?: 'record' | 'record-preserveRedoStack' | 'ignore'
}

/**
 * An interaction whose changes are checked as a whole when it ends. See {@link Editor.startDraft}.
 *
 * @public
 */
export interface TLDraft {
	/** The history mark the draft started at. It is a normal mark, so `bailToMark` and `squashToMark` work with it. */
	readonly markId: string
	/**
	 * Check the draft's changes and close it. If the check rejects them, rewind to the draft's
	 * start and emit `draft-rejected`.
	 *
	 * @returns true if the changes are kept. False if they were rewound, or if the draft was already closed.
	 */
	commit(): boolean
	/** Rewind to the draft's start without a check, and close the draft. */
	cancel(): void
}
