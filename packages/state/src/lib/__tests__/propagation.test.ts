import { vi } from 'vitest'
import { atom } from '../Atom'
import { unsafe__withoutCapture } from '../capture'
import { computed } from '../Computed'
import { EffectScheduler, react, reactor } from '../EffectScheduler'
import { transact, transaction } from '../transactions'

// Tests for SPEC.md §10 (change propagation and the reaction phase).
// Rule IDs like [P4] in test names refer to that document.

describe('change propagation (P)', () => {
	it('[CAP7] attaches shared upstream dependencies only for the first listener', () => {
		const source = atom('source', 0)
		const shared = computed('shared', () => source.get())
		const attachSource = vi.spyOn(source.children, 'add')
		const listeners = Array.from({ length: 12 }, () => reactor('listener', () => shared.get()))

		for (const listener of listeners) listener.start()
		expect(attachSource).toHaveBeenCalledTimes(1)
		for (const listener of listeners.slice(1)) listener.stop()
		expect([...source.children]).toEqual([shared])
		listeners[0].stop()
		expect(source.children.isEmpty).toBe(true)

		source.set(1)
		listeners[0].start()
		expect(attachSource).toHaveBeenCalledTimes(2)
		expect(shared.get()).toBe(1)
		listeners[0].stop()
	})

	it('[P1] runs effects synchronously, before set returns', () => {
		const a = atom('', 1)
		let observed = 0

		react('', () => {
			observed = a.get()
		})

		a.set(2)
		expect(observed).toBe(2)
	})

	it('[P2] reaches effects through chains of computeds, but only along listening edges', () => {
		const a = atom('', 1)
		const double = vi.fn(() => a.get() * 2)
		const c1 = computed('', double)
		const c2 = computed('', () => c1.get() + 1)

		let last = 0
		const stop = react('', () => {
			last = c2.get()
		})

		expect(last).toBe(3)

		a.set(2)
		expect(last).toBe(5)

		stop()

		// with nothing listening, changes do not propagate (and computeds stay lazy)
		a.set(3)
		expect(last).toBe(5)
		expect(double).toHaveBeenCalledTimes(2)
	})

	it('[P3] runs an effect once per change in a diamond-shaped graph', () => {
		const a = atom('', 1)
		const left = computed('', () => a.get() + 1)
		const right = computed('', () => a.get() * 2)

		const effect = vi.fn(() => {
			left.get()
			right.get()
		})
		react('', effect)

		expect(effect).toHaveBeenCalledTimes(1)

		a.set(2)

		expect(effect).toHaveBeenCalledTimes(2)
	})
})

