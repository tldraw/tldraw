import { _Atom, Atom } from './Atom'
import { GLOBAL_START_EPOCH } from './constants'
import type { EffectScheduler } from './EffectScheduler'
import { singleton } from './helpers'
import { Child, Signal } from './types'

interface Reactor {
	maybeScheduleEffect(): void
	lastTraversedEpoch: number
	runsOnTraverse: boolean
}

class Transaction {
	asyncProcessCount = 0
	constructor(
		public readonly parent: Transaction | null,
		public readonly isSync: boolean
	) {}

	initialAtomValues = new Map<_Atom, any>()

	// See `onTransactionAbort`. Oldest first.
	abortCallbacks: (() => void)[] | null = null

	// See `beforeTransactionCommit`. Oldest first.
	commitCallbacks: CommitCallback[] | null = null

	commit() {
		if (this.parent === null) {
			// For root transactions, flush changed atoms
			flushChanges(this.initialAtomValues.keys())
			return
		}
		// For transactions with parents, add the transaction's initial values to the parent's, so
		// an outer rollback can still undo them (T7). This must come before any "are we reacting?" special case: a nested
		// transaction committed by an effect during the reaction phase used to skip this fold and
		// its changes survived the outer rollback.
		// A parent that has recorded nothing yet adopts the map outright: this transaction is
		// finished with it, and the common nested case is a single inner transaction doing all
		// the writes.
		const parent = this.parent!
		parent.abortCallbacks = concatCallbacks(parent.abortCallbacks, this.abortCallbacks)
		parent.commitCallbacks = concatCallbacks(parent.commitCallbacks, this.commitCallbacks)
		const parentValues = this.parent!.initialAtomValues
		if (parentValues.size === 0) {
			this.parent!.initialAtomValues = this.initialAtomValues
			return
		}
		this.initialAtomValues.forEach((value, atom) => {
			if (!parentValues.has(atom)) {
				parentValues.set(atom, value)
			}
		})
	}

	/**
	 * Run the callbacks registered with `beforeTransactionCommit`, including any that they
	 * register. Only a root transaction has a commit of its own to prepare for: a nested one hands
	 * its callbacks to its parent. Returns true if a callback asked for a rollback.
	 */
	prepare(): boolean {
		if (this.parent !== null) return false
		let rollback = false
		const requestRollback = () => {
			rollback = true
		}
		let passes = 0
		while (this.commitCallbacks) {
			if (passes++ > 100) {
				throw new Error('Commit callback depth limit exceeded')
			}
			const callbacks = this.commitCallbacks
			this.commitCallbacks = null
			for (let i = 0; i < callbacks.length; i++) {
				callbacks[i](requestRollback)
				if (rollback) return true
			}
		}
		return false
	}

	/**
	 * Abort the transaction. Restores every atom changed in this transaction to its initial
	 * value, then commits. Must be called while this is still `inst.currentTransaction`, so that
	 * the restoring sets are recorded against it instead of each flushing effects on their own.
	 *
	 * @public
	 */
	abort() {
		inst.globalEpoch++

		this.initialAtomValues.forEach((value, atom) => {
			atom.set(value)
			atom.historyBuffer?.clear()
		})

		// Taken off before `commit`, which would otherwise hand them to the parent.
		const callbacks = this.abortCallbacks
		this.abortCallbacks = null
		this.commitCallbacks = null
		let failure: { error: unknown } | null = null
		if (callbacks) {
			for (let i = callbacks.length - 1; i >= 0; i--) {
				// A throw must not skip the older callbacks: each one left out keeps its state wrong for good.
				try {
					callbacks[i]()
				} catch (error) {
					failure ??= { error }
				}
			}
		}
		this.commit()
		if (failure) throw failure.error
	}
}

type CommitCallback = (rollback: () => void) => void

// For an abort caused by `error`: a throw from an abort callback must not replace it.
function abortAfterError(txn: Transaction) {
	try {
		txn.abort()
	} catch {
		// `error` is the one to report
	}
}

