import {
	atom,
	EMPTY_ARRAY,
	getValueBeforeTransaction,
	onTransactionAbort,
	transact,
} from '@tldraw/state'
import {
	createEmptyRecordsDiff,
	isRecordsDiffEmpty,
	RecordsDiff,
	reverseRecordsDiff,
	squashRecordDiffsMutable,
	Store,
	UnknownRecord,
} from '@tldraw/store'
import { exhaustiveSwitchError, noop } from '@tldraw/utils'
import { TLHistoryBatchOptions, TLHistoryEntry } from '../../types/history-types'

const HistoryRecorderState = {
	Recording: 'recording',
	RecordingPreserveRedoStack: 'recordingPreserveRedoStack',
	Paused: 'paused',
} as const
type HistoryRecorderState = (typeof HistoryRecorderState)[keyof typeof HistoryRecorderState]

/** @public */
export class HistoryManager<R extends UnknownRecord> {
	private readonly store: Store<R>

	readonly dispose: () => void

	private state: HistoryRecorderState = HistoryRecorderState.Recording
	private readonly pendingDiff = new PendingDiff<R>()
	private stacks = atom(
		'HistoryManager.stacks',
		{
			undos: stack<TLHistoryEntry<R>>(),
			redos: stack<TLHistoryEntry<R>>(),
		},
		{
			isEqual: (a, b) => a.undos === b.undos && a.redos === b.redos,
		}
	)

	private readonly annotateError: (error: unknown) => void

	constructor(opts: { store: Store<R>; annotateError?(error: unknown): void }) {
		this.store = opts.store
		this.annotateError = opts.annotateError ?? noop
		this.dispose = this.store.addHistoryInterceptor((entry, source) => {
			if (source !== 'user') return

			switch (this.state) {
				case HistoryRecorderState.Recording:
					this.pendingDiff.apply(entry.changes)
					// this interceptor runs for every store change, so skip the update when the
					// redo stack is already empty
					if (this.stacks.get().redos.length > 0) {
						this.stacks.update(({ undos }) => ({ undos, redos: stack() }))
					}
					break
				case HistoryRecorderState.RecordingPreserveRedoStack:
					this.pendingDiff.apply(entry.changes)
					break
				case HistoryRecorderState.Paused:
					break
				default:
					exhaustiveSwitchError(this.state)
			}
		})
	}

	private flushPendingDiff() {
		if (this.pendingDiff.isEmpty()) return

		const diff = this.pendingDiff.clear()
		this.stacks.update(({ undos, redos }) => ({
			undos: undos.push({ type: 'diff', diff }),
			redos,
		}))
	}

	getNumUndos() {
		return this.stacks.get().undos.length + (this.pendingDiff.isEmpty() ? 0 : 1)
	}

	getNumRedos() {
		return this.stacks.get().redos.length
	}

	/** @internal */
	private _isReplaying = false

	/** @internal */
	isReplaying() {
		return this._isReplaying
	}

	/** @internal */
	_isInBatch = false

	batch(fn: () => void, opts?: TLHistoryBatchOptions) {
		const previousState = this.state

		// we move to the new state only if we haven't explicitly paused
		if (previousState !== HistoryRecorderState.Paused && opts?.history) {
			this.state = modeToState[opts.history]
		}

		try {
			if (this._isInBatch) {
				transact(fn)
				return this
			}

			this._isInBatch = true
			try {
				transact(fn)
			} catch (error) {
				this.annotateError(error)
				throw error
			} finally {
				this._isInBatch = false
			}

			return this
		} finally {
			this.state = previousState
		}
	}

