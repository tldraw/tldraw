import v8 from 'node:v8'
import vm from 'node:vm'
import { atom } from '../Atom'
import { computed } from '../Computed'
import { EffectScheduler, react } from '../EffectScheduler'
import { keyedSelector } from '../keyedSelector'
import { transact, transaction } from '../transactions'

// Tests for SPEC.md §18 (keyed selectors). KS5 and KS6 are about memory, which the public API
// can't observe, so those tests read the selector's private flag map.

v8.setFlagsFromString('--expose_gc')
const gc: () => void = vm.runInNewContext('gc')

// Collection and finalization timing is up to V8, so retry until `done` holds or give up.
async function collectGarbageUntil(done: () => boolean) {
	for (let i = 0; i < 50 && !done(); i++) {
		gc()
		// Finalization callbacks run as separate tasks after a collection.
		await new Promise((resolve) => setTimeout(resolve, 10))
	}
}

function setup<K>(initial: K | null | readonly K[]) {
	const source = atom<K | null | readonly K[]>('source', initial)
	const selector = keyedSelector('test', () => source.get())
	return { source, selector }
}

const flagCount = (selector: object) => (selector as any).flags.size as number

it('[KS1] answers membership for a single key, an array of keys, and null', () => {
	const { source, selector } = setup<string>('a')
	expect(['a', 'b'].map((k) => selector.has(k))).toEqual([true, false])
	source.set(['b', 'c'])
	expect(['a', 'b', 'c'].map((k) => selector.has(k))).toEqual([false, true, true])
	source.set(null)
	expect(['a', 'b', 'c'].map((k) => selector.has(k))).toEqual([false, false, false])
})

it('[KS2] reflects a change made earlier in the same transaction', () => {
	const { source, selector } = setup<string>('a')
	const reader = computed('reader', () => selector.has('b'))
	expect(reader.get()).toBe(false)
	transact(() => {
		source.set('b')
		expect(selector.has('b')).toBe(true)
		expect(reader.get()).toBe(true)
	})
})

it('[KS2] a computed cached before the transaction sees the change without calling has', () => {
	const { source, selector } = setup<string>('a')
	const reader = computed('reader', () => selector.has('b'))
	expect(reader.get()).toBe(false)
	transact(() => {
		source.set('b')
		expect(reader.get()).toBe(true)
	})
	expect(reader.get()).toBe(true)
})

it('[KS3] reruns a reader only when its own key joins or leaves', () => {
	const { source, selector } = setup<string>(null)
	const keys = Array.from({ length: 50 }, (_, i) => 'k' + i)
	const runs = new Map<string, number>()
	const stops = keys.map((k) =>
		react(k, () => {
			selector.has(k)
			runs.set(k, (runs.get(k) ?? 0) + 1)
		})
	)
	runs.clear()

	source.set('k3')
	source.set('k7')
	source.set(null)

	expect(Object.fromEntries(runs)).toEqual({ k3: 2, k7: 2 })
	stops.forEach((s) => s())
})

it('[KS3] does not make the reader a child of the source', () => {
	const { source, selector } = setup<string>('a')
	const stop = react('reader', () => selector.has('a'))
	let readerIsChild = false
	source.children.visit((child) => {
		if ((child as EffectScheduler<unknown>).name === 'reader') readerIsChild = true
	})
	expect({ readerIsChild, children: source.children.size() }).toEqual({
		readerIsChild: false,
		children: 1,
	})
	stop()
})

it('[KS4] skips the comparison when the source returns the same array', () => {
	const keys = ['a', 'b']
	let calls = 0
	const tick = atom('tick', 0)
	const selector = keyedSelector('test', () => {
		tick.get()
		calls++
		return keys
	})
	const runs: boolean[] = []
	const stop = react('reader', () => runs.push(selector.has('a')))
	tick.set(1)
	tick.set(2)
	expect({ runs, sourceRan: calls > 1 }).toEqual({ runs: [true], sourceRan: true })
	stop()
})

it('[KS5] creates no per-key state for reads outside a capture context', () => {
	const { selector } = setup<string>(['a'])
	for (let i = 0; i < 100; i++) selector.has('k' + i)
	expect(selector.has('a')).toBe(true)
	expect(flagCount(selector)).toBe(0)
})

it('[KS6] frees a flag once no reader holds it, and answers correctly afterwards', async () => {
	const { source, selector } = setup<string>(null)
	let stop: (() => void) | null = react('reader', () => selector.has('a'))
	expect(flagCount(selector)).toBe(1)

	stop()
	stop = null
	await collectGarbageUntil(() => flagCount(selector) === 0)
	expect(flagCount(selector)).toBe(0)

	source.set('a')
	const seen: boolean[] = []
	const stop2 = react('reader 2', () => seen.push(selector.has('a')))
	source.set(null)
	expect(seen).toEqual([true, false])
	stop2()
})

