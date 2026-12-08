import {
	Atom,
	Reactor,
	Signal,
	atom,
	beforeTransactionCommit,
	computed,
	getValueBeforeTransaction,
	isUninitialized,
	onTransactionAbort,
	reactor,
	transact,
} from '@tldraw/state'
import {
	WeakCache,
	assert,
	filterEntries,
	getOwnProperty,
	isEqual,
	objectMapEntries,
	objectMapKeys,
	objectMapValues,
	throttleToNextFrame,
	uniqueId,
} from '@tldraw/utils'
import { AtomMap } from './AtomMap'
import { IdOf, RecordId, UnknownRecord } from './BaseRecord'
import { devFreeze } from './devFreeze'
import {
	hasAnyKey,
	isRecordsDiffEmpty,
	RecordsDiff,
	reverseRecordsDiff,
	squashRecordDiffs,
} from './RecordsDiff'
import { RecordScope } from './RecordType'
import { StoreQueries } from './StoreQueries'
import { SerializedSchema, StoreSchema } from './StoreSchema'
import { StoreSideEffects } from './StoreSideEffects'

// The value of a cached computed whose record has been deleted (see `createComputedCache`). It never
// reaches callers: `get` resolves the record's atom first, and there is none for a deleted id.
const DELETED_RECORD = Symbol('deleted record')

/**
 * Extracts the record type from a record ID type.
 *
 * @example
 * ```ts
 * type BookId = RecordId<Book>
 * type BookType = RecordFromId<BookId> // Book
 * ```
 *
 * @public
 */
export type RecordFromId<K extends RecordId<UnknownRecord>> =
	K extends RecordId<infer R> ? R : never

/**
 * A diff describing the changes to a collection.
 *
 * @example
 * ```ts
 * const diff: CollectionDiff<string> = {
 *   added: new Set(['newItem']),
 *   removed: new Set(['oldItem'])
 * }
 * ```
 *
 * @public
 */
export interface CollectionDiff<T> {
	/** Items that were added to the collection */
	added?: Set<T>
	/** Items that were removed from the collection */
	removed?: Set<T>
}

/**
 * The source of a change to the store.
 * - `'user'` - Changes originating from local user actions
 * - `'remote'` - Changes originating from remote synchronization
 *
 * @public
 */
export type ChangeSource = 'user' | 'remote'

/**
 * Filters for store listeners to control which changes trigger the listener.
 *
 * @example
 * ```ts
 * const filters: StoreListenerFilters = {
 *   source: 'user', // Only listen to user changes
 *   scope: 'document' // Only listen to document-scoped records
 * }
 * ```
 *
 * @public
 */
export interface StoreListenerFilters {
	/** Filter by the source of changes */
	source: ChangeSource | 'all'
	/** Filter by the scope of records */
	scope: RecordScope | 'all'
}

/**
 * An entry containing changes that originated either by user actions or remote changes.
 * History entries are used to track and replay changes to the store.
 *
 * @example
 * ```ts
 * const entry: HistoryEntry<Book> = {
 *   changes: {
 *     added: { 'book:123': bookRecord },
 *     updated: {},
 *     removed: {}
 *   },
 *   source: 'user'
 * }
 * ```
 *
 * @public
 */
export interface HistoryEntry<R extends UnknownRecord = UnknownRecord> {
	/** The changes that occurred in this history entry */
	changes: RecordsDiff<R>
	/** The source of these changes */
	source: ChangeSource
}

/**
 * A function that will be called when the history changes.
 *
 * @example
 * ```ts
 * const listener: StoreListener<Book> = (entry) => {
 *   console.log('Changes:', entry.changes)
 *   console.log('Source:', entry.source)
 * }
 *
 * store.listen(listener)
 * ```
 *
 * @param entry - The history entry containing the changes
 *
 * @public
 */
export type StoreListener<R extends UnknownRecord> = (entry: HistoryEntry<R>) => void

/**
 * A computed cache that stores derived data for records.
 * The cache automatically updates when underlying records change and cleans up when records are deleted.
 *
 * @example
 * ```ts
 * const expensiveCache = store.createComputedCache(
 *   'expensive',
 *   (book: Book) => performExpensiveCalculation(book)
 * )
 *
 * const result = expensiveCache.get(bookId)
 * ```
 *
 * @public
 */
export interface ComputedCache<Data, R extends UnknownRecord> {
	/**
	 * Get the cached data for a record by its ID.
	 *
	 * @param id - The ID of the record
	 * @returns The cached data or undefined if the record doesn't exist
	 */
	get(id: IdOf<R>): Data | undefined
}

/**
 * Options for creating a computed cache.
 *
 * @example
 * ```ts
 * const options: CreateComputedCacheOpts<string[], Book> = {
 *   areRecordsEqual: (a, b) => a.title === b.title,
 *   areResultsEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b)
 * }
 * ```
 *
 * @public
 */
export interface CreateComputedCacheOpts<Data, R extends UnknownRecord> {
	/** Custom equality function for comparing records */
	areRecordsEqual?(a: R, b: R): boolean
	/** Custom equality function for comparing results */
	areResultsEqual?(a: Data, b: Data): boolean
}

/**
 * A serialized snapshot of the record store's values.
 * This is a plain JavaScript object that can be saved to storage or transmitted over the network.
 *
 * @example
 * ```ts
 * const serialized: SerializedStore<Book> = {
 *   'book:123': { id: 'book:123', typeName: 'book', title: 'The Lathe of Heaven' },
 *   'book:456': { id: 'book:456', typeName: 'book', title: 'The Left Hand of Darkness' }
 * }
 * ```
 *
 * @public
 */
export type SerializedStore<R extends UnknownRecord> = Record<IdOf<R>, R>

/**
 * A snapshot of the store including both data and schema information.
 * This enables proper migration when loading data from different schema versions.
 *
 * @example
 * ```ts
 * const snapshot = store.getStoreSnapshot()
 * // Later...
 * store.loadStoreSnapshot(snapshot)
 * ```
 *
 * @public
 */
export interface StoreSnapshot<R extends UnknownRecord> {
	/** The serialized store data */
	store: SerializedStore<R>
	/** The serialized schema information */
	schema: SerializedSchema
}

/**
 * A validator for store records that ensures data integrity.
 * Validators are called when records are created or updated.
 *
 * @example
 * ```ts
 * const bookValidator: StoreValidator<Book> = {
 *   validate(record: unknown): Book {
 *     // Validate and return the record
 *     if (typeof record !== 'object' || !record.title) {
 *       throw new Error('Invalid book')
 *     }
 *     return record as Book
 *   }
 * }
 * ```
 *
 * @public
 */