	// History
	_undo({ pushToRedoStack, toMark = undefined }: { pushToRedoStack: boolean; toMark?: string }) {
		const previousState = this.state
		const previousIsReplaying = this._isReplaying
		this.state = HistoryRecorderState.Paused
		this._isReplaying = true
		try {
			// The records and the stacks are written in one transaction. If the commit check rejects
			// the records, the stacks are put back with them.
			transact(() => {
				let { undos, redos } = this.stacks.get()

				// start by collecting the pending diff (everything since the last mark).
				// we'll accumulate the diff to undo in this variable so we can apply it atomically.
				const pendingDiff = this.pendingDiff.clear()
				const isPendingDiffEmpty = isRecordsDiffEmpty(pendingDiff)
				const diffToUndo = reverseRecordsDiff(pendingDiff)

				if (pushToRedoStack && !isPendingDiffEmpty) {
					redos = redos.push({ type: 'diff', diff: pendingDiff })
				}

				let didFindMark = false
				if (isPendingDiffEmpty) {
					// if nothing has happened since the last mark, pop any intermediate marks off the stack
					while (undos.head?.type === 'stop') {
						const mark = undos.head
						undos = undos.tail
						if (pushToRedoStack) {
							redos = redos.push(mark)
						}
						if (mark.id === toMark) {
							didFindMark = true
							break
						}
					}
				}

				if (!didFindMark) {
					loop: while (undos.head) {
						const undo = undos.head
						undos = undos.tail

						if (pushToRedoStack) {
							redos = redos.push(undo)
						}

						switch (undo.type) {
							case 'diff':
								squashRecordDiffsMutable(diffToUndo, [reverseRecordsDiff(undo.diff)])
								break
							case 'stop':
								if (!toMark) break loop
								if (undo.id === toMark) {
									didFindMark = true
									break loop
								}
								break
							default:
								exhaustiveSwitchError(undo)
						}
					}
				}

				if (!didFindMark && toMark) {
					// we didn't find the mark we were looking for — restore state and bail
					this.pendingDiff.restore(pendingDiff)
					return
				}
				this.store.applyDiff(diffToUndo, { ignoreEphemeralKeys: true })
				this.store.ensureStoreIsUsable()
				this.stacks.set({ undos, redos })
			})
		} finally {
			this._isReplaying = previousIsReplaying
			this.state = previousState
		}

		return this
	}

	undo() {
		this._undo({ pushToRedoStack: true })

		return this
	}

	redo() {
		const previousState = this.state
		const previousIsReplaying = this._isReplaying
		this.state = HistoryRecorderState.Paused
		this._isReplaying = true
		try {
			transact(() => {
				this.flushPendingDiff()

				let { undos, redos } = this.stacks.get()
				if (redos.length === 0) {
					return
				}

				// ignore any intermediate marks - this should take us to the first `diff` entry
				while (redos.head?.type === 'stop') {
					undos = undos.push(redos.head)
					redos = redos.tail
				}

				// accumulate diffs to be redone so they can be applied atomically
				const diffToRedo = createEmptyRecordsDiff<R>()

				while (redos.head) {
					const redo = redos.head
					undos = undos.push(redo)
					redos = redos.tail

					if (redo.type === 'diff') {
						squashRecordDiffsMutable(diffToRedo, [redo.diff])
					} else {
						break
					}
				}
				this.store.applyDiff(diffToRedo, { ignoreEphemeralKeys: true })
				this.store.ensureStoreIsUsable()
				this.stacks.set({ undos, redos })
			})
		} finally {
			this._isReplaying = previousIsReplaying
			this.state = previousState
		}

		return this
	}

	/**
	 * Puts the undo and redo stacks back to what they were before the open transaction.
	 *
	 * @internal
	 */
	_revertTransaction() {
		this.pendingDiff.revertTransaction()
		this.stacks.set(getValueBeforeTransaction(this.stacks))
	}

	bail() {
		this._undo({ pushToRedoStack: false })

		return this
	}

	bailToMark(id: string) {
		if (id) {
			this._undo({ pushToRedoStack: false, toMark: id })
		}

		return this
	}