describe('many listeners of the same computed', () => {
	function setup() {
		const source = atom('source', 0)
		const shared = computed('parity', () => source.get() % 2)
		const children = Array.from({ length: 64 }, (_, i) => computed('child', () => shared.get() + i))
		const values: number[] = []
		const listen = () =>
			children.map((child, i) =>
				react('listener', () => {
					values[i] = child.get()
				})
			)
		return { source, shared, children, values, listen }
	}

	it('[C5][P2] skips the other listeners on equality and reaches them all on a change', () => {
		const { source, children, values, listen } = setup()
		const stops = listen()
		source.set(2)
		const [last] = children[63].children
		const visit = vi.spyOn(last as EffectScheduler<unknown>, 'maybeScheduleEffect')
		source.set(4)
		expect(visit).not.toHaveBeenCalled()
		source.set(5)
		expect(visit).toHaveBeenCalledOnce()
		expect(values).toEqual(children.map((_, i) => i + 1))
		for (const stop of stops) stop()
		expect(source.children.isEmpty).toBe(true)
	})

	it('[P2] checks the other listeners if the first one drops the shared parent', () => {
		const { source, shared, values, listen } = setup()
		const include = atom('include', true)
		react('first', () => include.get() && shared.get())
		listen()
		source.set(2)
		transact(() => {
			source.set(3)
			include.set(false)
		})
		expect(values[63]).toBe(64)
	})

	it('[P3] still reaches a listener whose other parent changed in the same transaction', () => {
		const { source, shared, listen } = setup()
		const other = atom('other', 0)
		listen()
		const seen: number[] = []
		react('two parents', () => seen.push(shared.get() + other.get()))
		source.set(2)
		transact(() => {
			source.set(4)
			other.set(1)
		})
		transact(() => {
			source.set(5)
			other.set(2)
		})
		expect(seen).toEqual([0, 1, 3])
	})

	it('[P3][CAP2] keeps the order of effects after a listener acquires a second parent', () => {
		const { source, shared, children, listen } = setup()
		const other = atom('other', 0)
		const seen: string[] = []
		react('other', () => {
			other.get()
			seen.push('other')
		})
		listen()
		react('conditional', () => {
			if (shared.get()) other.get()
			seen.push('conditional')
		})
		source.set(2)
		source.set(4)
		source.set(5)
		source.set(7)
		const [last] = children[63].children
		const check = vi.spyOn(last as EffectScheduler<unknown>, 'maybeScheduleEffect')
		seen.length = 0
		transact(() => {
			source.set(9)
			other.set(1)
		})
		expect(seen).toEqual(['conditional', 'other'])
		expect(check).not.toHaveBeenCalled()
	})

	it('[C2][E5] preserves check epochs passed to effects and derivations', () => {
		const { source, shared, listen } = setup()
		listen()
		const epochs: number[] = []
		react('epoch reader', (epoch) => {
			shared.get()
			epochs.push(epoch)
		})
		const derived = computed('epoch reader', (_, epoch) => {
			epochs.push(epoch)
			return shared.get()
		})
		react('derived', () => derived.get())
		source.set(2)
		source.set(4)
		const lastCheck = source.lastChangedEpoch
		epochs.length = 0
		source.set(5)
		expect(epochs).toEqual([lastCheck, lastCheck])
	})

	it('[C2][E8] checks a listener reattached after missing a change', () => {
		const { source, shared, listen } = setup()
		listen()
		const seen: number[] = []
		const effect = new EffectScheduler('reattached', () => seen.push(shared.get()))
		effect.attach()
		effect.execute()
		source.set(2)
		source.set(4)
		effect.detach()
		source.set(5)
		source.set(7)
		effect.attach()
		source.set(9)
		expect(seen).toEqual([0, 1])
	})

	it('[E6] a scheduled listener sees the latest value even after several equal updates', () => {
		const { source, shared, listen } = setup()
		listen()
		let pending: (() => void) | undefined
		let schedules = 0
		let value = -1
		react(
			'deferred',
			() => {
				value = shared.get()
			},
			{
				scheduleEffect(execute) {
					schedules++
					pending = execute
				},
			}
		)
		pending!()
		source.set(2)
		source.set(3)
		source.set(5)
		source.set(7)
		expect(schedules).toBe(4)
		expect(value).toBe(0)
		pending!()
		expect(value).toBe(1)
	})

	it('[P7] an earlier effect reads a fresh value through a branch yet to be visited', () => {
		const { source, children, values, listen } = setup()
		const signal = atom('trigger', false)
		let seen = 0
		react('early', () => {
			if (signal.get()) seen = unsafe__withoutCapture(() => children[63].get())
		})
		listen()
		source.set(2)
		transact(() => {
			signal.set(true)
			source.set(3)
		})
		expect(seen).toBe(64)
		expect(values[63]).toBe(64)
	})

	it('[C2][P2] a throw before a shared branch is checked leaves its descendants readable', () => {
		const { source, children, values, listen } = setup()
		const stop = react('throws', () => {
			if (source.get() === 3) throw Error('failed')
		})
		listen()
		source.set(2)
		expect(() => source.set(3)).toThrow('failed')
		stop()
		expect(children[63].get()).toBe(64)
		source.set(5)
		expect(values[63]).toBe(64)
	})

	it('[C2] values read inside a rolled-back transaction are not mistaken for unchanged values', () => {
		const { source, children, values, listen } = setup()
		listen()
		source.set(2)
		transaction((rollback) => {
			source.set(3)
			expect(children[63].get()).toBe(64)
			rollback()
		})
		expect(children[63].get()).toBe(63)
		expect(values[63]).toBe(63)
	})

	it('[P4] later writes by the first listener wait until this pass finishes', () => {
		const { source, shared, listen } = setup()
		const rerun = atom('rerun', 0)
		const unrelated = atom('unrelated', 0)
		const log: string[] = []
		react('first', () => {
			if (!shared.get()) return
			log.push('first')
			if (!rerun.get()) {
				rerun.set(1)
				unrelated.set(1)
			}
		})
		listen()
		react('last', () => {
			if (shared.get()) log.push('last')
		})
		source.set(2)
		source.set(3)
		expect(log).toEqual(['first', 'last', 'first'])
	})
})