export interface StoreValidator<R extends UnknownRecord> {
	/**
	 * Validate a record.
	 *
	 * @param record - The record to validate
	 * @returns The validated record
	 * @throws When validation fails
	 */
	validate(record: unknown): R
	/**
	 * Validate a record using a known good version for reference.
	 *
	 * @param knownGoodVersion - A known valid version of the record
	 * @param record - The record to validate
	 * @returns The validated record
	 */
	validateUsingKnownGoodVersion?(knownGoodVersion: R, record: unknown): R
}

/**
 * A map of validators for each record type in the store.
 *
 * @example
 * ```ts
 * const validators: StoreValidators<Book | Author> = {
 *   book: bookValidator,
 *   author: authorValidator
 * }
 * ```
 *
 * @public
 */
export type StoreValidators<R extends UnknownRecord> = {
	[K in R['typeName']]: StoreValidator<Extract<R, { typeName: K }>>
}

/**
 * Information about an error that occurred in the store.
 *
 * @example
 * ```ts
 * const error: StoreError = {
 *   error: new Error('Validation failed'),
 *   phase: 'updateRecord',
 *   recordBefore: oldRecord,
 *   recordAfter: newRecord,
 *   isExistingValidationIssue: false
 * }
 * ```
 *
 * @public
 */
export interface StoreError {
	/** The error that occurred */
	error: Error
	/** The phase during which the error occurred */
	phase: 'initialize' | 'createRecord' | 'updateRecord' | 'tests'
	/** The record state before the operation (if applicable) */
	recordBefore?: unknown
	/** The record state after the operation */
	recordAfter: unknown
	/** Whether this is an existing validation issue */
	isExistingValidationIssue: boolean
}

/**
 * Extract the record type from a Store type.
 * Used internally for type inference.
 *
 * @internal
 */
export type StoreRecord<S extends Store<any>> = S extends Store<infer R> ? R : never

/**
 * A reactive store that manages collections of typed records.
 *
 * The Store is the central container for your application's data, providing:
 * - Reactive state management with automatic updates
 * - Type-safe record operations
 * - History tracking and change notifications
 * - Schema validation and migrations
 * - Side effects and business logic hooks
 * - Efficient querying and indexing
 *
 * @example
 * ```ts
 * // Create a store with schema
 * const schema = StoreSchema.create({
 *   book: Book,
 *   author: Author
 * })
 *
 * const store = new Store({
 *   schema,
 *   props: {}
 * })
 *
 * // Add records
 * const book = Book.create({ title: 'The Lathe of Heaven', author: 'Le Guin' })
 * store.put([book])
 *
 * // Listen to changes
 * store.listen((entry) => {
 *   console.log('Changes:', entry.changes)
 * })
 * ```
 *
 * @public
 */
export class Store<R extends UnknownRecord = UnknownRecord, Props = unknown> {
	/**
	 * The unique identifier of the store instance.
	 *
	 * @public
	 */
	public readonly id: string
	/**
	 * An AtomMap containing the stores records.
	 *
	 * @internal
	 * @readonly
	 */
	private readonly records: AtomMap<IdOf<R>, R>

	/**
	 * An atom containing the store's history.
	 *
	 * @public
	 * @readonly
	 */
	readonly history: Atom<number, RecordsDiff<R>> = atom('history', 0, {
		historyLength: 1000,
	})

	/**
	 * Reactive queries and indexes for efficiently accessing store data.
	 * Provides methods for filtering, indexing, and subscribing to subsets of records.
	 *
	 * @example
	 * ```ts
	 * // Create an index by a property
	 * const booksByAuthor = store.query.index('book', 'author')
	 *
	 * // Get records matching criteria
	 * const inStockBooks = store.query.records('book', () => ({
	 *   inStock: { eq: true }
	 * }))
	 * ```
	 *
	 * @public
	 * @readonly
	 */
	readonly query: StoreQueries<R>

	/**
	 * A set containing listeners that have been added to this store.
	 *
	 * @internal
	 */
	private listeners = new Set<StoreListenerEntry<R>>()
	// Listeners added inside an operation. They wait for it to commit like everyone else, and
	// then must not be handed the part of it that came before they were added.
	private lateListeners = new Set<StoreListenerEntry<R>>()

	/**
	 * An array of history entries that have not yet been flushed.
	 *
	 * @internal
	 */
	private historyAccumulator = new HistoryAccumulator<R>()

	/**
	 * A reactor that responds to changes to the history by squashing the accumulated history and
	 * notifying listeners of the changes.
	 *
	 * @internal
	 */
	private historyReactor: Reactor

	/**
	 * Cancels the history flush scheduled for the next frame, if any.
	 *
	 * @internal
	 */
	private cancelHistoryReactor: null | (() => void) = null

	/**
	 * The schema that defines the structure and validation rules for records in this store.
	 *
	 * @public
	 */
	readonly schema: StoreSchema<R, Props>

	/**
	 * Custom properties associated with this store instance.
	 *
	 * @public
	 */
	readonly props: Props

	/**
	 * A mapping of record scopes to the set of record type names that belong to each scope.
	 * Used to filter records by their persistence and synchronization behavior.
	 *
	 * @public
	 */
	public readonly scopedTypes: { readonly [K in RecordScope]: ReadonlySet<R['typeName']> }

	/**
	 * Side effects manager that handles lifecycle events for record operations.
	 * Allows registration of callbacks for create, update, delete, and validation events.
	 *
	 * @example
	 * ```ts
	 * store.sideEffects.registerAfterCreateHandler('book', (book) => {
	 *   console.log('Book created:', book.title)
	 * })
	 * ```
	 *
	 * @public
	 */
	public readonly sideEffects = new StoreSideEffects<R>(this)

	/**
	 * Creates a new Store instance.
	 *
	 * @example
	 * ```ts
	 * const store = new Store({
	 *   schema: StoreSchema.create({ book: Book }),
	 *   props: { appName: 'MyLibrary' },
	 *   initialData: savedData
	 * })
	 * ```
	 *
	 * @param config - Configuration object for the store
	 */
	constructor(config: {
		/** Optional unique identifier for the store */
		id?: string
		/** The store's initial data to populate on creation */
		initialData?: SerializedStore<R>
		/** The schema defining record types, validation, and migrations */
		schema: StoreSchema<R, Props>
		/** Custom properties for the store instance */
		props: Props
	}) {
		const { initialData, schema, id } = config

		this.id = id ?? uniqueId()
		this.schema = schema
		this.props = config.props

		if (initialData) {
			this.records = new AtomMap(
				'store',
				objectMapEntries(initialData).map(([id, record]) => [
					id,
					devFreeze(this.schema.validateRecord(this, record, 'initialize', null)),
				])
			)
		} else {
			this.records = new AtomMap('store')
		}

		this.query = new StoreQueries<R>(this.records, this.history)

		this.historyReactor = reactor(
			'Store.historyReactor',
			() => {
				// deref to make sure we're subscribed regardless of whether we need to propagate
				this.history.get()
				// If we have accumulated history, flush it and update listeners
				this._flushHistory()
			},
			{ scheduleEffect: (cb) => (this.cancelHistoryReactor = throttleToNextFrame(cb)) }
		)
		const scopedTypes: { [K in RecordScope]: Set<R['typeName']> } = {
			document: new Set(),
			session: new Set(),
			presence: new Set(),
		}
		for (const type of objectMapValues(this.schema.types)) {
			scopedTypes[type.scope].add(type.typeName)
		}
		this.scopedTypes = scopedTypes
	}

