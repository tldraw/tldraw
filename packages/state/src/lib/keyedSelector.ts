import { Atom, atom } from './Atom'
import { isCapturing, unsafe__withoutCapture } from './capture'
import { react } from './EffectScheduler'
import { transact } from './transactions'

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

class __KeyedSelector__<K> implements KeyedSelector<K> {
	// Weak values: a flag can only be collected once no computed or effect can read it, so a new
	// flag for the same key never coexists with a reader of the old one. Deleting flags eagerly
	// (on unmount, on record deletion) would break that: an idle computed holding the old flag
	// would never see it change again.
	private readonly flags = new Map<K, WeakRef<Atom<boolean>>>()
	private readonly registry = new FinalizationRegistry<K>((key) => {
		if (!this.flags.get(key)?.deref()) this.flags.delete(key)
	})
	private current: ReadonlySet<K> = EMPTY
	private lastSource: unknown = UNSET
	private readonly stop: () => void

	constructor(
		readonly name: string,
		private readonly getSource: () => K | null | readonly K[]
	) {
		this.stop = react(name, () => this.sync(this.getSource()))
	}

	has(key: K): boolean {
		// A read inside a transaction can come before the effect runs, so bring the flags up to date.
		unsafe__withoutCapture(() => this.sync(this.getSource()))
		// Nothing would hold a flag created outside a capture context; answer without allocating one.
		if (!isCapturing()) return this.current.has(key)
		let flag = this.flags.get(key)?.deref()
		if (!flag) {
			flag = atom(`${this.name}(${String(key)})`, this.current.has(key))
			this.flags.set(key, new WeakRef(flag))
			this.registry.register(flag, key)
		}
		return flag.get()
	}

	dispose() {
		this.stop()
	}

	private sync(source: K | null | readonly K[]) {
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
		if (prev.size === 0 && next.size === 0) return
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