function concatCallbacks<T>(parent: T[] | null, child: T[] | null): T[] | null {
	if (!child) return parent
	if (!parent) return child
	for (let i = 0; i < child.length; i++) parent.push(child[i])
	return parent
}

const inst = singleton('transactions', () => ({
	// The current epoch (global to all atoms).
	globalEpoch: GLOBAL_START_EPOCH + 1,
	// Whether any transaction is reacting.
	globalIsReacting: false,
	currentTransaction: null as Transaction | null,

	cleanupReactors: null as null | Set<Reactor>,
}))

/**
 * Gets the current global epoch, which is incremented every time any atom changes.
 * This is used to track changes across the entire reactive system.
 *
 * @returns The current global epoch number
 * @public
 */
export function getGlobalEpoch() {
	return inst.globalEpoch
}

/**
 * Whether a transaction (sync or async) is currently open. While one is, atom changes are
 * recorded but their children are not traversed until it commits.
 *
 * @internal
 */
export function getIsInTransaction() {
	return inst.currentTransaction !== null
}

// The set `traverseChild` collects reactors into. Module-level rather than a closure so that a
// flush over thousands of atoms doesn't allocate a visitor per atom; traversal never runs user
// code, so nothing can re-enter and swap it mid-walk.
let traverseReactors: Set<Reactor>

// Reactors with `runsOnTraverse` that a traversal reached. They run as soon as it ends, so that
// atoms they keep in step with their parents are written before anything else reads them.
let traverseEager: Reactor[] | null = null

function runEagerReactors() {
	if (!traverseEager) return
	// A root transaction is still current while its commit flushes, and writes made inside it would
	// be recorded there and never traversed. Run outside it, as effects do.
	const outerTxn = inst.currentTransaction
	inst.currentTransaction = null
	try {
		while (traverseEager) {
			const reactors = traverseEager
			traverseEager = null
			for (const r of reactors) r.maybeScheduleEffect()
		}
	} finally {
		traverseEager = null
		inst.currentTransaction = outerTxn
	}
}

function traverseChild(child: Child) {
	if (child.lastTraversedEpoch === inst.globalEpoch) {
		return
	}

	child.lastTraversedEpoch = inst.globalEpoch

	if ('__isEffectScheduler' in child) {
		if ((child as unknown as Reactor).runsOnTraverse) {
			;(traverseEager ??= []).push(child as unknown as Reactor)
		} else {
			traverseReactors.add(child as unknown as Reactor)
		}
	} else {
		;(child as any as Signal<any>).children.visit(traverseChild)
	}
}

/**
 * Called after each flush has collected the effects it visits, before any of them runs. Every
 * effect visited costs a check even when it doesn't re-run, so this is where fan-out shows.
 *
 * @internal
 */
export type FlushObserver = (
	atoms: readonly Atom<unknown>[],
	visited: ReadonlySet<EffectScheduler<unknown>>
) => void

const flushObservers = new Set<FlushObserver>()

/**
 * Observe every flush: the atoms that changed and the effects their change visits. Returns a
 * function that stops observing. For tests and dev tooling: leave none attached in hot paths.
 *
 * @internal
 */
export function addFlushObserver(observer: FlushObserver): () => void {
	flushObservers.add(observer)
	return () => flushObservers.delete(observer)
}

function notifyFlushObservers(changed: readonly _Atom[], reactors: Set<Reactor>) {
	// Only effect schedulers are collected (see `traverseChild`). Those that run on traverse are
	// visited too, just collected apart.
	const visited = (traverseEager
		? new Set([...reactors, ...traverseEager])
		: reactors) as unknown as ReadonlySet<EffectScheduler<unknown>>
	for (const observer of flushObservers) observer(changed, visited)
}

/**
 * Collect all of the reactors that need to run for an atom and run them. During the reaction
 * phase the affected effects are instead queued for the cleanup pass, so a change made by an
 * effect never interrupts the pass that is running (P4).
 *
 * @param atoms - The atoms to flush changes for.
 */