	private isFlushingHistory = false

	public _flushHistory() {
		// If we have accumulated history, flush it and update listeners
		const version = this.history.__unsafe__getWithoutCapture()
		// Listeners must not hear about an operation that can still roll back, so a flush inside
		// one stops at the changes made before it started. The rest follow once it commits.
		const committedVersion = getValueBeforeTransaction(this.history)
		const taken = this.historyAccumulator.take(version, committedVersion)
		if (taken.entries.length === 0 && this.lateListeners.size === 0) return

		// Work out what each late listener gets before anything is delivered: a listener that
		// flushes again from its callback must not change who is late in this flush.
		const late = new Map<StoreListenerEntry<R>, HistoryEntry<R>[]>()
		for (const listener of this.lateListeners) {
			const since = listener.since!
			let first = 0
			while (first < taken.versions.length && taken.versions[first] <= since) first++
			late.set(listener, first === 0 ? taken.entries : taken.entries.slice(first))
			if (committedVersion >= since) {
				// everything from before it was added has now been flushed past it
				listener.since = undefined
				this.lateListeners.delete(listener)
			}
		}

		const errors: unknown[] = []
		const wasFlushingHistory = this.isFlushingHistory
		this.isFlushingHistory = true
		this.deliverHistory(squashHistoryEntries(taken.entries), errors, undefined, late)
		for (const [listener, entries] of late) {
			this.deliverHistory(squashHistoryEntries(entries), errors, listener)
		}
		this.isFlushingHistory = wasFlushingHistory
		if (errors.length > 0) throw errors[0]
	}

	// To `only`, or to every listener that is not in `skip`.
	private deliverHistory(
		entries: HistoryEntry<R>[],
		errors: unknown[],
		only?: StoreListenerEntry<R>,
		skip?: Map<StoreListenerEntry<R>, unknown>
	) {
		for (const { changes, source } of entries) {
			// Filtered diffs are computed at most once per scope per entry, and shared by every
			// listener watching that scope.
			const scopedChanges = new Map<RecordScope, RecordsDiff<R> | null>()
			for (const listener of only ? [only] : this.listeners) {
				if (skip?.has(listener)) continue
				// `only` was picked before delivery began, and an earlier callback may have removed it
				if (!this.listeners.has(listener)) continue
				const { onHistory, filters } = listener
				if (filters.source !== 'all' && filters.source !== source) {
					continue
				}
				let listenerChanges = changes
				if (filters.scope !== 'all') {
					if (!scopedChanges.has(filters.scope)) {
						scopedChanges.set(filters.scope, this.filterChangesByScope(changes, filters.scope))
					}
					const filtered = scopedChanges.get(filters.scope)
					if (!filtered) continue
					listenerChanges = filtered
				}
				// The entries are already dequeued, so a listener that throws must not stop the others
				// (e.g. a sync client) from receiving them: deliver to all, then rethrow the first error.
				try {
					onHistory({ changes: listenerChanges, source })
				} catch (error) {
					errors.push(error)
				}
			}
		}
	}

	dispose() {
		// Deliver what is still pending first: a change-set made in the same frame as the dispose
		// would otherwise never reach the listeners (e.g. a sync client) still attached to the store.
		try {
			this._flushHistory()
		} finally {
			this.cancelHistoryReactor?.()
		}
	}

	/**
	 * Filters out non-document changes from a diff. Returns null if there are no changes left.
	 * @param change - the records diff
	 * @param scope - the records scope
	 * @returns
	 */
	filterChangesByScope(change: RecordsDiff<R>, scope: RecordScope) {
		const result = {
			added: filterEntries(change.added, (_, r) => this.scopedTypes[scope].has(r.typeName)),
			updated: filterEntries(change.updated, (_, r) => this.scopedTypes[scope].has(r[1].typeName)),
			removed: filterEntries(change.removed, (_, r) => this.scopedTypes[scope].has(r.typeName)),
		}
		if (isRecordsDiffEmpty(result)) {
			return null
		}
		return result
	}

	/**
	 * Update the history with a diff of changes.
	 *
	 * @param changes - The changes to add to the history.
	 */
	private updateHistory(changes: RecordsDiff<R>): void {
		// Don't capture: a reaction that writes to the store must not become a dependent of the
		// history atom, or every other store change would re-run it (and it could loop forever).
		const version = this.history.__unsafe__getWithoutCapture() + 1
		// Set the atom before recording the entry: interceptors run inside `add`, and a flush they
		// trigger (e.g. via `listen`) would otherwise discard the entry as not yet committed.
		this.history.set(version, changes)
		// every write, kept or not: a rolled-back entry's version is reused by the next one.
		// Before `add`: a write an interceptor makes is kept at a later version, and dropping
		// after it would lose that write.
		if (this.uncommitted.length > 0) this.dropUncommittedFrom(version)
		if (this.commitListeners.size > 0 && this.remotePhase === null && !this.isReverting) {
			this.keepForCommit(changes, version)
		}
		this.historyAccumulator.add(
			{
				changes,
				source: this.remotePhase === 'merging' ? 'remote' : 'user',
			},
			version
		)
		if (this.listeners.size === 0) {
			this.historyAccumulator.clear()
		}
	}

	private readonly commitListeners = new Set<
		(changes: RecordsDiff<R>, revert: (diff: RecordsDiff<R>) => void) => void
	>()
	// The user changes of the open operation, each with the `history` value it was
	// recorded at, so that changes a nested transaction rolled back can be told apart and dropped
	// (see HistoryAccumulator).
	private uncommitted: { version: number; changes: RecordsDiff<R> }[] = []
	private willReportUncommitted = false