	squashToMark(id: string) {
		// remove marks between head and the mark

		let top = this.stacks.get().undos
		const popped: Array<RecordsDiff<R>> = []

		while (top.head && !(top.head.type === 'stop' && top.head.id === id)) {
			if (top.head.type === 'diff') {
				popped.push(top.head.diff)
			}
			top = top.tail
		}

		if (!top.head || top.head?.id !== id) {
			console.error('Could not find mark to squash to: ', id)
			return this
		}
		if (popped.length === 0) {
			return this
		}

		const diff = createEmptyRecordsDiff<R>()
		squashRecordDiffsMutable(diff, popped.reverse())

		this.stacks.update(({ redos }) => ({
			undos: top.push({
				type: 'diff',
				diff,
			}),
			redos,
		}))

		return this
	}

	/** @internal */
	_mark(id: string) {
		transact(() => {
			this.flushPendingDiff()
			this.stacks.update(({ undos, redos }) => ({ undos: undos.push({ type: 'stop', id }), redos }))
		})
	}

	clear() {
		this.stacks.set({ undos: stack(), redos: stack() })
		this.pendingDiff.clear()
	}

	/** @internal */
	getMarkIdMatching(idSubstring: string) {
		let top = this.stacks.get().undos
		while (top.head) {
			if (top.head.type === 'stop' && top.head.id.includes(idSubstring)) {
				return top.head.id
			}
			top = top.tail
		}
		return null
	}

	/** @internal */
	debug() {
		const { undos, redos } = this.stacks.get()
		return {
			undos: stackToArray(undos),
			redos: stackToArray(redos),
			pendingDiff: this.pendingDiff.debug(),
			state: this.state as string,
		}
	}
}

const modeToState = {
	record: HistoryRecorderState.Recording,
	'record-preserveRedoStack': HistoryRecorderState.RecordingPreserveRedoStack,
	ignore: HistoryRecorderState.Paused,
} as const

class PendingDiff<R extends UnknownRecord> {
	// Not an atom, so every write registers how to undo itself. A transaction that rolls back
	// would otherwise leave its changes here, for undo and redo to replay (#11453).
	private diff = createEmptyRecordsDiff<R>()
	// False only while `diff.added` is certainly empty, which saves `apply` a lookup per record.
	private mayHaveAdded = false
	private isEmptyAtom = atom('PendingDiff.isEmpty', true)

	clear() {
		const diff = this.diff
		this.replace(createEmptyRecordsDiff<R>(), false)
		this.isEmptyAtom.set(true)
		return diff
	}

	restore(diff: RecordsDiff<R>) {
		this.replace(diff, true)
		this.isEmptyAtom.set(isRecordsDiffEmpty(diff))
	}

	private replace(diff: RecordsDiff<R>, mayHaveAdded: boolean) {
		const previous = this.diff
		const previousMayHaveAdded = this.mayHaveAdded
		this.diff = diff
		this.mayHaveAdded = mayHaveAdded
		this.registerUndo(() => {
			this.diff = previous
			this.mayHaveAdded = previousMayHaveAdded
		})
	}

	// One function per write in the open transaction, newest first. Each function undoes its
	// write, and `revertTransaction` runs them all. The first write of a new transaction starts
	// an empty list.
	private undoLog = atom<Stack<() => void>>('PendingDiff.undoLog', stack())

	registerUndo(undo: () => void) {
		onTransactionAbort(undo)
		const log = this.undoLog.__unsafe__getWithoutCapture()
		const isFirstInTransaction = getValueBeforeTransaction(this.undoLog) === log
		this.undoLog.set((isFirstInTransaction ? stack<() => void>() : log).push(undo))
	}

	/**
	 * Puts the pending diff back to what it was before the open transaction. The transaction
	 * stays open.
	 */
	revertTransaction() {
		let log = this.undoLog.__unsafe__getWithoutCapture()
		if (getValueBeforeTransaction(this.undoLog) === log) return
		while (log.head) {
			log.head()
			log = log.tail
		}
		this.undoLog.set(stack())
		this.isEmptyAtom.set(getValueBeforeTransaction(this.isEmptyAtom))
	}

	isEmpty() {
		return this.isEmptyAtom.get()
	}