function flushChanges(atoms: Iterable<_Atom>) {
	if (inst.globalIsReacting) {
		if (flushObservers.size > 0) {
			// A change made while effects run is flushed within the same pass (P4), but it still
			// visits effects of its own: report it as a flush too.
			const changed = [...atoms]
			const reached = new Set<Reactor>()
			traverseReactors = reached
			for (const atom of changed) atom.children.visit(traverseChild)
			const cleanup = (inst.cleanupReactors ??= new Set())
			for (const r of reached) cleanup.add(r)
			notifyFlushObservers(changed, reached)
		} else {
			for (const atom of atoms) {
				traverseAtomForCleanup(atom)
			}
		}
		runEagerReactors()
		return
	}

	const outerTxn = inst.currentTransaction
	try {
		// clear the transaction stack. Transactions started by effects must be roots: the committing
		// transaction (if any) has already handed its changes to this flush.
		inst.currentTransaction = null
		inst.globalIsReacting = true

		const reactors = new Set<Reactor>()
		traverseReactors = reactors
		// `atoms` can be a one-shot iterator, so collect them while traversing.
		const changed: _Atom[] | null = flushObservers.size > 0 ? [] : null
		for (const atom of atoms) {
			changed?.push(atom)
			atom.children.visit(traverseChild)
		}
		if (changed) notifyFlushObservers(changed, reactors)
		runEagerReactors()

		// Run each reactor.
		for (const r of reactors) {
			r.maybeScheduleEffect()
		}

		let updateDepth = 0
		while (inst.cleanupReactors?.size) {
			if (updateDepth++ > 1000) {
				throw new Error('Reaction update depth limit exceeded')
			}
			const reactors = inst.cleanupReactors
			inst.cleanupReactors = null
			for (const r of reactors) {
				r.maybeScheduleEffect()
			}
		}
	} finally {
		inst.cleanupReactors = null
		inst.globalIsReacting = false
		inst.currentTransaction = outerTxn
		traverseReactors = undefined! // free memory
	}
}

/**
 * Registers `undo` to run if the current transaction, or a transaction around it, rolls back. For
 * state kept outside atoms, which a rollback would otherwise leave as it is. Callbacks run newest
 * first, after the atoms are restored and before effects are flushed. They must not throw, and
 * must not change atoms or register callbacks: the transaction is already ending. Outside
 * a transaction nothing can roll back, so this does nothing.
 *
 * @internal
 */
export function onTransactionAbort(undo: () => void) {
	const txn = inst.currentTransaction
	if (!txn) return
	if (txn.abortCallbacks) txn.abortCallbacks.push(undo)
	else txn.abortCallbacks = [undo]
}

/**
 * Registers `fn` to run when the outermost transaction is about to commit: every change is made,
 * no effect has run, and nothing outside the transaction has seen it. For checks on a transaction
 * as a whole. `fn` may change atoms and register further callbacks, which run before the same
 * commit. Calling `rollback` aborts the transaction and skips the callbacks that are left, and a
 * throw aborts it and propagates. Callbacks from a transaction that aborts never run. Outside a
 * transaction this does nothing.
 *
 * @internal
 */
export function beforeTransactionCommit(fn: (rollback: () => void) => void) {
	const txn = inst.currentTransaction
	if (!txn) return
	if (txn.commitCallbacks) txn.commitCallbacks.push(fn)
	else txn.commitCallbacks = [fn]
}

/**
 * The value `atom` had before the outermost open transaction changed it, which is the value it
 * goes back to if that transaction rolls back. The atom's current value when no open transaction
 * has changed it.
 *
 * @internal
 */
export function getValueBeforeTransaction<T>(atom: Atom<T>): T {
	let value = atom.__unsafe__getWithoutCapture()
	for (let txn = inst.currentTransaction; txn; txn = txn.parent) {
		const initialValues = txn.initialAtomValues
		if (initialValues.has(atom as any)) value = initialValues.get(atom as any)
	}
	return value
}