describe('setting atoms during the reaction phase (P)', () => {
	it('[P4] an initial reaction writes a derived value to another atom', () => {
		const a = atom('', 0)
		const b = atom('', 0)

		react('', () => {
			b.set(a.get() + 1)
		})

		expect(a.get()).toBe(0)
		expect(b.get()).toBe(1)
	})

	it('[P5][P8] throws an error if it gets into a loop', () => {
		expect(() => {
			const a = atom('', 0)

			react('', () => {
				a.set(a.get() + 1)
			})
		}).toThrowErrorMatchingInlineSnapshot(`[Error: Reaction update depth limit exceeded]`)
	})

	it('[P5] throws when a reactor can not stop setting atom values', () => {
		const a = atom('', 1)
		const r = reactor('', () => {
			if (a.get() < +Infinity) {
				a.update((a) => a + 1)
			}
		})
		expect(() => r.start()).toThrowErrorMatchingInlineSnapshot(
			`[Error: Reaction update depth limit exceeded]`
		)
	})

	it('[P4][P6] transactional self-updates stop at ten', () => {
		const a = atom('', 0)

		react('', () => {
			transact(() => {
				if (a.get() < 10) {
					a.set(a.get() + 1)
				}
			})
		})

		expect(a.get()).toBe(10)
	})

	it('[P7][regression 1] a reaction reads a fresh computed immediately after writing its parent', () => {
		const a = atom('', 0)
		const b = atom('', 0)
		const c = computed('', () => b.get() * 2)

		let cValue = 0

		react('', () => {
			b.set(a.get() + 1)
			cValue = c.get()
		})

		expect(a.get()).toBe(0)
		expect(b.get()).toBe(1)
		expect(cValue).toBe(2)

		transact(() => {
			a.set(1)
		})
		expect(cValue).toBe(4)
	})

	it('[P7][regression 2] an intervening write to a third atom preserves the fresh computed value', () => {
		const a = atom('', 0)
		const b = atom('', 1)
		const c = atom('', 0)
		const d = computed('', () => a.get() * 2)

		let dValue = 0
		react('', () => {
			// update a, causes a and d to be traversed (but not updated)
			a.set(b.get())
			// update c
			c.set(a.get())
			// make sure that when we get d, it is updated properly
			dValue = d.get()
		})

		expect(a.get()).toBe(1)
		expect(b.get()).toBe(1)
		expect(c.get()).toBe(1)

		expect(dValue).toBe(2)

		transact(() => {
			b.set(2)
		})
		expect(dValue).toBe(4)
	})
})