	apply(diff: RecordsDiff<R>) {
		const hasAdded = hasAnyKey(diff.added)
		registerSquashUndo(this.diff, diff, this.mayHaveAdded, this)
		if (hasAdded) this.mayHaveAdded = true
		squashRecordDiffsMutable(this.diff, [diff])
		// Recomputing emptiness from the accumulated diff is O(N) (for-in over a
		// dictionary-mode object pays an O(N) key-collection prologue), and this runs on
		// every history interceptor call — e.g. every input tick while resizing many
		// shapes. Updates can never cancel out existing entries during a squash, so the
		// full recompute is only needed when the incoming diff adds or removes records.
		if (hasAdded || hasAnyKey(diff.removed)) {
			this.isEmptyAtom.set(isRecordsDiffEmpty(this.diff))
		} else if (this.isEmptyAtom.__unsafe__getWithoutCapture()) {
			this.isEmptyAtom.set(!hasAnyKey(diff.updated))
		}
	}

	debug() {
		return { diff: this.diff, isEmpty: this.isEmpty() }
	}
}

// Squashing `incoming` into `target` only touches the records `incoming` names, so keeping what
// `target` held for those is enough to undo it. Kept flat: this runs on every store change.
function registerSquashUndo<R extends UnknownRecord>(
	target: RecordsDiff<R>,
	incoming: RecordsDiff<R>,
	targetMayHaveAdded: boolean,
	pending: PendingDiff<R>
) {
	// [tuple, to]: an update of a record that has an `updated` tuple and no `added` entry only
	// overwrites the tuple's `to`, in place. This is every record on every tick of a drag.
	const overwritten: unknown[] = []
	// [id, added, updated, removed]: anything else can move the record between the three maps.
	const moved: unknown[] = []
	const keep = (id: R['id']) => {
		moved.push(id, target.added[id], target.updated[id], target.removed[id])
	}
	for (const id in incoming.added) keep(id as R['id'])
	for (const id in incoming.updated) {
		const tuple = target.updated[id as R['id']]
		if (tuple && !(targetMayHaveAdded && target.added[id as R['id']])) {
			overwritten.push(tuple, tuple[1])
		} else {
			keep(id as R['id'])
		}
	}
	for (const id in incoming.removed) keep(id as R['id'])
	if (overwritten.length === 0 && moved.length === 0) return

	pending.registerUndo(() => {
		for (let i = moved.length - 4; i >= 0; i -= 4) {
			const id = moved[i] as R['id']
			setOrDelete(target.added, id, moved[i + 1] as R | undefined)
			setOrDelete(target.updated, id, moved[i + 2] as [R, R] | undefined)
			setOrDelete(target.removed, id, moved[i + 3] as R | undefined)
		}
		for (let i = overwritten.length - 2; i >= 0; i -= 2) {
			;(overwritten[i] as [R, R])[1] = overwritten[i + 1] as R
		}
	})
}

function setOrDelete<K extends string, V>(map: Record<K, V>, key: K, value: V | undefined) {
	if (value === undefined) delete map[key]
	else map[key] = value
}

function hasAnyKey(obj: object) {
	for (const _ in obj) return true
	return false
}

type Stack<T> = StackItem<T> | EmptyStackItem<T>

function stack<T>(): Stack<T> {
	return EMPTY_STACK_ITEM as any
}

class EmptyStackItem<T> {
	readonly length = 0
	readonly head = null
	readonly tail: Stack<T> = this

	push(head: T): Stack<T> {
		return new StackItem<T>(head, this)
	}
}

const EMPTY_STACK_ITEM = new EmptyStackItem()

class StackItem<T> {
	length: number
	constructor(
		public readonly head: T,
		public readonly tail: Stack<T>
	) {
		this.length = tail.length + 1
	}

	push(head: T): Stack<T> {
		return new StackItem(head, this)
	}
}

function stackToArray<T>(stack: Stack<T>) {
	if (!stack.length) {
		return EMPTY_ARRAY
	}
	const arr: T[] = []
	while (stack.length) {
		arr.push(stack.head!)
		stack = stack.tail
	}
	return arr
}