it('[KS6] never replaces a flag that an idle computed still holds', async () => {
	const { source, selector } = setup<string>(null)
	// Read once and never listened to: the computed keeps its parents but is not a child of them.
	const idle = computed('idle', () => selector.has('a'))
	expect(idle.get()).toBe(false)

	// Give a wrongly freed flag every chance to be collected.
	await collectGarbageUntil(() => false)
	expect(flagCount(selector)).toBe(1)

	source.set('a')
	expect(idle.get()).toBe(true)
})

it('[KS7] stops following the source after dispose', () => {
	const { source, selector } = setup<string>('a')
	const seen: boolean[] = []
	const stop = react('reader', () => seen.push(selector.has('b')))
	selector.dispose()
	source.set('b')
	expect({ seen, has: selector.has('b') }).toEqual({ seen: [false], has: false })
	stop()
})

it('[KS8] re-reads the source only after a write', () => {
	const source = atom<string | null>('source', 'a')
	const other = atom('other', 0)
	let calls = 0
	const selector = keyedSelector('test', () => {
		calls++
		return source.get()
	})
	const before = calls
	for (let i = 0; i < 10; i++) selector.has('a')
	const afterReads = calls
	other.set(1)
	selector.has('a')
	selector.has('a')
	expect({ readsWithoutWrites: afterReads - before, readsAfterAWrite: calls - afterReads }).toEqual(
		{
			readsWithoutWrites: 0,
			readsAfterAWrite: 1,
		}
	)
	selector.dispose()
})

it('[KS2][KS8] answers from the restored source after a rolled-back transaction', () => {
	const source = atom<string | null>('source', 'a')
	const selector = keyedSelector('test', () => source.get())
	const inside: boolean[] = []
	transaction((rollback) => {
		source.set('b')
		inside.push(selector.has('a'), selector.has('b'))
		rollback()
	})
	expect({ inside, after: [selector.has('a'), selector.has('b')] }).toEqual({
		inside: [false, true],
		after: [true, false],
	})
	selector.dispose()
})

it('[KS2] repairs a flag that a rolled-back transaction restored', () => {
	const { source, selector } = setup<string>(null)
	const reader = computed('reader', () => selector.has('a'))
	const inside: boolean[] = []
	transaction((rollback) => {
		source.set('a')
		// The flag is created here with `true`, then set to `false`: rollback restores it to `true`.
		inside.push(reader.get())
		source.set(null)
		inside.push(reader.get())
		rollback()
	})
	expect({ inside, after: reader.get() }).toEqual({ inside: [true, false], after: false })
	selector.dispose()
})

it.each([
	['directly', (write: () => void) => write()],
	['in a transaction', (write: () => void) => transaction(write)],
])('[KS2] an observed computed is fresh after an effect writes the source %s', (_, run) => {
	const { source, selector } = setup<string>(null)
	const reader = computed('reader', () => selector.has('a'))
	const stopObserving = react('observe', () => reader.get())
	const trigger = atom('trigger', false)
	const seen: boolean[][] = []
	const stopWriting = react('write', () => {
		if (!trigger.get()) return
		run(() => source.set('a'))
		seen.push([source.get() === 'a', reader.get()])
	})
	trigger.set(true)
	stopWriting()
	stopObserving()
	expect(seen[0]).toEqual([true, true])
	selector.dispose()
})

it('[KS6] keeps a flag while an effect listens, even when its stop function is discarded', async () => {
	const { source, selector } = setup<string>(null)
	const seen: boolean[] = []
	react('reader', () => seen.push(selector.has('a')))
	// A few collections, enough for the flag to go if only the weak map held it.
	let collections = 0
	await collectGarbageUntil(() => ++collections > 5)
	source.set('a')
	expect({ seen, flags: flagCount(selector) }).toEqual({ seen: [false, true], flags: 1 })
	selector.dispose()
})

it('[KS6] lets a flag go once the effect that read it stops', async () => {
	const { source, selector } = setup<string>(null)
	// Stopped straight away: a stop function kept in a variable would hold the flag through it.
	react('reader', () => selector.has('a'))()
	await collectGarbageUntil(() => flagCount(selector) === 0)
	expect(flagCount(selector)).toBe(0)
	source.set('a')
	expect(selector.has('a')).toBe(true)
	selector.dispose()
})