describe('transactions during the reaction phase (P6)', () => {
	it('[P6] it should be possible to run a transaction during a reaction', () => {
		const a = atom('', 0)
		const b = atom('', 0)

		react('', () => {
			transaction(() => {
				b.set(a.get() + 1)
			})
		})

		expect(a.get()).toBe(0)
		expect(b.get()).toBe(1)

		a.set(1)

		expect(b.get()).toBe(2)

		transaction(() => {
			a.set(2)
			expect(b.get()).toBe(2)
		})

		expect(b.get()).toBe(3)
	})

	it('[P6] it should be possible to abort a transaction during a reaction', () => {
		const a = atom('', 0)
		const b = atom('', 0)

		const unsub = react('', () => {
			transaction((rollback) => {
				b.set(a.get() + 1)
				rollback()
			})
			expect(b.get()).toBe(0)
		})

		expect(a.get()).toBe(0)
		expect(b.get()).toBe(0)

		unsub()

		react('', () => {
			transaction(() => {
				b.set(3)
				try {
					transaction(() => {
						b.set(a.get() + 1)
						throw new Error('oops')
					})
				} catch (e: any) {
					expect(e.message).toBe('oops')
				} finally {
					expect(b.get()).toBe(3)
				}
			})
			expect(b.get()).toBe(3)
		})

		expect(a.get()).toBe(0)
		expect(b.get()).toBe(3)

		expect.assertions(8)
	})

	it('[P6] defers all side effects until the end of the outer reaction pass', () => {
		const a = atom('', 0)
		const b = atom('', 0)
		const c = atom('', 0)

		const aChanged = vi.fn()
		const bChanged = vi.fn()
		const cChanged = vi.fn()

		react('', () => {
			a.get()
			aChanged()
		})

		react('', () => {
			transaction(() => {
				a.set(b.get() + 1)
			})
			bChanged()
		})

		react('', () => {
			transaction(() => {
				b.set(c.get() + 1)
			})
			cChanged()
		})

		expect(aChanged).toHaveBeenCalledTimes(3)
		expect(bChanged).toHaveBeenCalledTimes(2)
		expect(cChanged).toHaveBeenCalledTimes(1)

		expect(a.__unsafe__getWithoutCapture()).toBe(2)

		cChanged.mockImplementationOnce(() => {
			// b was .set() during c's reaction
			expect(b.__unsafe__getWithoutCapture()).toBe(2)
			// a was not yet set because the effect was deferred
			// until the end of the reaction
			expect(a.__unsafe__getWithoutCapture()).toBe(2)
		})

		c.set(1)

		expect(a.__unsafe__getWithoutCapture()).toBe(3)
		expect(cChanged).toHaveBeenCalledTimes(2)
	})

	it('[P6][T2][P7] an actively-listening computed read inside a transaction during a reaction sees in-transaction values', () => {
		// Regression: Computed's cache shortcut for actively-listening computeds ("not traversed this
		// reaction, so unchanged") ignored that in-transaction changes are only traversed at commit,
		// and served the pre-transaction value.
		const a = atom('', 0)
		const c = computed('', () => a.get() * 2)
		react('listener', () => {
			c.get()
		})

		const trigger = atom('', 0)
		const seen: number[] = []
		react('', () => {
			if (trigger.get() === 0) return
			transact(() => {
				a.set(5)
				seen.push(c.get())
			})
		})
		trigger.set(1)

		expect(seen).toEqual([10])
		expect(c.get()).toBe(10)
	})

	it('[P6][T2] an incremental computed read inside a transaction during a reaction is not corrupted', () => {
		// The stale read above also stamped the computed as checked at the current epoch, so an
		// incremental computed would later ask for diffs since an epoch that skipped the change.
		const log = atom<number[], number[]>('log', [], {
			historyLength: 10,
			computeDiff: (prev, next) => next.slice(prev.length),
		})
		const sum = computed<number>('sum', (prev, lastComputedEpoch) => {
			if (typeof prev !== 'number') return log.get().reduce((a, b) => a + b, 0)
			const diffs = log.getDiffSince(lastComputedEpoch)
			if (typeof diffs === 'symbol') return log.get().reduce((a, b) => a + b, 0)
			let s = prev
			for (const diff of diffs) for (const n of diff) s += n
			return s
		})
		react('listener', () => {
			sum.get()
		})

		const trigger = atom('', 0)
		const seen: number[] = []
		let done = false
		react('', () => {
			if (trigger.get() === 0 || done) return
			done = true
			transact(() => {
				log.update((l) => [...l, 10])
				seen.push(sum.get())
			})
		})
		trigger.set(1)
		expect(seen).toEqual([10])

		log.update((l) => [...l, 5])
		expect(sum.get()).toBe(15)
	})
})