	/**
	 * Hear about each operation that changed the store, when it is about to commit. An operation
	 * is one outermost transaction: an `editor.run`, or a store write made outside one. The
	 * listener gets all of the operation's user changes, with what its side effects changed,
	 * before any effect, `listen` listener or sync has seen them. Remote changes are left out,
	 * and so is what side effects change in response to them, and so is an operation that rolls
	 * back or whose changes cancel out. What a listener
	 * changes is part of the same operation, and listeners are called again with it.
	 *
	 * A listener can still be called for an operation that does not commit, when something that
	 * runs after it rolls the operation back. And if the operation also merged remote changes,
	 * read the current records from the store: the changes given here do not include those.
	 * A listener added inside an operation can be given changes from before it was added.
	 *
	 * A listener can call `revert` with some or all of the changes. The store writes those records
	 * back to what they were, inside the same operation, and keeps everything else the operation
	 * changed. After a revert the remaining listeners are not called, and no listener is called
	 * for the revert itself.
	 *
	 * @internal
	 */
	onBeforeCommit(
		listener: (changes: RecordsDiff<R>, revert: (diff: RecordsDiff<R>) => void) => void
	): () => void {
		this.commitListeners.add(listener)
		return () => {
			this.commitListeners.delete(listener)
		}
	}

	private keepForCommit(changes: RecordsDiff<R>, version: number) {
		this.uncommitted.push({ version, changes })
		if (this.willReportUncommitted) return
		this.willReportUncommitted = true
		// the callback below is dropped if the transaction it was registered in rolls back
		onTransactionAbort(() => {
			this.willReportUncommitted = false
			this.dropUncommittedFrom(this.history.__unsafe__getWithoutCapture() + 1)
		})
		beforeTransactionCommit(() => {
			this.willReportUncommitted = false
			this.dropUncommittedFrom(this.history.__unsafe__getWithoutCapture() + 1)
			const entries = this.uncommitted
			this.uncommitted = []
			if (entries.length === 0) return
			// a transaction with one write, like a tick of a drag, has nothing to squash
			const changes =
				entries.length === 1
					? entries[0].changes
					: squashRecordDiffs(entries.map((entry) => entry.changes))
			if (isRecordsDiffEmpty(changes)) return
			let didRevert = false
			const revert = (diff: RecordsDiff<R>) => {
				didRevert = true
				this.revertUncommitted(diff)
			}
			for (const listener of this.commitListeners) {
				listener(changes, revert)
				if (didRevert) {
					return
				}
			}
		})
	}

	private isReverting = false

	// The revert runs with side effects turned off, for two reasons. A before handler could block
	// part of the revert. An after handler could write to the store, and those writes would go
	// through the commit check again.
	private revertUncommitted(diff: RecordsDiff<R>) {
		this.isReverting = true
		try {
			this.applyDiff(reverseRecordsDiff(diff), { runCallbacks: false })
		} finally {
			this.isReverting = false
		}
	}

	private dropUncommittedFrom(version: number) {
		const entries = this.uncommitted
		while (entries.length && entries[entries.length - 1].version >= version) entries.pop()
	}

	validate(phase: 'initialize' | 'createRecord' | 'updateRecord' | 'tests') {
		this.allRecords().forEach((record) => this.schema.validateRecord(this, record, phase, null))
	}

	/**
	 * Add or update records in the store. If a record with the same ID already exists, it will be updated.
	 * Otherwise, a new record will be created.
	 *
	 * @example
	 * ```ts
	 * // Add new records
	 * const book = Book.create({ title: 'Lathe Of Heaven', author: 'Le Guin' })
	 * store.put([book])
	 *
	 * // Update existing record
	 * store.put([{ ...book, title: 'The Lathe of Heaven' }])
	 * ```
	 *
	 * @param records - The records to add or update
	 * @param phaseOverride - Override the validation phase (used internally)
	 * @public
	 */
	put(records: R[], phaseOverride?: 'initialize'): void {
		this.atomic(() => {
			const updates: Record<IdOf<UnknownRecord>, [from: R, to: R]> = {}
			const additions: Record<IdOf<UnknownRecord>, R> = {}

			// Iterate through all records, creating, updating or removing as needed
			let record: R

			const source = this.remotePhase === 'merging' ? 'remote' : 'user'

			for (let i = 0, n = records.length; i < n; i++) {
				record = records[i]

				const initialValue = this.records.__unsafe__getWithoutCapture(record.id)
				// If we already have an atom for this record, update its value.
				if (initialValue) {
					// If we have a beforeUpdate callback, run it against the initial and next records
					record = this.sideEffects.handleBeforeChange(initialValue, record, source)

					// Validate the record
					const validated = this.schema.validateRecord(
						this,
						record,
						phaseOverride ?? 'updateRecord',
						initialValue
					)

					if (validated === initialValue) continue

					record = devFreeze(validated)
					this.records.set(record.id, record)

					if (additions[record.id]) {
						// the same record was created earlier in this call: fold the update into it
						additions[record.id] = record
					} else {
						// an earlier update to the same record in this call owns the `from`
						const from = updates[record.id]?.[0] ?? initialValue
						if (from === record) {
							// back to where it started within this call: nothing to record
							delete updates[record.id]
						} else {
							updates[record.id] = [from, record]
						}
					}
					this.addDiffForAfterEvent(initialValue, record)
				} else {
					record = this.sideEffects.handleBeforeCreate(record, source)

					// If we don't have an atom, create one.

					// Validate the record
					record = this.schema.validateRecord(
						this,
						record as R,
						phaseOverride ?? 'createRecord',
						null
					)

					// freeze it
					record = devFreeze(record)

					// Mark the change as a new addition.
					additions[record.id] = record
					this.addDiffForAfterEvent(null, record)

					this.records.set(record.id, record)
				}
			}

			// Validation may have left every record identical to before, in which case there is no
			// change-set to record.
			if (!hasAnyKey(additions) && !hasAnyKey(updates)) return
			this.updateHistory({
				added: additions,
				updated: updates,
				removed: {} as Record<IdOf<R>, R>,
			})
		})
	}

	/**
	 * Remove records from the store by their IDs.
	 *
	 * @example
	 * ```ts
	 * // Remove a single record
	 * store.remove([book.id])
	 *
	 * // Remove multiple records
	 * store.remove([book1.id, book2.id, book3.id])
	 * ```
	 *
	 * @param ids - The IDs of the records to remove
	 * @public
	 */
	remove(ids: IdOf<R>[]): void {
		this.atomic(() => {
			const toDelete = new Set<IdOf<R>>(ids)
			const source = this.remotePhase === 'merging' ? 'remote' : 'user'

			if (this.sideEffects.isEnabled()) {
				for (const id of ids) {
					const record = this.records.__unsafe__getWithoutCapture(id)
					if (!record) continue

					if (this.sideEffects.handleBeforeDelete(record, source) === false) {
						toDelete.delete(id)
					}
				}
			}

			const actuallyDeleted = this.records.deleteMany(toDelete)
			if (actuallyDeleted.length === 0) return

			const removed = {} as RecordsDiff<R>['removed']
			for (const [id, record] of actuallyDeleted) {
				removed[id] = record
				this.addDiffForAfterEvent(record, null)
			}

			// Update the history with the removed records.
			this.updateHistory({ added: {}, updated: {}, removed } as RecordsDiff<R>)
		})
	}