/** @internal */
export function atomDidChange(atom: _Atom, previousValue: any) {
	if (inst.currentTransaction) {
		// If we are in a transaction, then all we have to do is preserve
		// the value of the atom at the start of the transaction in case
		// we need to roll back. Children are not traversed until the
		// transaction commits, which is why `Computed` must not trust its
		// traversal-based cache shortcut while a transaction is open.
		if (!inst.currentTransaction.initialAtomValues.has(atom)) {
			inst.currentTransaction.initialAtomValues.set(atom, previousValue)
		}
	} else {
		// If there is no transaction, flush the changes immediately.
		flushChanges([atom])
	}
}

function traverseAtomForCleanup(atom: _Atom) {
	traverseReactors = inst.cleanupReactors ??= new Set()
	atom.children.visit(traverseChild)
}

/** @internal */
export function advanceGlobalEpoch() {
	inst.globalEpoch++
}

/**
 * Batches state updates, deferring side effects until after the transaction completes.
 * Unlike {@link transact}, this function always creates a new transaction, allowing for nested transactions.
 *
 * @example
 * ```ts
 * const firstName = atom('firstName', 'John')
 * const lastName = atom('lastName', 'Doe')
 *
 * react('greet', () => {
 *   console.log(`Hello, ${firstName.get()} ${lastName.get()}!`)
 * })
 *
 * // Logs "Hello, John Doe!"
 *
 * transaction(() => {
 *  firstName.set('Jane')
 *  lastName.set('Smith')
 * })
 *
 * // Logs "Hello, Jane Smith!"
 * ```
 *
 * If the function throws, the transaction is aborted and any signals that were updated during the transaction revert to their state before the transaction began. An aborted transaction still flushes effects: effects whose parents went through a change-and-restore round trip are checked again and, if a parent's value differs from what they last saw (an atom they read directly always will), run once more with the restored values.
 *
 * @example
 * ```ts
 * const firstName = atom('firstName', 'John')
 * const lastName = atom('lastName', 'Doe')
 *
 * react('greet', () => {
 *   console.log(`Hello, ${firstName.get()} ${lastName.get()}!`)
 * })
 *
 * // Logs "Hello, John Doe!"
 *
 * transaction(() => {
 *  firstName.set('Jane')
 *  throw new Error('oops')
 * })
 *
 * // firstName.get() === 'John'
 * // Logs "Hello, John Doe!" again: effects whose parents were changed and restored still run,
 * // and observe the restored values.
 * ```
 *
 * A `rollback` callback is passed into the function.
 * Calling this will prevent the transaction from committing and will revert any signals that were updated during the transaction to their state before the transaction began.
 *
 * @example
 * ```ts
 * const firstName = atom('firstName', 'John')
 * const lastName = atom('lastName', 'Doe')
 *
 * react('greet', () => {
 *   console.log(`Hello, ${firstName.get()} ${lastName.get()}!`)
 * })
 *
 * // Logs "Hello, John Doe!"
 *
 * transaction((rollback) => {
 *  firstName.set('Jane')
 *  lastName.set('Smith')
 *  rollback()
 * })
 *
 * // firstName.get() === 'John'
 * // lastName.get() === 'Doe'
 * // Logs "Hello, John Doe!" again, as above.
 * ```
 *
 * @param fn - The function to run in a transaction, called with a function to roll back the change.
 * @returns The return value of the function
 * @public
 */
export function transaction<T>(fn: (rollback: () => void) => T) {
	const txn = new Transaction(inst.currentTransaction, true)

	inst.currentTransaction = txn

	try {
		let result = undefined as T | undefined
		let rollback = false

		try {
			result = fn(() => (rollback = true))
		} catch (e) {
			abortAfterError(txn)
			throw e
		}

		if (inst.currentTransaction !== txn) {
			throw new Error('Transaction boundaries overlap')
		}

		if (!rollback) {
			try {
				// Never assign: a callback can call `fn`'s own `rollback`, which `prepare` can't see.
				if (txn.prepare()) rollback = true
			} catch (e) {
				abortAfterError(txn)
				throw e
			}
		}

		if (rollback) {
			txn.abort()
		} else {
			txn.commit()
		}

		return result
	} finally {
		inst.currentTransaction = txn.parent
	}
}