describe('actively-listening computeds stay fresh (C2)', () => {
	it('[C2][E6] a computed traversed for a deferred effect but not re-checked is not served stale', () => {
		// Regression: with deferred scheduling (as in state-react), haveParentsChanged returns at the
		// first changed parent, so a later computed parent is traversed but never re-checked; a read
		// during a subsequent reaction then took the "not traversed this reaction" shortcut.
		const a = atom('', 0)
		const b = atom('', 0)
		const c = computed('', () => a.get())
		const deferred: (() => void)[] = []
		const scheduler = new EffectScheduler(
			'',
			() => {
				b.get()
				c.get()
			},
			{ scheduleEffect: (execute) => deferred.push(execute) }
		)
		scheduler.attach()
		scheduler.execute()

		// b is checked first, changed, so c is traversed but not re-checked; the run is deferred
		transact(() => {
			b.set(1)
			a.set(1)
		})

		expect(deferred).toHaveLength(1)
		const z = atom('', 0)
		const seen: number[] = []
		react('', () => {
			if (z.get() > 0) seen.push(c.get())
		})
		z.set(1)

		expect(seen).toEqual([1])
		expect(c.get()).toBe(1)

		deferred.forEach((execute) => execute())
		expect(c.get()).toBe(1)
	})
})

describe('effects that set atoms outside the reaction phase (P8)', () => {
	// Regression: a first run happens outside a reaction phase, so a set inside it flushed
	// synchronously and re-entered execute() for the same scheduler. The nested capture frame then
	// truncated the parents captured by the outer run — `b` was dropped while `b.children` still
	// held the effect, so `b.set()` never reached the effect again.
	it.each([
		['react()', (fn: () => void) => react('r', fn)],
		['reactor.start()', (fn: () => void) => reactor('r', fn).start()],
		[
			'execute()',
			(fn: () => void) => {
				const scheduler = new EffectScheduler('r', fn)
				scheduler.attach()
				scheduler.execute()
			},
		],
	])(
		'[P8] a first run via %s that sets one of its own parents re-runs after it instead of nesting',
		(_, start) => {
			const initialized = atom('initialized', false)
			const b = atom('b', 0)
			const log: string[] = []

			start(() => {
				log.push('start')
				if (!initialized.get()) initialized.set(true)
				log.push(`b=${b.get()}`)
				log.push('end')
			})

			// the set changed a parent read before it, so the effect runs once more, sequentially
			expect(log).toEqual(['start', 'b=0', 'end', 'start', 'b=0', 'end'])

			b.set(1)
			expect(log.slice(6)).toEqual(['start', 'b=1', 'end'])
		}
	)

	it('[P8][E4] skips the extra run when none of the parents it captured have changed', () => {
		const a = atom('a', 0)
		let readsA = true
		let runs = 0

		const scheduler = new EffectScheduler('r', () => {
			runs++
			if (readsA) {
				a.get()
			} else {
				a.set(1)
			}
		})
		scheduler.attach()
		scheduler.execute()

		// `a` is a parent from the first run, so this run's set schedules the effect. But the run
		// drops `a` instead of reading it, so by the time it finishes nothing it depends on changed.
		readsA = false
		scheduler.execute()
		expect(scheduler.scheduleCount).toBe(1)
		expect(runs).toBe(2)
	})

	it('[P8][E7] does not re-run an effect that was detached during its first run', () => {
		const a = atom('a', 0)
		let runs = 0

		const scheduler = new EffectScheduler('r', () => {
			runs++
			a.set(a.get() + 1)
			scheduler.detach()
		})
		scheduler.attach()
		scheduler.execute()

		expect(scheduler.scheduleCount).toBe(1)
		expect(runs).toBe(1)
	})

	it('[P8] a first run that throws is not re-entered by its own set', () => {
		const a = atom('a', 0)
		let runs = 0

		const scheduler = new EffectScheduler('r', () => {
			runs++
			a.set(a.get() + 1)
			throw new Error('boom')
		})
		scheduler.attach()

		expect(() => scheduler.execute()).toThrow('boom')
		expect(scheduler.scheduleCount).toBe(1)
		expect(runs).toBe(1)
	})
})