	/**
	 * Get a record by its ID. This creates a reactive subscription to the record.
	 *
	 * @example
	 * ```ts
	 * const book = store.get(bookId)
	 * if (book) {
	 *   console.log(book.title)
	 * }
	 * ```
	 *
	 * @param id - The ID of the record to get
	 * @returns The record if it exists, undefined otherwise
	 * @public
	 */
	get<K extends IdOf<R>>(id: K): RecordFromId<K> | undefined {
		return this.records.get(id) as RecordFromId<K> | undefined
	}

	/**
	 * Get a record by its ID without creating a reactive subscription.
	 * Use this when you need to access a record but don't want reactive updates.
	 *
	 * @example
	 * ```ts
	 * // Won't trigger reactive updates when this record changes
	 * const book = store.unsafeGetWithoutCapture(bookId)
	 * ```
	 *
	 * @param id - The ID of the record to get
	 * @returns The record if it exists, undefined otherwise
	 * @public
	 */
	unsafeGetWithoutCapture<K extends IdOf<R>>(id: K): RecordFromId<K> | undefined {
		return this.records.__unsafe__getWithoutCapture(id) as RecordFromId<K> | undefined
	}

	/**
	 * Serialize the store's records to a plain JavaScript object.
	 * Only includes records matching the specified scope.
	 *
	 * @example
	 * ```ts
	 * // Serialize only document records (default)
	 * const documentData = store.serialize('document')
	 *
	 * // Serialize all records
	 * const allData = store.serialize('all')
	 * ```
	 *
	 * @param scope - The scope of records to serialize. Defaults to 'document'
	 * @returns The serialized store data
	 * @public
	 */
	serialize(scope: RecordScope | 'all' = 'document'): SerializedStore<R> {
		const result = {} as SerializedStore<R>
		for (const [id, record] of this.records) {
			if (scope === 'all' || this.scopedTypes[scope].has(record.typeName)) {
				result[id as IdOf<R>] = record
			}
		}
		return result
	}

	/**
	 * Get a serialized snapshot of the store and its schema.
	 * This includes both the data and schema information needed for proper migration.
	 *
	 * @example
	 * ```ts
	 * const snapshot = store.getStoreSnapshot()
	 * localStorage.setItem('myApp', JSON.stringify(snapshot))
	 *
	 * // Later...
	 * const saved = JSON.parse(localStorage.getItem('myApp'))
	 * store.loadStoreSnapshot(saved)
	 * ```
	 *
	 * @param scope - The scope of records to serialize. Defaults to 'document'
	 * @returns A snapshot containing both store data and schema information
	 * @public
	 */
	getStoreSnapshot(scope: RecordScope | 'all' = 'document'): StoreSnapshot<R> {
		return {
			store: this.serialize(scope),
			schema: this.schema.serialize(),
		}
	}

	/**
	 * Migrate a serialized snapshot to the current schema version.
	 * This applies any necessary migrations to bring old data up to date.
	 *
	 * @example
	 * ```ts
	 * const oldSnapshot = JSON.parse(localStorage.getItem('myApp'))
	 * const migratedSnapshot = store.migrateSnapshot(oldSnapshot)
	 * ```
	 *
	 * @param snapshot - The snapshot to migrate
	 * @returns The migrated snapshot with current schema version
	 * @throws Error if migration fails
	 * @public
	 */
	migrateSnapshot(snapshot: StoreSnapshot<R>): StoreSnapshot<R> {
		const migrationResult = this.schema.migrateStoreSnapshot(snapshot)

		if (migrationResult.type === 'error') {
			throw new Error(`Failed to migrate snapshot: ${migrationResult.reason}`)
		}

		return {
			store: migrationResult.value,
			schema: this.schema.serialize(),
		}
	}

	/**
	 * Load a serialized snapshot into the store, replacing all current data.
	 * The snapshot will be automatically migrated to the current schema version if needed.
	 *
	 * @example
	 * ```ts
	 * const snapshot = JSON.parse(localStorage.getItem('myApp'))
	 * store.loadStoreSnapshot(snapshot)
	 * ```
	 *
	 * @param snapshot - The snapshot to load
	 * @throws Error if migration fails or snapshot is invalid
	 * @public
	 */
	loadStoreSnapshot(snapshot: StoreSnapshot<R>): void {
		const migrationResult = this.schema.migrateStoreSnapshot(snapshot)

		if (migrationResult.type === 'error') {
			throw new Error(`Failed to migrate snapshot: ${migrationResult.reason}`)
		}

		const prevSideEffectsEnabled = this.sideEffects.isEnabled()
		try {
			this.sideEffects.setIsEnabled(false)
			this.atomic(() => {
				this.clear()
				this.put(Object.values(migrationResult.value))
				this.ensureStoreIsUsable()
			}, false)
		} finally {
			this.sideEffects.setIsEnabled(prevSideEffectsEnabled)
		}
	}

	/**
	 * Get an array of all records in the store.
	 *
	 * @example
	 * ```ts
	 * const allRecords = store.allRecords()
	 * const books = allRecords.filter(r => r.typeName === 'book')
	 * ```
	 *
	 * @returns An array containing all records in the store
	 * @public
	 */
	allRecords(): R[] {
		return Array.from(this.records.values())
	}

	/**
	 * Remove all records from the store.
	 *
	 * @example
	 * ```ts
	 * store.clear()
	 * console.log(store.allRecords().length) // 0
	 * ```
	 *
	 * @public
	 */
	clear(): void {
		this.remove(Array.from(this.records.keys()))
	}

	/**
	 * Update a single record using an updater function. To update multiple records at once,
	 * use the `update` method of the `TypedStore` class.
	 *
	 * @example
	 * ```ts
	 * store.update(book.id, (book) => ({
	 *   ...book,
	 *   title: 'Updated Title'
	 * }))
	 * ```
	 *
	 * @param id - The ID of the record to update
	 * @param updater - A function that receives the current record and returns the updated record
	 * @public
	 */
	update<K extends IdOf<R>>(id: K, updater: (record: RecordFromId<K>) => RecordFromId<K>) {
		const existing = this.unsafeGetWithoutCapture(id)
		if (!existing) {
			console.error(`Record ${id} not found. This is probably an error`)
			return
		}

		this.put([updater(existing) as any])
	}

	/**
	 * Check whether a record with the given ID exists in the store.
	 *
	 * @example
	 * ```ts
	 * if (store.has(bookId)) {
	 *   console.log('Book exists!')
	 * }
	 * ```
	 *
	 * @param id - The ID of the record to check
	 * @returns True if the record exists, false otherwise
	 * @public
	 */
	has<K extends IdOf<R>>(id: K): boolean {
		return this.records.has(id)
	}