/**
 * Like {@link transaction}, but does not create a new transaction if there is already one in progress.
 * This is the preferred way to batch state updates when you don't need the rollback functionality.
 *
 * @example
 * ```ts
 * const count = atom('count', 0)
 * const doubled = atom('doubled', 0)
 *
 * react('update doubled', () => {
 *   console.log(`Count: ${count.get()}, Doubled: ${doubled.get()}`)
 * })
 *
 * // This batches both updates into a single reaction
 * transact(() => {
 *   count.set(5)
 *   doubled.set(count.get() * 2)
 * })
 * // Logs: "Count: 5, Doubled: 10"
 * ```
 *
 * @param fn - The function to run in a transaction
 * @returns The return value of the function
 * @public
 */
export function transact<T>(fn: () => T): T {
	if (inst.currentTransaction) {
		return fn()
	}
	return transaction(fn)
}

/**
 * Defers the execution of asynchronous effects until they can be properly handled.
 * This function creates an asynchronous transaction context that batches state updates
 * across async operations while preventing conflicts with synchronous transactions.
 *
 * @example
 * ```ts
 * const data = atom('data', null)
 * const loading = atom('loading', false)
 *
 * await deferAsyncEffects(async () => {
 *   loading.set(true)
 *   const result = await fetch('/api/data')
 *   const json = await result.json()
 *   data.set(json)
 *   loading.set(false)
 * })
 * ```
 *
 * @param fn - The async function to execute within the deferred context
 * @returns A promise that resolves to the return value of the function
 * @throws Will throw if called during a synchronous transaction
 * @internal
 */
export async function deferAsyncEffects<T>(fn: () => Promise<T>) {
	// Can't kick off async transactions during a sync transaction because
	// the async transaction won't finish until after the sync transaction
	// is done.
	if (inst.currentTransaction?.isSync) {
		throw new Error('deferAsyncEffects cannot be called during a sync transaction')
	}

	// Can't kick off async transactions during a reaction phase at the moment,
	// because the transaction stack is cleared after the reaction phase.
	// So wait until the path ahead is clear
	while (inst.globalIsReacting) {
		await new Promise((r) => queueMicrotask(() => r(null)))
	}

	const txn = inst.currentTransaction ?? new Transaction(null, false)

	// don't think this can happen, but just in case
	if (txn.isSync) throw new Error('deferAsyncEffects cannot be called during a sync transaction')

	inst.currentTransaction = txn
	txn.asyncProcessCount++

	let result = undefined as T | undefined

	// `undefined` means "did not throw"; a thrown `undefined` is stored as `null` so it still counts.
	let error = undefined as any
	try {
		// Run the function.
		result = await fn()
	} catch (e) {
		// Abort the transaction if the function throws.
		error = e ?? null
	}

	if (--txn.asyncProcessCount > 0) {
		// Other processes still share this transaction; it settles when the last one finishes.
		if (typeof error !== 'undefined') {
			// If the rollback was triggered, abort the transaction.
			throw error
		} else {
			return result
		}
	}

	// Settle while this is still the current transaction (see `Transaction.abort`): clearing it
	// first made every restoring set inside `abort()` flush effects on its own, so effects
	// observed half-restored state.
	try {
		let rollback = false
		if (typeof error === 'undefined') {
			try {
				rollback = txn.prepare()
			} catch (e) {
				error = e ?? null
			}
		}
		if (typeof error !== 'undefined') {
			// If the rollback was triggered, abort the transaction.
			abortAfterError(txn)
			throw error
		}
		if (rollback) txn.abort()
		else txn.commit()
		return result
	} finally {
		inst.currentTransaction = null
	}
}
