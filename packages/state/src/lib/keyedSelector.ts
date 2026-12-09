import { ArraySet } from './ArraySet'
import { _Atom } from './Atom'
import { isCapturing, unsafe__withoutCapture } from './capture'
import { EffectScheduler } from './EffectScheduler'
import { getGlobalEpoch, onTransactionAbort, transact } from './transactions'
import { Child } from './types'

/**
 * Answers "is this key in the source?" for many keys, with one reactive flag per key. See
 * {@link keyedSelector}.
 *
 * @public
 */
export interface KeyedSelector<K> {
	/** The name given to {@link keyedSelector}, for debugging. */
	readonly name: string
	/**
	 * Whether `key` is in the source's current value. Inside a computed or effect, the caller
	 * re-runs only when this key's answer changes.
	 */
	has(key: K): boolean
	/** Stops following the source. Flags that readers still hold keep their last value. */
	dispose(): void
}

const EMPTY: ReadonlySet<never> = new Set()
const UNSET = Symbol('unset')

// The selector's effect writes flags only when a transaction commits. A computed that cached a
// flag before the transaction validates it by reading it without capture, so syncing on that read
// too keeps the computed from returning its stale value inside the transaction.
class SelectorFlag extends _Atom<boolean> {
	constructor(
		name: string,
		value: boolean,
		private readonly selector: { syncUntracked(): void; listened: Set<SelectorFlag> }
	) {
		super(name, value)
		this.children = new FlagChildren(this, selector.listened)
	}
	override __unsafe__getWithoutCapture(ignoreErrors?: boolean) {
		this.selector.syncUntracked()
		return super.__unsafe__getWithoutCapture(ignoreErrors)
	}
	override get() {
		this.selector.syncUntracked()
		return super.get()
	}
}

// A flag's listeners are reachable from it but don't hold it: an effect whose stop function was
// discarded and the flag it reads form a cycle that only the weak map reaches, and collecting it
// would silently stop the effect. So the selector holds a flag strongly while anything listens.
class FlagChildren extends ArraySet<Child> {
	constructor(
		private readonly flag: SelectorFlag,
		private readonly listened: Set<SelectorFlag>
	) {
		super()
	}
	override add(child: Child) {
		if (!super.add(child)) return false
		this.listened.add(this.flag)
		return true
	}
	override remove(child: Child) {
		if (!super.remove(child)) return false
		if (this.isEmpty) this.listened.delete(this.flag)
		return true
	}
}

class __KeyedSelector__<K> implements KeyedSelector<K> {
	// Weak values, not eager deletion (on unmount or record deletion): an idle computed can still
	// hold a flag, and if a new flag replaced it, that computed would never see it change again.
	private readonly flags = new Map<K, WeakRef<SelectorFlag>>()
	readonly listened = new Set<SelectorFlag>()
	private readonly registry = new FinalizationRegistry<K>((key) => {
		if (!this.flags.get(key)?.deref()) this.flags.delete(key)
	})
	private current: ReadonlySet<K> = EMPTY
	private lastSource: unknown = UNSET
	// Every write advances the global epoch, so while it hasn't moved since the last sync the source
	// can't have changed, and a read skips re-reading it (and the closure that would allocate).
	private syncedEpoch = -1
	// Set when a rollback restored flags behind `current`'s back: the next sync rewrites them all.
	private flagsRestored = false
	private disposed = false
	private readonly scheduler: EffectScheduler<void>

	constructor(
		readonly name: string,
		private readonly getSource: () => K | null | readonly K[]
	) {
		const scheduler = new EffectScheduler(name, () => this.sync(this.getSource()))
		// Internal, so not on the public `EffectScheduler` interface.
		;(scheduler as EffectScheduler<void> & { runsOnTraverse: boolean }).runsOnTraverse = true
		this.scheduler = scheduler
		this.scheduler.attach()
		this.scheduler.scheduleEffect()
	}

	has(key: K): boolean {
		// A read inside a transaction can come before the effect runs, so bring the flags up to date.
		this.syncUntracked()
		// Nothing would hold a flag created outside a capture context; answer without allocating one.
		if (!isCapturing()) return this.current.has(key)
		let flag = this.flags.get(key)?.deref()
		if (!flag) {
			flag = new SelectorFlag(`${this.name}(${String(key)})`, this.current.has(key), this)
			this.flags.set(key, new WeakRef(flag))
			this.registry.register(flag, key)
		}
		return flag.get()
	}

	syncUntracked() {
		if (this.disposed || this.syncedEpoch === getGlobalEpoch()) return
		unsafe__withoutCapture(() => this.sync(this.getSource()))
	}

	dispose() {
		this.disposed = true
		this.scheduler.detach()
	}

	private sync(source: K | null | readonly K[]) {
		this.applySource(source)
		// After applying: writing the flags advances the epoch.
		this.syncedEpoch = getGlobalEpoch()
	}

	// Passed to `onTransactionAbort` on each sync, so bound once.
	// eslint-disable-next-line tldraw/prefer-class-methods
	private readonly didAbort = () => {
		this.flagsRestored = true
		this.lastSource = UNSET
		this.syncedEpoch = -1
	}

	private applySource(source: K | null | readonly K[]) {
		if (source === this.lastSource) return
		this.lastSource = source
		const prev = this.current
		const next: ReadonlySet<K> =
			source === null
				? EMPTY
				: Array.isArray(source)
					? source.length === 0
						? EMPTY
						: new Set(source as readonly K[])
					: new Set([source as K])
		this.current = next
		if (this.flagsRestored) {
			this.flagsRestored = false
			onTransactionAbort(this.didAbort)
			transact(() => {
				for (const [key, ref] of this.flags) ref.deref()?.set(next.has(key))
			})
			return
		}
		if (prev.size === 0 && next.size === 0) return
		// A rollback restores the flags written below but not `current`, which would then skip them.
		onTransactionAbort(this.didAbort)
		transact(() => {
			for (const key of prev) if (!next.has(key)) this.flags.get(key)?.deref()?.set(false)
			for (const key of next) if (!prev.has(key)) this.flags.get(key)?.deref()?.set(true)
		})
	}
}

/**
 * Creates a {@link KeyedSelector}: an efficient way for many readers to ask whether their own key
 * is in a shared value, such as "is this shape selected?".
 *
 * Comparing a shared signal with a key (`selectedId.get() === myId`) makes every reader depend on
 * that signal, so each change visits and re-checks every reader even when only two answers
 * changed. A keyed selector follows the source with one effect and updates only the keys that
 * joined or left it, so other readers are never visited.
 *
 * @example
 * ```ts
 * const selectedId = atom<string | null>('selectedId', null)
 * const isSelected = keyedSelector('isSelected', () => selectedId.get())
 *
 * react('row a', () => console.log('a', isSelected.has('a')))
 * react('row b', () => console.log('b', isSelected.has('b')))
 *
 * selectedId.set('a') // logs "a true"; row b does not run
 * ```
 *
 * @param name - A name for debugging.
 * @param getSource - Returns the current keys: a single key, an array of keys, or `null` for none.
 *   Keys must not themselves be arrays. Return the same array while its contents are unchanged:
 *   a new array costs a pass over the old and new keys.
 * @public
 */
export function keyedSelector<K>(
	name: string,
	getSource: () => K | null | readonly K[]
): KeyedSelector<K> {
	return new __KeyedSelector__(name, getSource)
}