	/**
	 * Add a listener that will be called when the store changes.
	 * Returns a function to remove the listener.
	 *
	 * @example
	 * ```ts
	 * const removeListener = store.listen((entry) => {
	 *   console.log('Changes:', entry.changes)
	 *   console.log('Source:', entry.source)
	 * })
	 *
	 * // Listen only to user changes to document records
	 * const removeDocumentListener = store.listen(
	 *   (entry) => console.log('Document changed:', entry),
	 *   { source: 'user', scope: 'document' }
	 * )
	 *
	 * // Later, remove the listener
	 * removeListener()
	 * ```
	 *
	 * @param onHistory - The listener function to call when changes occur
	 * @param filters - Optional filters to control when the listener is called
	 * @returns A function that removes the listener when called
	 * @public
	 */
	listen(onHistory: StoreListener<R>, filters?: Partial<StoreListenerFilters>) {
		// flush history so that this listener's history starts from exactly now
		this._flushHistory()

		const listener: StoreListenerEntry<R> = {
			onHistory,
			filters: {
				source: filters?.source ?? 'all',
				scope: filters?.scope ?? 'all',
			},
			since: undefined,
		}

		const version = this.history.__unsafe__getWithoutCapture()
		if (getValueBeforeTransaction(this.history) !== version) {
			// Added inside an operation that has already changed the store. The flush above left
			// those changes pending, and this listener must not be handed them later.
			listener.since = version
			this.lateListeners.add(listener)
			// a rollback takes some or all of them away, and reuses their versions for what follows
			onTransactionAbort(() => {
				if (listener.since === undefined) return
				listener.since = Math.min(listener.since, this.history.__unsafe__getWithoutCapture())
			})
		}

		if (!this.historyReactor.scheduler.isActivelyListening) {
			this.historyReactor.start()
			this.historyReactor.scheduler.execute()
		}

		this.listeners.add(listener)

		return () => {
			// Flush so this listener's history ends at exactly now, but not from inside a flush:
			// the other listeners would then receive changes made during that flush before the
			// entry they are still being handed.
			if (!this.isFlushingHistory) {
				try {
					this._flushHistory()
				} catch (error) {
					// Removers run in teardown loops (Editor.dispose, TLSyncClient.close); throwing here
					// would skip the cleanups that follow.
					console.error(error)
				}
			}
			this.listeners.delete(listener)
			this.lateListeners.delete(listener)

			if (this.listeners.size === 0) {
				this.historyReactor.stop()
			}
		}
	}

	// 'merging': the remote changes are applied; their writes are 'remote' changes.
	// 'settling': the side effects of a remote merge run. Their writes are 'user' changes (sync
	// sends them), but commit listeners are not called for them. These writes repair the document
	// after the remote changes, and a listener that reverted them would leave it broken.
	private remotePhase: 'merging' | 'settling' | null = null

	/**
	 * Merge changes from a remote source. Changes made within the provided function
	 * will be marked with source 'remote' instead of 'user'.
	 *
	 * @example
	 * ```ts
	 * // Changes from sync/collaboration
	 * store.mergeRemoteChanges(() => {
	 *   store.put(remoteRecords)
	 *   store.remove(deletedIds)
	 * })
	 * ```
	 *
	 * @param fn - A function that applies the remote changes
	 * @public
	 */
	mergeRemoteChanges(fn: () => void) {
		if (this.remotePhase === 'merging') {
			return fn()
		}

		if (this._isInAtomicOp) {
			throw new Error('Cannot merge remote changes while in atomic operation')
		}

		try {
			this.atomic(fn, true, true)
		} finally {
			this.ensureStoreIsUsable()
		}
	}

	/**
	 * Run `fn` and return a {@link RecordsDiff} of the changes that occurred as a result.
	 */
	extractingChanges(fn: () => void): RecordsDiff<R> {
		const collected: Array<{ version: number; changes: RecordsDiff<R> }> = []
		const dispose = this.historyAccumulator.addInterceptor((entry, version) => {
			// a nested transaction that rolled back inside `fn` leaves entries stamped at or past the
			// next committed version — see HistoryAccumulator
			while (collected.length && collected[collected.length - 1].version >= version) {
				collected.pop()
			}
			collected.push({ version, changes: entry.changes })
		})
		try {
			transact(fn)
			const current = this.history.__unsafe__getWithoutCapture()
			while (collected.length && collected[collected.length - 1].version > current) {
				collected.pop()
			}
			return squashRecordDiffs(collected.map((c) => c.changes))
		} finally {
			dispose()
		}
	}

	applyDiff(
		diff: RecordsDiff<R>,
		{
			runCallbacks = true,
			ignoreEphemeralKeys = false,
		}: { runCallbacks?: boolean; ignoreEphemeralKeys?: boolean } = {}
	) {
		this.atomic(() => {
			const toPut = objectMapValues(diff.added)

			for (const [_from, to] of objectMapValues(diff.updated)) {
				const type = this.schema.getType(to.typeName)
				if (ignoreEphemeralKeys && type.ephemeralKeySet.size) {
					const existing = this.unsafeGetWithoutCapture(to.id)
					if (!existing) {
						toPut.push(to)
						continue
					}
					let changed: R | null = null
					for (const [key, value] of Object.entries(to)) {
						if (type.ephemeralKeySet.has(key) || Object.is(value, getOwnProperty(existing, key))) {
							continue
						}

						if (!changed) changed = { ...existing } as R
						;(changed as any)[key] = value
					}
					// a key the update removed (present before, absent in `to`) is a change too
					for (const key of Object.keys(existing)) {
						if (type.ephemeralKeySet.has(key) || Object.hasOwn(to, key)) continue
						if (!changed) changed = { ...existing } as R
						delete (changed as any)[key]
					}
					if (changed) toPut.push(changed)
				} else {
					toPut.push(to)
				}
			}

			const toRemove = objectMapKeys(diff.removed)
			if (toPut.length) {
				this.put(toPut)
			}
			if (toRemove.length) {
				this.remove(toRemove)
			}
		}, runCallbacks)
	}

	/**
	 * Create a cache based on values in the store. Pass in a function that takes and ID and a
	 * signal for the underlying record. Return a signal (usually a computed) for the cached value.
	 * For simple derivations, use {@link Store.createComputedCache}. This function is useful if you
	 * need more precise control over intermediate values.
	 *
	 * After the record is deleted the record signal holds `UNINITIALIZED` rather than a record, and
	 * a signal that a reader still depends on can be re-derived once more in that state. Guard with
	 * `isUninitialized` and return a value no live record can produce: returning the same value the
	 * record last had (e.g. `undefined`) leaves readers stale if a record with that id comes back.
	 * {@link Store.createComputedCache} handles this for you.
	 */
	createCache<Result, Record extends R = R>(
		create: (id: IdOf<Record>, recordSignal: Signal<R>) => Signal<Result>
	) {
		const cache = new WeakCache<Atom<any>, Signal<Result>>()
		return {
			get: (id: IdOf<Record>) => {
				const atom = this.records.getAtom(id)
				if (!atom) return undefined
				return cache.get(atom, () => create(id, atom as Signal<R>)).get()
			},
		}
	}

	/**
	 * Create a computed cache.
	 *
	 * @param name - The name of the derivation cache.
	 * @param derive - A function used to derive the value of the cache.
	 * @param opts - Options for the computed cache.
	 * @public
	 */
	createComputedCache<Result, Record extends R = R>(
		name: string,
		derive: (record: Record) => Result | undefined,
		opts?: CreateComputedCacheOpts<Result, Record>
	): ComputedCache<Result, Record> {
		const areRecordsEqual = opts?.areRecordsEqual
		const areResultsEqual = opts?.areResultsEqual
		return this.createCache((id, record) => {
			const recordSignal = areRecordsEqual
				? computed(`${name}:${id}:isEqual`, () => record.get(), {
						// a deleted record's atom holds UNINITIALIZED, which user code must not see
						isEqual: (a, b) =>
							isUninitialized(a) || isUninitialized(b) ? a === b : areRecordsEqual(a, b),
					})
				: record

			return computed<Result | undefined>(
				name + ':' + id,
				() => {
					// The computed can be re-derived after its record is deleted (e.g. by a reaction
					// checking whether its parents changed), when the atom holds UNINITIALIZED. Return
					// DELETED_RECORD rather than undefined: it never equals a real result, so a reader
					// re-runs, looks the id up again, and so sees the record if it comes back.
					const value = recordSignal.get()
					if (isUninitialized(value)) return DELETED_RECORD as any
					return derive(value as Record)
				},
				{
					isEqual: areResultsEqual
						? (a, b) =>
								a === DELETED_RECORD || b === DELETED_RECORD ? a === b : areResultsEqual(a, b)
						: undefined,
				}
			)
		})
	}

	private _integrityChecker?: () => void | undefined

	/** @internal */
	ensureStoreIsUsable() {
		this.atomic(() => {
			this._integrityChecker ??= this.schema.createIntegrityChecker(this)
			this._integrityChecker?.()
		})
	}

	private _isPossiblyCorrupted = false
	/** @internal */
	markAsPossiblyCorrupted() {
		this._isPossiblyCorrupted = true
	}
	/** @internal */
	isPossiblyCorrupted() {
		return this._isPossiblyCorrupted
	}

	private pendingAfterEvents: Map<IdOf<R>, { before: R | null; after: R | null }> | null = null
	private addDiffForAfterEvent(before: R | null, after: R | null) {
		assert(this.pendingAfterEvents, 'must be in event operation')
		if (before === after) return
		if (before && after) assert(before.id === after.id)
		if (!before && !after) return
		const id = (before || after)!.id
		const existing = this.pendingAfterEvents.get(id)
		if (existing) {
			existing.after = after
		} else {
			this.pendingAfterEvents.set(id, { before, after })
		}
	}
	private flushAtomicCallbacks(isMergingRemoteChanges: boolean) {
		let updateDepth = 0
		let source: ChangeSource = isMergingRemoteChanges ? 'remote' : 'user'
		while (this.pendingAfterEvents) {
			const events = this.pendingAfterEvents
			this.pendingAfterEvents = null

			if (!this.sideEffects.isEnabled()) continue

			updateDepth++
			if (updateDepth > 100) {
				throw new Error('Maximum store update depth exceeded, bailing out')
			}

			for (const { before, after } of events.values()) {
				if (before && after && before !== after && !isEqual(before, after)) {
					this.sideEffects.handleAfterChange(before, after, source)
				} else if (before && !after) {
					this.sideEffects.handleAfterDelete(before, source)
				} else if (!before && after) {
					this.sideEffects.handleAfterCreate(after, source)
				}
			}

			if (!this.pendingAfterEvents) {
				this.sideEffects.handleOperationComplete(source)
			}
			// Whatever the after-handlers or the operation-complete handlers changed in response to
			// a remote operation is not itself remote: later rounds are attributed to 'user'.
			source = 'user'
		}
	}
	private _isInAtomicOp = false
	/** @internal */
	atomic<T>(fn: () => T, runCallbacks = true, isMergingRemoteChanges = false): T {
		return transact(() => {
			if (this._isInAtomicOp) {
				if (!this.pendingAfterEvents) this.pendingAfterEvents = new Map()
				const prevSideEffectsEnabled = this.sideEffects.isEnabled()
				assert(!isMergingRemoteChanges, 'cannot call mergeRemoteChanges while in atomic operation')
				try {
					// if we are in an atomic context with side effects ON allow switching before* callbacks OFF.
					// but don't allow switching them ON if they had been marked OFF before.
					if (prevSideEffectsEnabled && !runCallbacks) {
						this.sideEffects.setIsEnabled(false)
					}
					return fn()
				} finally {
					this.sideEffects.setIsEnabled(prevSideEffectsEnabled)
				}
			}

			this.pendingAfterEvents = new Map()
			const prevSideEffectsEnabled = this.sideEffects.isEnabled()
			// an operation may switch side effects off, but never on while they are disabled
			this.sideEffects.setIsEnabled(runCallbacks && prevSideEffectsEnabled)
			this._isInAtomicOp = true

			if (isMergingRemoteChanges) {
				this.remotePhase = 'merging'
			}

			try {
				const result = fn()
				this.remotePhase = isMergingRemoteChanges ? 'settling' : null
				this.flushAtomicCallbacks(isMergingRemoteChanges)

				return result
			} finally {
				this.pendingAfterEvents = null
				this.sideEffects.setIsEnabled(prevSideEffectsEnabled)
				this._isInAtomicOp = false
				this.remotePhase = null
			}
		})
	}

	/** @internal */
	addHistoryInterceptor(fn: (entry: HistoryEntry<R>, source: ChangeSource) => void) {
		return this.historyAccumulator.addInterceptor((entry) =>
			fn(entry, this.remotePhase === 'merging' ? 'remote' : 'user')
		)
	}
}

/**
 * Collect and squash history entries by their adjacent sources.
 * Adjacent entries from the same source are combined into a single entry.
 *
 * For example: [user, user, remote, remote, user] becomes [user, remote, user]
 *
 * @example
 * ```ts
 * const entries = [
 *   { source: 'user', changes: userChanges1 },
 *   { source: 'user', changes: userChanges2 },
 *   { source: 'remote', changes: remoteChanges }
 * ]
 *
 * const squashed = squashHistoryEntries(entries)
 * // Results in 2 entries: combined user changes + remote changes
 * ```
 *
 * @param entries - The array of history entries to squash
 * @returns An array of squashed history entries
 * @public
 */
interface StoreListenerEntry<R extends UnknownRecord> {
	onHistory: StoreListener<R>
	filters: StoreListenerFilters
	// set while the listener is late, see `Store.lateListeners`
	since: number | undefined
}

function squashHistoryEntries<T extends UnknownRecord>(
	entries: HistoryEntry<T>[]
): HistoryEntry<T>[] {
	if (entries.length === 0) return []

	const chunked: HistoryEntry<T>[][] = []
	let chunk: HistoryEntry<T>[] = [entries[0]]
	let entry: HistoryEntry<T>

	for (let i = 1, n = entries.length; i < n; i++) {
		entry = entries[i]
		if (chunk[0].source !== entry.source) {
			chunked.push(chunk)
			chunk = []
		}
		chunk.push(entry)
	}
	// Push the last chunk
	chunked.push(chunk)

	return devFreeze(
		chunked
			.map((chunk) => ({
				source: chunk[0].source,
				// a single-entry chunk needs no squashing — skip the O(N) copy of its diff
				changes:
					chunk.length === 1
						? chunk[0].changes
						: withoutRevertedUpdates(squashRecordDiffs(chunk.map((e) => e.changes))),
			}))
			.filter((entry) => !isRecordsDiffEmpty(entry.changes))
	)
}

// When a record is updated and then reverted, squashing gives an entry that "updates" the
// record to the same value. We remove those entries. Otherwise store listeners would be told
// about a change on every pointer move of a rejected drag.
function withoutRevertedUpdates<T extends UnknownRecord>(diff: RecordsDiff<T>) {
	for (const id in diff.updated) {
		const update = diff.updated[id as IdOf<T>]
		if (update[0] === update[1]) delete diff.updated[id as IdOf<T>]
	}
	return diff
}

/**
 * Internal class that accumulates history entries before they are flushed to listeners.
 * Handles batching and squashing of adjacent entries from the same source.
 *
 * @internal
 */
class HistoryAccumulator<T extends UnknownRecord> {
	private _history: HistoryEntry<T>[] = []

	// The `history` atom value each entry was recorded at. A transaction that aborts rolls that atom
	// back but cannot unwind this array, so an entry stamped at or past the atom's current value
	// belongs to a rolled-back change-set and must not reach listeners.
	private _versions: number[] = []

	private _interceptors: Set<(entry: HistoryEntry<T>, version: number) => void> = new Set()

	/**
	 * Add an interceptor that will be called for each history entry, with the version it was
	 * recorded at (see `add`). Returns a function to remove the interceptor.
	 */
	addInterceptor(fn: (entry: HistoryEntry<T>, version: number) => void) {
		this._interceptors.add(fn)
		return () => {
			this._interceptors.delete(fn)
		}
	}

	/**
	 * Add a history entry recorded at `version` (the `history` atom value it sets).
	 * Calls all registered interceptors with the entry.
	 */
	add(entry: HistoryEntry<T>, version: number) {
		this.discardFrom(version)
		this._history.push(entry)
		this._versions.push(version)
		for (const interceptor of this._interceptors) {
			interceptor(entry, version)
		}
	}

	/**
	 * Take the accumulated entries recorded up to `committedVersion` out of the buffer, with the
	 * version each was recorded at. They are not squashed.
	 */
	take(currentVersion: number, committedVersion: number) {
		this.discardFrom(currentVersion + 1)
		// entries past `committedVersion` belong to an operation that is still open, and stay
		let end = this._versions.length
		while (end > 0 && this._versions[end - 1] > committedVersion) end--
		const taken = { entries: this._history, versions: this._versions }
		if (end === this._versions.length) {
			this.clear()
			return taken
		}
		taken.entries = this._history.slice(0, end)
		taken.versions = this._versions.slice(0, end)
		this._history = this._history.slice(end)
		this._versions = this._versions.slice(end)
		return taken
	}

	/**
	 * Clear all accumulated history entries without flushing.
	 */
	clear() {
		this._history = []
		this._versions = []
	}

	// Drops the entries recorded at or after `version`. Entries are in ascending version order: the
	// atom increments by one per entry, and a rollback is followed by exactly this discard.
	private discardFrom(version: number) {
		while (this._versions.length && this._versions[this._versions.length - 1] >= version) {
			this._versions.pop()
			this._history.pop()
		}
	}
}

/**
 * A store or an object containing a store.
 * This type is used for APIs that can accept either a store directly or an object with a store property.
 *
 * @example
 * ```ts
 * function useStore(storeOrObject: StoreObject<MyRecord>) {
 *   const store = storeOrObject instanceof Store ? storeOrObject : storeOrObject.store
 *   return store
 * }
 * ```
 *
 * @public
 */
export type StoreObject<R extends UnknownRecord> = Store<R> | { store: Store<R> }
/**
 * Extract the record type from a StoreObject.
 *
 * @example
 * ```ts
 * type MyStoreObject = { store: Store<Book | Author> }
 * type Records = StoreObjectRecordType<MyStoreObject> // Book | Author
 * ```
 *
 * @public
 */
export type StoreObjectRecordType<Context extends StoreObject<any>> =
	Context extends Store<infer R> ? R : Context extends { store: Store<infer R> } ? R : never

/**
 * Create a computed cache that works with any StoreObject (store or object containing a store).
 * This is a standalone version of Store.createComputedCache that can work with multiple store instances.
 *
 * @example
 * ```ts
 * const expensiveCache = createComputedCache(
 *   'expensiveData',
 *   (context: { store: Store<Book> }, book: Book) => {
 *     return performExpensiveCalculation(book)
 *   }
 * )
 *
 * // Use with different store instances
 * const result1 = expensiveCache.get(storeObject1, bookId)
 * const result2 = expensiveCache.get(storeObject2, bookId)
 * ```
 *
 * @param name - A unique name for the cache (used for debugging)
 * @param derive - Function that derives a value from the context and record
 * @param opts - Optional configuration for equality checks
 * @returns A cache that can be used with multiple store instances
 * @public
 */
export function createComputedCache<
	Context extends StoreObject<any>,
	Result,
	Record extends StoreObjectRecordType<Context> = StoreObjectRecordType<Context>,
>(
	name: string,
	derive: (context: Context, record: Record) => Result | undefined,
	opts?: CreateComputedCacheOpts<Result, Record>
) {
	const cache = new WeakCache<Context, ComputedCache<Result, Record>>()
	return {
		get(context: Context, id: IdOf<Record>) {
			const computedCache = cache.get(context, () => {
				const store = (context instanceof Store ? context : context.store) as Store<Record>
				return store.createComputedCache(name, (record) => derive(context, record), opts)
			})
			return computedCache.get(id)
		},
	}
}
